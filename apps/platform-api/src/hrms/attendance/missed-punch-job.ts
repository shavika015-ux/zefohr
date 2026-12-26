import { Pool, type PoolClient } from "pg";
import { getTrialDatabaseUrl } from "../../database/runtime-connections.js";
import { createEmployeeNotification } from "../notifications/notification-events.js";
import {
  deriveAttendanceStatusFromMinutes,
  shiftEndInTimeZone,
  summarizePunchEvents,
  type PunchEventRow,
} from "./punch-session-utils.js";

type QueryClient = Pick<PoolClient, "query">;

export async function processMissedPunchOutsForTenant(
  client: QueryClient,
  tenantId: string,
  now = new Date(),
): Promise<{ closedCount: number }> {
  const ready = await client.query<{ ready: boolean }>(
    "SELECT to_regclass('public.attendance_punch_events') IS NOT NULL AS ready",
  );
  if (!ready.rows[0]?.ready) return { closedCount: 0 };

  const settingsResult = await client.query<{
    timezone: string | null;
    ends_at: string | null;
    full_day_hours: string | number | null;
    half_day_hours: string | number | null;
  }>(
    `SELECT timezone,ends_at::text,full_day_hours,half_day_hours
     FROM core_work_settings WHERE tenant_id=$1`,
    [tenantId],
  );
  const settings = settingsResult.rows[0];
  const timezone = settings?.timezone || "Asia/Kolkata";
  const endsAt = settings?.ends_at || "18:00";
  const fullDayHours = Number(settings?.full_day_hours ?? 8) || 8;
  const halfDayHours = Number(settings?.half_day_hours ?? 4) || 4;

  const openDays = await client.query<{
    employee_id: string;
    work_date: Date | string;
    latest_type: string;
    latest_punched_at: Date | string;
  }>(
    `SELECT employee_id,work_date,latest_type,latest_punched_at
     FROM (
       SELECT DISTINCT ON (employee_id,work_date)
         employee_id,work_date,punch_type AS latest_type,punched_at AS latest_punched_at
       FROM attendance_punch_events
       WHERE tenant_id=$1
       ORDER BY employee_id,work_date,punched_at DESC,id DESC
     ) latest
     WHERE latest_type='in'`,
    [tenantId],
  );

  let closedCount = 0;
  for (const row of openDays.rows) {
    const workDate = row.work_date instanceof Date
      ? row.work_date.toISOString().slice(0, 10)
      : String(row.work_date).slice(0, 10);
    const shiftEnd = shiftEndInTimeZone(workDate, endsAt, timezone);
    if (now.getTime() < shiftEnd.getTime()) continue;

    const latestIn = new Date(row.latest_punched_at);
    const closeAt = shiftEnd.getTime() >= latestIn.getTime() ? shiftEnd : latestIn;

    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      [`${tenantId}:employee-punch:${row.employee_id}:${workDate}`],
    );

    const existingRecord = await client.query<{ approval_status: string | null; capture_method: string }>(
      `SELECT approval_status,capture_method
       FROM attendance_records
       WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
       FOR UPDATE`,
      [tenantId, row.employee_id, workDate],
    );
    if (existingRecord.rowCount && existingRecord.rows[0].approval_status === "approved") {
      continue;
    }

    await client.query(
      `INSERT INTO attendance_punch_events
         (tenant_id,employee_id,work_date,punch_type,punched_at,source)
       VALUES($1,$2,$3::date,'out',$4::timestamptz,'auto_shift_end')`,
      [tenantId, row.employee_id, workDate, closeAt.toISOString()],
    );

    const events = await client.query<PunchEventRow>(
      `SELECT id,punch_type,punched_at,source
       FROM attendance_punch_events
       WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
       ORDER BY punched_at ASC,id ASC`,
      [tenantId, row.employee_id, workDate],
    );
    const summary = summarizePunchEvents(events.rows);
    const derivedStatus = deriveAttendanceStatusFromMinutes(
      summary.completedMinutes,
      fullDayHours,
      halfDayHours,
    );

    await client.query(
      `INSERT INTO attendance_records
         (tenant_id,employee_id,work_date,status,check_in_at,check_out_at,
          worked_minutes,approval_status,missed_punch_out,capture_method)
       VALUES($1,$2,$3::date,$4,$5::timestamptz,$6::timestamptz,$7,'missing_punch_out',true,'employee_punch')
       ON CONFLICT (tenant_id,employee_id,work_date) DO UPDATE SET
         status=EXCLUDED.status,
         check_in_at=COALESCE(attendance_records.check_in_at,EXCLUDED.check_in_at),
         check_out_at=EXCLUDED.check_out_at,
         worked_minutes=EXCLUDED.worked_minutes,
         approval_status='missing_punch_out',
         missed_punch_out=true,
         updated_at=now()`,
      [
        tenantId,
        row.employee_id,
        workDate,
        derivedStatus,
        summary.firstInAt,
        summary.lastOutAt ?? closeAt.toISOString(),
        summary.completedMinutes,
      ],
    );

    await createEmployeeNotification(client, {
      tenantId,
      employeeId: row.employee_id,
      eventKey: `attendance-missed-punch-out:${row.employee_id}:${workDate}`,
      category: "attendance",
      title: "Missing punch-out recorded",
      message: `Your open punch session on ${workDate} was closed at shift end. Please submit a regularization request.`,
      href: "/my-attendance",
    });
    closedCount += 1;
  }

  return { closedCount };
}

export async function runMissedPunchOutSweep(parent: Pool, now = new Date()): Promise<{ closedCount: number }> {
  const trialUrl = getTrialDatabaseUrl();
  if (!trialUrl) return { closedCount: 0 };
  const tenants = await parent.query<{ id: string }>(
    `SELECT id FROM tenants WHERE status='active' AND db_mode='shared' LIMIT 500`,
  );
  if (!tenants.rowCount) return { closedCount: 0 };

  const trial = new Pool({
    connectionString: trialUrl,
    max: 2,
    application_name: "zefohr-missed-punch-sweep",
    connectionTimeoutMillis: 5_000,
  });
  let totalClosed = 0;
  try {
    for (const tenant of tenants.rows) {
      const client = await trial.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
        const { closedCount } = await processMissedPunchOutsForTenant(client, tenant.id, now);
        totalClosed += closedCount;
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        console.error(JSON.stringify({
          time: new Date().toISOString(),
          level: "error",
          service: "platform-worker",
          tenant_id: tenant.id,
          message: "Missed punch-out sweep failed for tenant",
          code: (error as NodeJS.ErrnoException).code ?? "MISSED_PUNCH_SWEEP_ERROR",
        }));
      } finally {
        client.release();
      }
    }
  } finally {
    await trial.end();
  }
  return { closedCount: totalClosed };
}
