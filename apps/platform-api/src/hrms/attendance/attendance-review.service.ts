import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import type {
  AttendanceMyHolidaysQuery,
  AttendanceCorrectionDecisionInput,
  AttendanceCorrectionInput,
  AttendanceCorrectionsListQuery,
  AttendancePunchInput,
  AttendanceSubmissionDecisionInput,
  AttendanceSubmissionsListQuery,
  TeamAttendanceQuery,
} from "./attendance.schema.js";
import { hasOwnRecordPermission, hasAnyExplicitPermission, hasExplicitPermission, managerSeesEveryone } from "../../security/user-permissions.js";
import { createEmployeeNotification } from "../notifications/notification-events.js";
import {
  deriveAttendanceStatusFromMinutes,
  formatWorkedHours,
  summarizePunchEvents,
  type AttendanceApprovalStatus,
  type PunchEventRow,
} from "./punch-session-utils.js";

const reviewRoles = new Set(["owner", "admin", "hr_admin", "manager"]);

@Injectable()
export class AttendanceReviewService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  async myAttendance(user: CoreUser, limit: number) {
    this.requireEmployee(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const sessionsReady = await this.punchSessionsSchemaReady(client);
      const records = await client.query(
        sessionsReady
          ? `SELECT id,work_date,status,check_in_at,check_out_at,note,capture_method,
                    worked_minutes,approval_status,approval_comment,submitted_at,
                    approved_at,missed_punch_out,created_at,updated_at
             FROM attendance_records WHERE tenant_id=$1 AND employee_id=$2
             ORDER BY work_date DESC,id DESC LIMIT $3`
          : `SELECT id,work_date,status,check_in_at,check_out_at,note,capture_method,
                    0::integer AS worked_minutes,'not_submitted'::text AS approval_status,
                    NULL::text AS approval_comment,NULL::timestamptz AS submitted_at,
                    NULL::timestamptz AS approved_at,false AS missed_punch_out,
                    created_at,updated_at
             FROM attendance_records WHERE tenant_id=$1 AND employee_id=$2
             ORDER BY work_date DESC,id DESC LIMIT $3`,
        [tenantId,employee.id,limit],
      );
      const corrections = await client.query(
        `SELECT id,work_date,requested_status,check_in_at,check_out_at,reason,
                status AS request_status,decision_note,decided_at,created_at
         FROM attendance_correction_requests
         WHERE tenant_id=$1 AND employee_id=$2
         ORDER BY created_at DESC,id DESC LIMIT $3`,
        [tenantId,employee.id,limit],
      );
      const todayDate = this.todayInTimeZone(timezone);
      let todayEvents: PunchEventRow[] = [];
      if (sessionsReady) {
        const eventsResult = await client.query<PunchEventRow>(
          `SELECT id,punch_type,punched_at,source,location_meta,selfie_meta
           FROM attendance_punch_events
           WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
           ORDER BY punched_at ASC,id ASC`,
          [tenantId,employee.id,todayDate],
        );
        todayEvents = eventsResult.rows;
      }
      const summary = summarizePunchEvents(todayEvents);
      const todayRecord = records.rows.find((row) => {
        const workDate = row.work_date instanceof Date
          ? row.work_date.toISOString().slice(0, 10)
          : String(row.work_date).slice(0, 10);
        return workDate === todayDate;
      });
      const approvalStatus: AttendanceApprovalStatus = summary.openSessionStartedAt
        ? "working"
        : ((todayRecord?.approval_status as AttendanceApprovalStatus | undefined) ?? "not_submitted");
      return {
        timezone,
        today: todayDate,
        employee:{id:employee.id,full_name:employee.full_name,employee_code:employee.employee_code},
        records:records.rows,
        corrections:corrections.rows,
        today_punch: {
          sessions: todayEvents,
          completed_minutes: todayEvents.length ? summary.completedMinutes : Number(todayRecord?.worked_minutes ?? 0),
          completed_session_count: summary.completedSessionCount,
          open_session_started_at: summary.openSessionStartedAt,
          approval_status: approvalStatus,
          approval_comment: (todayRecord?.approval_comment as string | null | undefined) ?? null,
          missed_punch_out: Boolean(todayRecord?.missed_punch_out),
        },
      };
    });
  }

  async myHolidays(user: CoreUser, query: AttendanceMyHolidaysQuery) {
    this.requireEmployee(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const result = await client.query(
        `SELECT h.id,h.holiday_date,h.name
         FROM core_holidays h
         JOIN core_employees e ON e.tenant_id=h.tenant_id AND e.id=$2
         WHERE h.tenant_id=$1 AND h.archived_at IS NULL
           AND h.holiday_date BETWEEN $3::date AND $4::date
           AND (h.location_id IS NULL OR h.location_id=e.location_id)
           AND (h.calendar_id IS NULL OR EXISTS (
             SELECT 1
             FROM core_holiday_calendars c
             JOIN core_holiday_calendar_locations cl
               ON cl.tenant_id=c.tenant_id AND cl.calendar_id=c.id
             WHERE c.tenant_id=h.tenant_id AND c.id=h.calendar_id AND c.status='active'
               AND c.calendar_year=EXTRACT(YEAR FROM h.holiday_date)::integer
               AND cl.location_id=e.location_id
           ))
         ORDER BY h.holiday_date,h.name,h.id`,
        [tenantId,employee.id,query.from,query.to],
      );
      return {timezone,items:result.rows};
    });
  }

  async punch(user: CoreUser, input: AttendancePunchInput | "in" | "out", ip: string) {
    this.requireEmployee(user);
    const tenantId = this.requireTenant(user);
    const payload: AttendancePunchInput = typeof input === "string" ? { action: input } : input;
    const { action } = payload;
    let employeeId = "";
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      employeeId = employee.id;
      const settings = await this.workSettingsForTenant(client,tenantId);
      const timezone = settings.timezone;
      const clock = await client.query<{ now: Date | string }>("SELECT now() AS now");
      const now = new Date(clock.rows[0].now);
      if (!Number.isFinite(now.getTime())) throw new ConflictException("The attendance clock is unavailable.");
      const workDate = this.todayInTimeZone(timezone,now);

      // Take the month lock before the employee/day lock, matching the month-close order.
      await client.query(
        "SELECT ensure_attendance_month_open(jsonb_build_object('tenant_id',$1::text,'work_date',$2::text))",
        [tenantId,workDate],
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenantId}:employee-punch:${employee.id}:${workDate}`],
      );

      if (action === "in") {
        const leave = await client.query(
          `SELECT 1 FROM leave_requests
           WHERE tenant_id=$1 AND employee_id=$2 AND status='approved'
             AND starts_on<=$3::date AND ends_on>=$3::date
           LIMIT 1`,
          [tenantId,employee.id,workDate],
        );
        if (leave.rowCount) throw new ConflictException("You have approved leave today and cannot punch in.");
      }

      const sessionsReady = await this.punchSessionsSchemaReady(client);
      const recordResult = await client.query<{
        id: string; work_date: Date | string; status: string;
        check_in_at: Date | string | null; check_out_at: Date | string | null;
        capture_method: string; approval_status?: string;
      }>(
        sessionsReady
          ? `SELECT id,work_date,status,check_in_at,check_out_at,capture_method,approval_status
             FROM attendance_records
             WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
             FOR UPDATE`
          : `SELECT id,work_date,status,check_in_at,check_out_at,capture_method
             FROM attendance_records
             WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
             FOR UPDATE`,
        [tenantId,employee.id,workDate],
      );

      if (recordResult.rowCount && recordResult.rows[0].capture_method !== "employee_punch") {
        throw new ConflictException("Attendance for today was entered separately. Contact HR if it needs a correction.");
      }
      if (recordResult.rowCount && recordResult.rows[0].approval_status === "approved") {
        throw new ConflictException("Today's attendance is already approved and locked.");
      }

      if (!sessionsReady) {
        throw new ConflictException("Multi-session punching requires the latest attendance database migration.");
      }

      const existingEvents = await client.query<PunchEventRow>(
        `SELECT id,punch_type,punched_at,source,location_meta,selfie_meta
         FROM attendance_punch_events
         WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
         ORDER BY punched_at ASC,id ASC`,
        [tenantId,employee.id,workDate],
      );
      const latestEvent = existingEvents.rows.at(-1);

      if (action === "in") {
        if (latestEvent?.punch_type === "in") {
          throw new ConflictException("You are already punched in. Punch out before starting another session.");
        }
        const insertedEvent = await client.query<PunchEventRow>(
          `INSERT INTO attendance_punch_events
             (tenant_id,employee_id,work_date,punch_type,punched_at,source,location_meta,selfie_meta,created_by)
           VALUES($1,$2,$3::date,'in',now(),'employee_punch',$4::jsonb,$5::jsonb,$6)
           RETURNING id,punch_type,punched_at,source,location_meta,selfie_meta`,
          [
            tenantId,employee.id,workDate,
            payload.location ? JSON.stringify(payload.location) : null,
            payload.selfie ? JSON.stringify(payload.selfie) : null,
            user.id,
          ],
        );
        const allEvents = [...existingEvents.rows, insertedEvent.rows[0]];
        const summary = summarizePunchEvents(allEvents);
        const saved = recordResult.rowCount
          ? await client.query(
            `UPDATE attendance_records
             SET check_in_at=COALESCE(check_in_at,$4::timestamptz),
                 check_out_at=NULL,
                 worked_minutes=$5,
                 approval_status='working',
                 missed_punch_out=false,
                 updated_by=$6,
                 updated_at=now()
             WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date
             RETURNING id,work_date,status,check_in_at,check_out_at,capture_method,
                       worked_minutes,approval_status,approval_comment,submitted_at,missed_punch_out`,
            [tenantId,employee.id,workDate,summary.firstInAt ?? now.toISOString(),summary.completedMinutes,user.id],
          )
          : await client.query(
            `INSERT INTO attendance_records
               (tenant_id,employee_id,work_date,status,check_in_at,worked_minutes,
                approval_status,missed_punch_out,capture_method,created_by,updated_by)
             VALUES($1,$2,$3::date,'present',now(),0,'working',false,'employee_punch',$4,$4)
             RETURNING id,work_date,status,check_in_at,check_out_at,capture_method,
                       worked_minutes,approval_status,approval_comment,submitted_at,missed_punch_out`,
            [tenantId,employee.id,workDate,user.id],
          );
        const row = saved.rows[0];
        return {
          timezone,
          work_date: workDate,
          record: {
            id: String(row.id),
            status: String(row.status),
            work_date: workDate,
            check_in_at: row.check_in_at,
            check_out_at: row.check_out_at,
            worked_minutes: summary.completedMinutes,
            approval_status: "working" as AttendanceApprovalStatus,
            approval_comment: (row.approval_comment as string | null) ?? null,
            missed_punch_out: false,
          },
          worked_minutes: summary.completedMinutes,
          worked_label: formatWorkedHours(summary.completedMinutes),
          open_session_started_at: summary.openSessionStartedAt,
          sessions: allEvents,
          punch_state: "working" as const,
          approval_status: "working" as AttendanceApprovalStatus,
        };
      }

      if (!latestEvent || latestEvent.punch_type !== "in") {
        throw new ConflictException("Punch in before you punch out.");
      }

      const insertedOut = await client.query<PunchEventRow>(
        `INSERT INTO attendance_punch_events
           (tenant_id,employee_id,work_date,punch_type,punched_at,source,location_meta,selfie_meta,created_by)
         VALUES($1,$2,$3::date,'out',now(),'employee_punch',$4::jsonb,$5::jsonb,$6)
         RETURNING id,punch_type,punched_at,source,location_meta,selfie_meta`,
        [
          tenantId,employee.id,workDate,
          payload.location ? JSON.stringify(payload.location) : null,
          payload.selfie ? JSON.stringify(payload.selfie) : null,
          user.id,
        ],
      );
      const allEvents = [...existingEvents.rows, insertedOut.rows[0]];
      const summary = summarizePunchEvents(allEvents);
      const derivedStatus = deriveAttendanceStatusFromMinutes(
        summary.completedMinutes,
        settings.fullDayHours,
        settings.halfDayHours,
      );

      const saved = await client.query(
        `INSERT INTO attendance_records
           (tenant_id,employee_id,work_date,status,check_in_at,check_out_at,worked_minutes,
            approval_status,approval_comment,submitted_at,approved_by,approved_at,
            missed_punch_out,capture_method,created_by,updated_by)
         VALUES($1,$2,$3::date,$4,$5::timestamptz,$6::timestamptz,$7,
                'submitted',NULL,now(),NULL,NULL,false,'employee_punch',$8,$8)
         ON CONFLICT (tenant_id,employee_id,work_date) DO UPDATE SET
           status=EXCLUDED.status,
           check_in_at=COALESCE(attendance_records.check_in_at,EXCLUDED.check_in_at),
           check_out_at=EXCLUDED.check_out_at,
           worked_minutes=EXCLUDED.worked_minutes,
           approval_status='submitted',
           approval_comment=NULL,
           submitted_at=now(),
           approved_by=NULL,
           approved_at=NULL,
           missed_punch_out=false,
           updated_by=EXCLUDED.updated_by,
           updated_at=now()
         RETURNING id,work_date,status,check_in_at,check_out_at,capture_method,
                   worked_minutes,approval_status,approval_comment,submitted_at,missed_punch_out`,
        [
          tenantId,employee.id,workDate,derivedStatus,
          summary.firstInAt ?? now.toISOString(),
          summary.lastOutAt ?? now.toISOString(),
          summary.completedMinutes,
          user.id,
        ],
      );
      const row = saved.rows[0];
      const managerQuery = await client.query<{ manager_id: string | null }>(
        "SELECT manager_id FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,employee.id],
      );
      const managerId = managerQuery.rows[0]?.manager_id;
      if (managerId) {
        await createEmployeeNotification(client,{
          tenantId,
          employeeId: String(managerId),
          eventKey: `attendance-punch-submitted:${row.id}:${insertedOut.rows[0].id}`,
          category: "attendance",
          title: "Daily attendance submitted for approval",
          message: `${employee.full_name} logged ${formatWorkedHours(summary.completedMinutes)} on ${workDate}.`,
          href: "/manager-approvals",
        });
      }

      return {
        timezone,
        work_date: workDate,
        record: {
          id: String(row.id),
          status: derivedStatus,
          work_date: workDate,
          check_in_at: row.check_in_at,
          check_out_at: row.check_out_at,
          worked_minutes: summary.completedMinutes,
          approval_status: "submitted" as AttendanceApprovalStatus,
          approval_comment: null,
          missed_punch_out: false,
        },
        worked_minutes: summary.completedMinutes,
        worked_label: formatWorkedHours(summary.completedMinutes),
        open_session_started_at: null,
        sessions: allEvents,
        punch_state: "submitted" as const,
        approval_status: "submitted" as AttendanceApprovalStatus,
      };
    });
    await this.audit(
      user,tenantId,
      action === "in" ? "hrms.attendance.self_service_punched_in" : "hrms.attendance.self_service_punched_out",
      "attendance_record",result.record.id,
      {
        work_date:result.work_date,
        employee_id:employeeId,
        action,
        worked_minutes:result.worked_minutes,
        approval_status:result.approval_status,
      },
      ip,
    );
    return result;
  }

  async submissions(user: CoreUser, query: AttendanceSubmissionsListQuery) {
    const tenantId = this.requireTenant(user);
    const organizationWide = managerSeesEveryone(user) || hasAnyExplicitPermission(user,[
      "hrms.attendance.manage","hrms.attendance.edit","hrms.attendance.record",
    ]);
    if (!reviewRoles.has(user.role) && !organizationWide && !hasExplicitPermission(user,"hrms.attendance.approve")) {
      throw new ForbiddenException("You do not have access to attendance submissions.");
    }
    return this.tenantDb.withTenantTransaction(async (client) => {
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const sessionsReady = await this.punchSessionsSchemaReady(client);
      if (!sessionsReady) return { items: [], timezone };

      if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        const result = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT e.id FROM core_employees e
             WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
             UNION
             SELECT e.id FROM core_employees e
             JOIN team parent ON e.manager_id=parent.id
             WHERE e.tenant_id=$1 AND e.status<>'terminated'
           )
           SELECT a.id,a.employee_id,a.work_date,a.status,a.worked_minutes,
                  a.check_in_at,a.check_out_at,a.approval_status,a.approval_comment,
                  a.submitted_at,a.missed_punch_out,
                  e.full_name,e.employee_code,e.job_title,d.name AS department_name,
                  (SELECT count(*)::integer FROM attendance_punch_events p
                   WHERE p.tenant_id=a.tenant_id AND p.employee_id=a.employee_id
                     AND p.work_date=a.work_date AND p.punch_type='out') AS session_count
           FROM attendance_records a
           JOIN team t ON t.id=a.employee_id
           JOIN core_employees e ON e.tenant_id=a.tenant_id AND e.id=a.employee_id
           LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           WHERE a.tenant_id=$1 AND a.capture_method='employee_punch'
             AND a.approval_status=$3 AND a.employee_id<>$2
           ORDER BY a.submitted_at DESC NULLS LAST,a.work_date DESC,a.id DESC LIMIT $4`,
          [tenantId,manager.id,query.status,query.limit],
        );
        return { items: result.rows, timezone };
      }

      const result = await client.query(
        `SELECT a.id,a.employee_id,a.work_date,a.status,a.worked_minutes,
                a.check_in_at,a.check_out_at,a.approval_status,a.approval_comment,
                a.submitted_at,a.missed_punch_out,
                e.full_name,e.employee_code,e.job_title,d.name AS department_name,
                (SELECT count(*)::integer FROM attendance_punch_events p
                 WHERE p.tenant_id=a.tenant_id AND p.employee_id=a.employee_id
                   AND p.work_date=a.work_date AND p.punch_type='out') AS session_count
         FROM attendance_records a
         JOIN core_employees e ON e.tenant_id=a.tenant_id AND e.id=a.employee_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE a.tenant_id=$1 AND a.capture_method='employee_punch'
           AND a.approval_status=$2
           AND (a.created_by IS NULL OR a.created_by<>$4)
         ORDER BY a.submitted_at DESC NULLS LAST,a.work_date DESC,a.id DESC LIMIT $3`,
        [tenantId,query.status,query.limit,user.id],
      );
      return { items: result.rows, timezone };
    });
  }

  async decideSubmission(
    user: CoreUser,
    id: string,
    input: AttendanceSubmissionDecisionInput,
    ip: string,
  ) {
    const organizationWide = managerSeesEveryone(user) || hasAnyExplicitPermission(user,[
      "hrms.attendance.manage","hrms.attendance.edit","hrms.attendance.record",
    ]);
    if (!reviewRoles.has(user.role) && !hasExplicitPermission(user,"hrms.attendance.approve")) {
      throw new ForbiddenException("Only an HR administrator or the employee’s manager can review attendance submissions.");
    }
    const tenantId = this.requireTenant(user);
    const decided = await this.tenantDb.withTenantTransaction(async (client) => {
      const found = await client.query<{
        id: string; employee_id: string; work_date: Date | string; status: string;
        worked_minutes: number; approval_status: string; created_by: string | null;
      }>(
        `SELECT id,employee_id,work_date,status,worked_minutes,approval_status,created_by
         FROM attendance_records
         WHERE tenant_id=$1 AND id=$2 AND capture_method='employee_punch'
         FOR UPDATE`,
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Attendance submission not found.");
      const record = found.rows[0];
      if (record.approval_status === "approved") {
        throw new ConflictException("This attendance record is already approved and locked.");
      }
      if (record.approval_status !== "submitted") {
        throw new ConflictException("Only submitted attendance records can be reviewed.");
      }
      if (record.created_by === user.id) {
        throw new ConflictException("You cannot review your own attendance submission.");
      }
      if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        const inTeam = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT e.id FROM core_employees e
             WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
             UNION
             SELECT e.id FROM core_employees e
             JOIN team parent ON e.manager_id=parent.id
             WHERE e.tenant_id=$1 AND e.status<>'terminated'
           )
           SELECT EXISTS(SELECT 1 FROM team WHERE id=$3) AS allowed`,
          [tenantId,manager.id,record.employee_id],
        );
        if (!inTeam.rows[0]?.allowed) {
          throw new ForbiddenException("You can review only attendance submissions from your team.");
        }
      }
      const workDate = record.work_date instanceof Date
        ? record.work_date.toISOString().slice(0, 10)
        : String(record.work_date).slice(0, 10);
      const updated = await client.query(
        `UPDATE attendance_records
         SET approval_status=$3,
             approval_comment=$4,
             approved_by=$5,
             approved_at=now(),
             updated_by=$5,
             updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,work_date,status,worked_minutes,approval_status,
                   approval_comment,approved_by,approved_at,updated_at`,
        [tenantId,id,input.status,input.comment ?? null,user.id],
      );
      await createEmployeeNotification(client,{
        tenantId,
        employeeId: String(record.employee_id),
        eventKey: `attendance-punch-decision:${id}:${input.status}:${Date.now()}`,
        category: "attendance",
        title: input.status === "approved"
          ? "Your daily attendance was approved"
          : "Your daily attendance was rejected",
        message: input.status === "approved"
          ? `Your attendance for ${workDate} (${formatWorkedHours(record.worked_minutes)}) has been approved and locked.`
          : `Your attendance for ${workDate} was rejected${input.comment ? `: ${input.comment}` : ". You can submit a regularization request."}`,
        href: "/my-attendance",
      });
      return { record: updated.rows[0], employee_id: record.employee_id, work_date: workDate };
    });
    await this.audit(
      user,tenantId,`hrms.attendance.submission_${input.status}`,
      "attendance_record",id,
      { work_date: decided.work_date, employee_id: decided.employee_id, comment: input.comment ?? null },
      ip,
    );
    return decided.record;
  }

  async teamAttendance(user: CoreUser, query: TeamAttendanceQuery) {
    const organizationWide = managerSeesEveryone(user) ||
      (user.permissionCodes?.includes("hrms.attendance.manage") ?? false);
    if (user.role !== "manager" && !organizationWide) {
      throw new ForbiddenException("This attendance view is not available for your access profile.");
    }
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const manager = organizationWide ? null : await this.findLinkedEmployee(client,tenantId,user);
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const date = query.work_date ?? this.todayInTimeZone(timezone);
      const result = await client.query(
        `WITH RECURSIVE team(id) AS (
           SELECT e.id FROM core_employees e
           WHERE e.tenant_id=$1 AND ($4::boolean OR e.manager_id=$2) AND e.status IN ('active','on_leave')
           UNION
           SELECT e.id FROM core_employees e
           JOIN team parent ON e.manager_id=parent.id
           WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
         )
         SELECT e.id AS employee_id,e.employee_code,e.full_name,e.job_title,
                d.name AS department_name,a.id AS attendance_id,a.work_date,a.status,
                a.check_in_at,a.check_out_at,a.note,
                count(e.id) OVER()::integer AS team_total,
                count(a.id) OVER()::integer AS marked_total,
                count(a.id) FILTER (WHERE a.status IN ('present','work_from_home')) OVER()::integer AS present_total,
                count(a.id) FILTER (WHERE a.status='absent') OVER()::integer AS absent_total,
                count(a.id) FILTER (WHERE a.status='half_day') OVER()::integer AS half_day_total,
                count(a.id) FILTER (WHERE a.status='on_leave') OVER()::integer AS on_leave_total
         FROM team t
         JOIN core_employees e ON e.tenant_id=$1 AND e.id=t.id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN attendance_records a
           ON a.tenant_id=e.tenant_id AND a.employee_id=e.id AND a.work_date=$3
         ORDER BY e.full_name,e.id LIMIT 500`,
        [tenantId,manager?.id ?? null,date,organizationWide],
      );
      const items = result.rows;
      const summaryRow = items[0];
      const summary = {
        active_employees:summaryRow?.team_total ?? 0,
        marked:summaryRow?.marked_total ?? 0,
        present:summaryRow?.present_total ?? 0,
        absent:summaryRow?.absent_total ?? 0,
        half_day:summaryRow?.half_day_total ?? 0,
        on_leave:summaryRow?.on_leave_total ?? 0,
      };
      const records = items.map(({team_total,marked_total,present_total,absent_total,half_day_total,on_leave_total,...item})=>item);
      return {
        work_date:date,timezone,
        manager:{full_name:manager?.full_name ?? "All employees"},
        summary,items:records,
      };
    });
  }

  async corrections(user: CoreUser, query: AttendanceCorrectionsListQuery) {
    const tenantId = this.requireTenant(user);
    const organizationWide = managerSeesEveryone(user) || hasAnyExplicitPermission(user,[
      "hrms.attendance.manage","hrms.attendance.edit","hrms.attendance.record",
    ]);
    if (user.role === "employee" && !organizationWide) {
      const employee = await this.tenantDb.withTenantTransaction((client) =>
        this.findLinkedEmployee(client,tenantId,user));
      return this.tenantDb.withTenantTransaction(async (client) => {
        const timezone = await this.timeZoneForTenant(client,tenantId);
        const result = await client.query(
          `SELECT r.id,r.employee_id,r.work_date,r.requested_status,
                  r.check_in_at,r.check_out_at,r.reason,r.status,r.decision_note,
                  r.decided_at,r.created_at,COALESCE(r.submitted_by=$5,FALSE) AS is_own_request,
                  e.full_name,e.employee_code
           FROM attendance_correction_requests r
           JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
           WHERE r.tenant_id=$1 AND r.employee_id=$2
             AND ($3::text IS NULL OR r.status=$3)
           ORDER BY r.created_at DESC,r.id DESC LIMIT $4`,
          [tenantId,employee.id,query.status ?? null,query.limit,user.id],
        );
        return {items:result.rows,timezone};
      });
    }
    if (!reviewRoles.has(user.role) && !organizationWide) {
      throw new ForbiddenException("You do not have access to attendance corrections.");
    }
    return this.tenantDb.withTenantTransaction(async (client) => {
      if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        const timezone = await this.timeZoneForTenant(client,tenantId);
        const result = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT e.id FROM core_employees e
             WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
             UNION
             SELECT e.id FROM core_employees e
             JOIN team parent ON e.manager_id=parent.id
             WHERE e.tenant_id=$1 AND e.status<>'terminated'
           )
           SELECT r.id,r.employee_id,r.work_date,r.requested_status,
                  r.check_in_at,r.check_out_at,r.reason,r.status,r.decision_note,
                  r.decided_at,r.created_at,COALESCE(r.submitted_by=$5,FALSE) AS is_own_request,
                  e.full_name,e.employee_code
           FROM attendance_correction_requests r
           JOIN team t ON t.id=r.employee_id
           JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
           WHERE r.tenant_id=$1 AND ($3::text IS NULL OR r.status=$3)
              AND (r.submitted_by IS NULL OR r.submitted_by<>$5)
           ORDER BY r.created_at DESC,r.id DESC LIMIT $4`,
          [tenantId,manager.id,query.status ?? null,query.limit,user.id],
        );
        return {items:result.rows,timezone};
      }
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const result = await client.query(
        `SELECT r.id,r.employee_id,r.work_date,r.requested_status,
                r.check_in_at,r.check_out_at,r.reason,r.status,r.decision_note,
                r.decided_at,r.created_at,COALESCE(r.submitted_by=$4,FALSE) AS is_own_request,
                e.full_name,e.employee_code
         FROM attendance_correction_requests r
         JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
         WHERE r.tenant_id=$1 AND ($2::text IS NULL OR r.status=$2)
           AND (r.submitted_by IS NULL OR r.submitted_by<>$4)
         ORDER BY r.created_at DESC,r.id DESC LIMIT $3`,
        [tenantId,query.status ?? null,query.limit,user.id],
      );
      return {items:result.rows,timezone};
    });
  }

  async createCorrection(user: CoreUser, input: AttendanceCorrectionInput, ip: string) {
    this.requireEmployee(user);
    const tenantId = this.requireTenant(user);
    const request = await this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      const manager = await client.query(
        "SELECT manager_id FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,employee.id],
      );
      const managerId=manager.rows[0]?.manager_id;
      const today = await this.todayForTenant(client,tenantId);
      if (input.work_date > today) throw new ConflictException("Attendance corrections can only be requested for today or an earlier date.");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenantId}:${employee.id}:${input.work_date}:attendance-correction`]);
      if (await this.punchSessionsSchemaReady(client)) {
        const existingDay = await client.query<{ approval_status: string }>(
          `SELECT approval_status FROM attendance_records
           WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date`,
          [tenantId,employee.id,input.work_date],
        );
        if (existingDay.rows[0]?.approval_status === "approved") {
          throw new ConflictException("This day's attendance is already approved and locked.");
        }
      }
      const result = await client.query(
        `INSERT INTO attendance_correction_requests
           (tenant_id,employee_id,work_date,requested_status,check_in_at,check_out_at,reason,submitted_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING id,employee_id,work_date,requested_status,check_in_at,
                   check_out_at,reason,status,created_at`,
        [tenantId,employee.id,input.work_date,input.status,input.check_in_at ?? null,
          input.check_out_at ?? null,input.reason,user.id],
      );
      if(managerId) {
        await createEmployeeNotification(client,{
          tenantId,employeeId:String(managerId),eventKey:`attendance-correction:${result.rows[0].id}`,
          category:"attendance",title:"An attendance correction needs review",
          message:"A member of your reporting team submitted an attendance correction.",
          href:"/manager-approvals",
        });
      }
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.attendance.correction_requested",
      "attendance_correction",request.id,{work_date:input.work_date,status:input.status},ip);
    return request;
  }

  async decideCorrection(
    user: CoreUser,
    id: string,
    input: AttendanceCorrectionDecisionInput,
    ip: string,
  ) {
    const organizationWide = managerSeesEveryone(user) || hasAnyExplicitPermission(user,[
      "hrms.attendance.manage","hrms.attendance.edit","hrms.attendance.record",
    ]);
    if (!reviewRoles.has(user.role) && !hasExplicitPermission(user,"hrms.attendance.approve")) {
      throw new ForbiddenException("Only an HR administrator or the employee’s manager can review corrections.");
    }
    const tenantId = this.requireTenant(user);
    const correction = await this.tenantDb.withTenantTransaction(async (client) => {
      const found = await client.query(
        `SELECT employee_id,work_date,requested_status,status,check_in_at,check_out_at,reason,submitted_by
         FROM attendance_correction_requests
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Attendance correction not found.");
      const request = found.rows[0];
      if (request.status !== "pending") throw new ConflictException("Only pending correction requests can be reviewed.");
      if (request.submitted_by === user.id) throw new ConflictException("You cannot review your own attendance correction.");
      if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        const inTeam = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT e.id FROM core_employees e
             WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
             UNION
             SELECT e.id FROM core_employees e
             JOIN team parent ON e.manager_id=parent.id
             WHERE e.tenant_id=$1 AND e.status<>'terminated'
           )
           SELECT EXISTS(SELECT 1 FROM team WHERE id=$3) AS allowed`,
          [tenantId,manager.id,request.employee_id],
        );
        if (!inTeam.rows[0]?.allowed) throw new ForbiddenException("You can review only corrections from your team.");
      }
      if (input.status === "approved") {
        await client.query(
          `INSERT INTO attendance_records
             (tenant_id,employee_id,work_date,status,check_in_at,check_out_at,note,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)
           ON CONFLICT(tenant_id,employee_id,work_date) DO UPDATE SET
             status=EXCLUDED.status,check_in_at=EXCLUDED.check_in_at,
             check_out_at=EXCLUDED.check_out_at,note=EXCLUDED.note,
             updated_by=EXCLUDED.updated_by,updated_at=now()`,
          [tenantId,request.employee_id,request.work_date,request.requested_status,request.check_in_at,
            request.check_out_at,request.reason,user.id],
        );
      }
      const result = await client.query(
        `UPDATE attendance_correction_requests SET status=$3,decision_note=$4,
           decided_by=$5,decided_at=now(),updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,work_date,status,decision_note,decided_by,decided_at,updated_at`,
        [tenantId,id,input.status,input.decision_note ?? null,user.id],
      );
      await createEmployeeNotification(client,{
        tenantId,employeeId:String(request.employee_id),
        eventKey:`attendance-correction-decision:${id}:${input.status}`,
        category:"attendance",
        title:input.status==="approved"?"Your attendance correction was approved":"Your attendance correction was declined",
        message:"Your attendance correction has a new decision.",
        href:"/my-attendance",
      });
      return {request:result.rows[0],employee_id:request.employee_id,work_date:request.work_date};
    });
    await this.audit(user,tenantId,`hrms.attendance.correction_${input.status}`,
      "attendance_correction",id,{work_date:correction.work_date,employee_id:correction.employee_id},ip);
    return correction.request;
  }

  private async findLinkedEmployee(
    client: { query: (sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}> },
    tenantId: string,
    user: CoreUser,
  ) {
    if (!user.email) throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const result = await client.query(
      `SELECT id,full_name,employee_code FROM core_employees
       WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
       ORDER BY id LIMIT 2`,
      [tenantId,user.email.trim()],
    );
    if (result.rows.length !== 1) {
      throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    }
    return result.rows[0] as {id:string;full_name:string;employee_code:string};
  }

  private async timeZoneForTenant(
    client: { query: (sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}> },
    tenantId: string,
  ) {
    const settings = await client.query(
      "SELECT timezone FROM core_work_settings WHERE tenant_id=$1",
      [tenantId],
    );
    return String(settings.rows[0]?.timezone ?? "Asia/Kolkata");
  }

  private async workSettingsForTenant(
    client: { query: (sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}> },
    tenantId: string,
  ) {
    const settings = await client.query(
      "SELECT timezone,full_day_hours,half_day_hours FROM core_work_settings WHERE tenant_id=$1",
      [tenantId],
    );
    const row = settings.rows[0];
    return {
      timezone: String(row?.timezone ?? "Asia/Kolkata"),
      fullDayHours: Number(row?.full_day_hours ?? 8) || 8,
      halfDayHours: Number(row?.half_day_hours ?? 4) || 4,
    };
  }

  private async punchSessionsSchemaReady(
    client: { query: (sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}> },
  ) {
    const result = await client.query(
      "SELECT to_regclass('public.attendance_punch_events') IS NOT NULL AS ready",
    );
    return Boolean(result.rows[0]?.ready);
  }

  private todayInTimeZone(timeZone: string, at = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA",{
      timeZone,year:"numeric",month:"2-digit",day:"2-digit",
    }).formatToParts(at);
    const value = (type:Intl.DateTimeFormatPartTypes) => parts.find((part)=>part.type===type)?.value;
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  private async todayForTenant(
    client: { query: (sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}> },
    tenantId: string,
  ) {
    return this.todayInTimeZone(await this.timeZoneForTenant(client,tenantId));
  }

  private async audit(
    user: CoreUser,
    tenantId: string,
    action: string,
    entity: string,
    entityId: string,
    afterValue: Record<string, unknown>,
    ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,entityId,JSON.stringify(afterValue),ip],
    );
  }

  private requireTenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireEmployee(user: CoreUser) {
    this.requireTenant(user);
    if (user.role !== "employee" && !hasOwnRecordPermission(user,[
      "hrms.attendance.view","hrms.attendance.correct",
    ])) {
      throw new ForbiddenException("Employee self-service is not available for this account.");
    }
  }
}
