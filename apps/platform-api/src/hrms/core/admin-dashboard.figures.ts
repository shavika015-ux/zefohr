import type { PoolClient } from "pg";
import type { PlatformDatabase } from "../../database/platform-database.js";
import { decryptPayDetails } from "../payroll/payroll-crypto.js";
import { moneyToPaise } from "../payroll/payroll.schema.js";

/** Read-only figures behind the Super Admin dashboard charts and lists. */

const DAY = 86_400_000;
const WEEKS = 8;
/** How many items already existed at the end of each of the last 8 weeks, from their ages in days. */
export const weeklyTrend = (ages: number[]) =>
  Array.from({ length: WEEKS }, (_, index) => ages.filter((age) => age >= (WEEKS - 1 - index) * 7).length);
export const ageInDays = (value: Date | string) => Math.max(0, (Date.now() - new Date(value).getTime()) / DAY);

async function available(client: PoolClient, names: string[]) {
  const result = await client.query<{ name: string }>(
    "SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass('public.'||name) IS NOT NULL", [names]);
  return new Set(result.rows.map((row) => row.name));
}

export async function workspaceFigures(client: PoolClient, tenantId: string, withPayroll: boolean) {
  const tables = await available(client, ["attendance_correction_requests", "core_attendance_requests", "core_timesheets",
    "core_attendance_month_closures", "core_payroll_periods", "core_holidays", "core_master_audit", "core_employee_documents", "core_employee_detail_sections"]);
  const rows = async <T extends object>(sql: string) => (await client.query<T>(sql, [tenantId])).rows;

  const headcount = await rows<{ month: string; employees: number }>(
    `SELECT to_char(m.month,'YYYY-MM') AS month,count(e.id)::int AS employees
     FROM generate_series(date_trunc('month',current_date)-interval '11 months',date_trunc('month',current_date),interval '1 month') AS m(month)
     LEFT JOIN core_employees e ON e.tenant_id=$1 AND e.status IN ('active','on_leave')
       AND COALESCE(e.hire_date,e.created_at::date)<LEAST((m.month+interval '1 month')::date,current_date+1)
     GROUP BY m.month ORDER BY m.month`);
  // Approved leave counts on days when the employee has no attendance record of their own.
  const attendance = await rows<{ date: string; present: number; on_leave: number; staff: number }>(
    `WITH days AS (SELECT d::date AS day FROM generate_series(current_date-13,current_date,interval '1 day') d),
     staff AS (SELECT id,COALESCE(hire_date,created_at::date) AS joined FROM core_employees WHERE tenant_id=$1 AND status IN ('active','on_leave'))
     SELECT to_char(days.day,'YYYY-MM-DD') AS date,count(staff.id)::int AS staff,
       count(*) FILTER (WHERE a.status IN ('present','half_day','work_from_home'))::int AS present,
       count(*) FILTER (WHERE a.status='on_leave' OR (a.id IS NULL AND EXISTS (
         SELECT 1 FROM leave_requests l WHERE l.tenant_id=$1 AND l.employee_id=staff.id AND l.status='approved'
           AND days.day BETWEEN l.starts_on AND l.ends_on)))::int AS on_leave
     FROM days LEFT JOIN staff ON staff.joined<=days.day
     LEFT JOIN attendance_records a ON a.tenant_id=$1 AND a.employee_id=staff.id AND a.work_date=days.day
     GROUP BY days.day ORDER BY days.day`);

  const waiting = await rows<{ kind: string; created_at: Date }>([
    "SELECT 'leave' AS kind,created_at FROM leave_requests WHERE tenant_id=$1 AND status='pending'",
    ...(tables.has("attendance_correction_requests") ? ["SELECT 'regularization',created_at FROM attendance_correction_requests WHERE tenant_id=$1 AND status='pending'"] : []),
    ...(tables.has("core_attendance_requests") ? [`SELECT CASE WHEN request_type IN ('overtime','comp_off') THEN 'overtime' ELSE 'on_duty' END,created_at
      FROM core_attendance_requests WHERE tenant_id=$1 AND status='pending'`] : []),
    ...(tables.has("core_timesheets") ? ["SELECT 'timesheet',submitted_at FROM core_timesheets WHERE tenant_id=$1 AND status='submitted'"] : []),
  ].join(" UNION ALL "));
  const count = (kind: string) => waiting.filter((row) => row.kind === kind).length;
  const between = (from: number, to: number) => waiting.filter((row) => { const age = ageInDays(row.created_at); return age >= from && age < to; }).length;
  const pending = {
    kinds: { leave: count("leave"), regularization: count("regularization"), on_duty: count("on_duty"), overtime: count("overtime"), timesheet: count("timesheet") },
    ages: [between(0, 1), between(1, 3), between(3, 7), between(7, Infinity)],
  };

  const upcoming: Array<{ date: string; title: string; note: string; href: string }> = [];
  const next = async (sql: string, make: (row: { date: string; name: string; total: number }) => (typeof upcoming)[number]) => {
    const row = (await rows<{ date: string; name: string; total: number }>(sql))[0];
    if (row?.date) upcoming.push(make(row));
  };
  const attendanceOpen = pending.kinds.regularization + pending.kinds.on_duty + pending.kinds.overtime;
  if (tables.has("core_attendance_month_closures")) await next(
    `SELECT to_char(date_trunc('month',current_date)+interval '1 month'-interval '1 day','YYYY-MM-DD') AS date,trim(to_char(current_date,'Month')) AS name
     WHERE NOT EXISTS (SELECT 1 FROM core_attendance_month_closures WHERE tenant_id=$1 AND month_start=date_trunc('month',current_date)::date)`,
    (row) => ({ date: row.date, title: "Attendance lock", note: `${row.name} muster, ${attendanceOpen} ${attendanceOpen === 1 ? "request" : "requests"} open`, href: "/attendance-processing" }));
  if (tables.has("core_payroll_periods")) await next(
    `SELECT to_char(cutoff_date,'YYYY-MM-DD') AS date,name FROM core_payroll_periods
     WHERE tenant_id=$1 AND status='active' AND cutoff_date>=current_date ORDER BY cutoff_date,name LIMIT 1`,
    (row) => ({ date: row.date, title: "Payroll cut-off", note: row.name, href: "/payroll" }));
  if (tables.has("core_holidays")) await next(
    `SELECT to_char(holiday_date,'YYYY-MM-DD') AS date,name FROM core_holidays
     WHERE tenant_id=$1 AND archived_at IS NULL AND holiday_date>=current_date ORDER BY holiday_date,name LIMIT 1`,
    (row) => ({ date: row.date, title: "Holiday", note: row.name, href: "/work-schedule" }));
  await next(
    `SELECT to_char(min(confirmation_date),'YYYY-MM-DD') AS date,count(*)::int AS total FROM core_employees
     WHERE tenant_id=$1 AND status IN ('active','on_leave') AND confirmation_date BETWEEN current_date AND current_date+45`,
    (row) => ({ date: row.date, title: "Probation reviews", note: `${row.total} ${row.total === 1 ? "confirmation" : "confirmations"} due in 45 days`, href: "/employees" }));

  const [people] = await rows<{ probation: number }>(
    `SELECT count(*) FILTER (WHERE confirmation_date BETWEEN current_date AND current_date+45)::int AS probation
     FROM core_employees WHERE tenant_id=$1 AND status IN ('active','on_leave')`);
  const [bank] = tables.has("core_employee_detail_sections") ? await rows<{ missing: number }>(
    `SELECT count(*)::int AS missing FROM core_employees e WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
       AND NOT EXISTS (SELECT 1 FROM core_employee_detail_sections s
         WHERE s.tenant_id=$1 AND s.employee_id=e.id AND s.section_key='bank_details' AND s.encrypted_data IS NOT NULL)`) : [];
  const [storage] = tables.has("core_employee_documents")
    ? await rows<{ bytes: string }>("SELECT COALESCE(sum(byte_size),0)::text AS bytes FROM core_employee_documents WHERE tenant_id=$1") : [];
  const changes = tables.has("core_master_audit") ? await rows<Change>(
    `SELECT actor_user_id,created_at,master_key AS subject,action,
            COALESCE(after_value->>'name',before_value->>'name') AS name
     FROM core_master_audit WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 80`) : [];

  return {
    figures: {
      headcount, attendance, pending, upcoming,
      payroll: withPayroll ? await payrollCost(client, tenantId) : null,
      bank_missing: bank ? Number(bank.missing) : null,
      probation_due: Number(people?.probation ?? 0),
      storage_bytes: storage ? Number(storage.bytes) : null,
    },
    changes,
  };
}

/** Gross pay of the last six approved or locked runs. "unreadable" when the saved amounts cannot be read. */
async function payrollCost(client: PoolClient, tenantId: string) {
  const entries = (await client.query<{ month: string; id: string; ciphertext: Buffer; nonce: Buffer; tag: Buffer; key_id: string }>(
    `WITH runs AS (
       SELECT id,period_start FROM payroll_runs
       WHERE tenant_id=$1 AND status IN ('approved','locked') AND reversed_at IS NULL ORDER BY period_start DESC LIMIT 6
     )
     SELECT to_char(runs.period_start,'YYYY-MM') AS month,p.id,p.encrypted_compensation AS ciphertext,
            p.encryption_nonce AS nonce,p.encryption_tag AS tag,p.key_id
     FROM runs JOIN payroll_entries p ON p.tenant_id=$1 AND p.run_id=runs.id ORDER BY runs.period_start`, [tenantId])).rows;
  const totals = new Map<string, bigint>();
  try {
    for (const row of entries) totals.set(row.month, (totals.get(row.month) ?? 0n) + moneyToPaise(decryptPayDetails(tenantId, row.id, row).gross_amount));
  } catch { return "unreadable" as const; }
  return [...totals].map(([month, paise]) => ({ month, gross: Number(paise) / 100 }));
}

type Change = { actor_user_id: string | null; created_at: Date; subject: string; action: string; name: string | null };
const words = (value: string) => value.replace(/[-_.]+/g, " ").trim();
const singular = (value: string) => value.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
const plural = (value: string) => value.endsWith("s") ? value : /[^aeiou]y$/.test(value) ? value.replace(/y$/, "ies") : `${value}s`;
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** The last few changes in plain words. Runs of the same change by one person become one line. */
export function describeChanges(changes: Change[], people: Map<string, string>, limit = 5) {
  const groups: Array<{ first: Change; total: number; last: Date }> = [];
  for (const change of [...changes].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())) {
    const group = groups.at(-1);
    const at = new Date(change.created_at);
    if (group && group.first.subject === change.subject && group.first.action === change.action
      && group.first.actor_user_id === change.actor_user_id && group.last.getTime() - at.getTime() < 10 * 60_000) { group.total++; group.last = at; }
    else if (groups.length === limit) break;
    else groups.push({ first: change, total: 1, last: at });
  }
  return groups.map(({ first, total }) => {
    const subject = words(first.subject);
    const action = first.action === "catalogue_seeded" ? "added" : words(first.action);
    return {
      text: total > 1 ? `${total} ${plural(subject)} ${action}` : sentence(`${singular(subject)}${first.name ? ` "${first.name}"` : ""} ${action}`),
      actor: (first.actor_user_id && people.get(first.actor_user_id)) || "System",
      at: new Date(first.created_at).toISOString(),
    };
  });
}

/** Sign-in history, account ages and account-level changes, kept in the platform database. */
export async function accountFigures(database: PlatformDatabase, tenantId: string) {
  const logins = await database.query<{ month: string; users: number }>(
    `SELECT to_char(s.at AT TIME ZONE 'Asia/Kolkata','YYYY-MM') AS month,count(DISTINCT s.user_id)::int AS users
     FROM (
       SELECT r.user_id,r.created_at AS at FROM refresh_tokens r JOIN users u ON u.id=r.user_id WHERE u.tenant_id=$1
       UNION ALL
       SELECT actor_user_id,created_at FROM audit_log WHERE tenant_id=$1 AND action='auth.sign_in.succeeded' AND actor_user_id IS NOT NULL
     ) s WHERE s.at>=date_trunc('month',now())-interval '11 months' GROUP BY 1`, [tenantId]);
  const users = await database.query<{ id: string; full_name: string; status: string; created_at: Date }>(
    "SELECT id,full_name,status,created_at FROM users WHERE tenant_id=$1", [tenantId]);
  // Reading, signing in and daily check-ins are not changes to the workspace.
  const changes = await database.query<Change>(
    `SELECT actor_user_id,created_at,regexp_replace(regexp_replace(action,'^hrms\\.',''),'\\.[^.]+$','') AS subject,
            regexp_replace(action,'^.*\\.','') AS action,NULL AS name
     FROM audit_log WHERE tenant_id=$1 AND action LIKE 'hrms.%' AND action !~ '(viewed|downloaded|exported|backfilled|punched_in|punched_out)$'
     ORDER BY created_at DESC LIMIT 80`, [tenantId]);
  return {
    logins: logins.rows,
    people: new Map(users.rows.map((row) => [row.id, row.full_name])),
    active_trend: weeklyTrend(users.rows.filter((row) => row.status === "active").map((row) => ageInDays(row.created_at))),
    changes: changes.rows,
  };
}
