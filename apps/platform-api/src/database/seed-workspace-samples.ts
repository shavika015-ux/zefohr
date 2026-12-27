/**
 * Fills the My profile screens of ONE local workspace with sample entries.
 *
 *   npm run db:seed:workspace-samples -- --tenant <workspace id>
 *   npm run db:seed:workspace-samples -- --tenant <workspace id> --team-attendance
 *   npm run db:seed:workspace-samples -- --tenant <workspace id> --remove
 *
 * Every row has a fixed id derived from the workspace, so running it again adds
 * nothing twice and --remove takes out only what this script added. Existing
 * employees keep their records: they only get entries in the new workspace
 * tables. If the owner has no employee record, a sample one (SAMPLE-001) is
 * added, with sample leave and attendance.
 *
 * --team-attendance adds nothing but attendance, marked "Sample entry", for the
 * last 10 working days of employees who have none on that day, so the dashboard
 * chart has something to show. Closed months are left alone.
 */
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { Client } from "pg";

const { values } = parseArgs({ options: { tenant: { type: "string" }, remove: { type: "boolean", default: false }, "team-attendance": { type: "boolean", default: false } } });
const tenant = values.tenant ?? "";
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tenant)) throw new Error("Pass the workspace id with --tenant.");
const connect = async (name: string) => {
  const url = process.env[name];
  if (!url) throw new Error(`${name} must be set.`);
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("Sample entries can only be added to a local development database.");
  }
  const client = new Client({ connectionString: url, application_name: "zefohr-workspace-samples" });
  await client.connect();
  return client;
};

const sampleId = (key: string) => {
  const hex = createHash("sha256").update(`workspace-sample:${tenant}:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

const posts = [
  ["post", "Welcome to Feeds", "This is where company news and announcements will appear. HR can add, and remove, posts from this tab."],
  ["post", "Year-end leave planning", "Please apply for any remaining leave early so that teams can plan their cover. Your current balance is on the Leave tab."],
  ["post", "Submit your timesheets every Friday", "Log your project hours as you go and send the week for approval on Friday from the Timesheets tab."],
  ["policy", "Leave policy (sample)", "Sample text. Replace it with your approved leave policy.\n\nApply for planned leave in advance. For sick leave, tell your manager on the same day."],
  ["policy", "Attendance policy (sample)", "Sample text. Replace it with your approved attendance policy.\n\nCheck in when you start work and check out when you finish. Request a correction if you miss a punch."],
  ["policy", "Work from home policy (sample)", "Sample text. Replace it with your approved work from home policy.\n\nAgree work from home days with your manager beforehand."],
] as const;
const projects = [["Website redesign (sample)", true], ["Mobile app (sample)", true], ["Internal operations (sample)", false]] as const;
const openings = [
  ["Senior Backend Engineer", "Engineering", "full_time", "Sample opening. Build and run the services behind our HR platform."],
  ["Product Designer", "Design", "full_time", "Sample opening. Design clear, accessible screens with product and engineering."],
  ["HR Operations Executive", "Human Resources", "full_time", "Sample opening. Support onboarding, employee records and payroll inputs."],
  ["QA Intern", "Engineering", "intern", "Sample opening. Help the team test new releases."],
] as const;
const work = [
  [0, 240, "Homepage layout"], [2, 60, "Team stand-up and planning"], [0, 180, "Review and fixes"],
  [1, 300, "Sign-in screens"], [2, 90, "Weekly review"], [1, 210, "Testing on devices"],
] as const;

const tenantDb = await connect("TRIAL_MIGRATION_DATABASE_URL");
const parentDb = await connect("PARENT_MIGRATION_DATABASE_URL");
const add = async (table: string, row: Record<string, unknown>) => {
  const columns = ["tenant_id", ...Object.keys(row)];
  await tenantDb.query(
    `INSERT INTO ${table}(${columns.join(",")}) VALUES(${columns.map((_, index) => `$${index + 1}`).join(",")}) ON CONFLICT DO NOTHING`,
    [tenant, ...Object.values(row)],
  );
};

try {
  await tenantDb.query("BEGIN");
  await tenantDb.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
  const logins = (await parentDb.query<{ id: string; email: string; full_name: string; role: string }>(
    `SELECT u.id,lower(u.email) AS email,u.full_name,u.role FROM users u JOIN tenants t ON t.id=u.tenant_id
     WHERE u.tenant_id=$1 AND u.status='active' AND t.status='active' ORDER BY u.created_at`,
    [tenant],
  )).rows;
  const owner = logins.find((login) => login.role === "owner");
  if (!owner) throw new Error("This workspace is not active or has no active owner.");
  const ownerRecord = sampleId("owner");
  const linked = async (email: string) => (await tenantDb.query<{ id: string; employee_code: string }>(
    "SELECT id,employee_code FROM core_employees WHERE tenant_id=$1 AND lower(work_email)=$2 AND status<>'terminated'", [tenant, email],
  )).rows;

  if (values.remove) await remove(ownerRecord);
  else if (values["team-attendance"]) await addTeamAttendance();
  else await seed();
  await tenantDb.query("COMMIT");
  console.log(values.remove ? "Sample entries were removed." : "Sample entries are in place.");

  async function seed() {
    const today = (await tenantDb.query<{ today: string }>(
      `SELECT (now() AT TIME ZONE COALESCE((SELECT timezone FROM core_work_settings WHERE tenant_id=$1),'Asia/Kolkata'))::date::text AS today`, [tenant],
    )).rows[0]!.today;
    const timezone = (await tenantDb.query<{ timezone: string }>("SELECT timezone FROM core_work_settings WHERE tenant_id=$1", [tenant])).rows[0]?.timezone ?? "Asia/Kolkata";
    const monday = shift(today, -weekday(today));

    for (const [index, [kind, title, body]] of posts.entries()) {
      await add("core_workspace_posts", { id: sampleId(`post-${index}`), kind, title, body, author_name: "HR Team", created_by: owner!.id, created_at: `${shift(today, -index * 2)}T04:30:00Z` });
    }
    for (const [name, billable] of projects) await add("core_projects", { id: sampleId(name), name, is_billable: billable, created_by: owner!.id });
    for (const [index, [title, department, type, description]] of openings.entries()) {
      await add("recruitment_openings", { id: sampleId(title), title, department, location: "Noida", employment_type: type, description, created_by: owner!.id, created_at: `${shift(today, -index * 4 - 1)}T05:00:00Z` });
    }
    if (!(await linked(owner!.email)).length) await addOwnerRecord(today, timezone);

    let people = 0;
    for (const login of logins) {
      const records = await linked(login.email);
      if (records.length !== 1) continue;
      people++;
      const id = records[0]!.id;
      await add("core_employee_profile_extras", {
        employee_id: id, about_me: "Sample introduction. Select Edit to write a few lines about your work, your experience and what you enjoy.",
        tags: ["Teamwork", "Planning", "Communication"], seating_location: `Floor 2, Desk ${10 + people}`, phone_extension: String(200 + people), updated_by: login.id,
      });
      // Do not touch the time of someone who already logs it.
      const own = await tenantDb.query("SELECT id FROM core_time_entries WHERE tenant_id=$1 AND employee_id=$2 LIMIT 1", [tenant, id]);
      if (!own.rowCount) for (const [week, start] of [[2, shift(monday, -14)], [1, shift(monday, -7)], [0, monday]] as const) {
        let total = 0;
        for (let day = 0; day < 5; day++) {
          const date = shift(start, day);
          if (date > today) break;
          for (const part of [0, 1]) {
            const [project, minutes, task] = work[(day * 2 + part + week) % work.length]!;
            const [name, billable] = projects[project];
            await add("core_time_entries", { id: sampleId(`time-${id}-${date}-${part}`), employee_id: id, project_id: sampleId(name), work_date: date, minutes, task, is_billable: billable, created_by: login.id });
            total += minutes;
          }
        }
        if (!week) continue;
        // Last week waits for approval, except the owner's own, so there is something to approve.
        const approved = week === 2 || login.id === owner!.id;
        await add("core_timesheets", {
          id: sampleId(`sheet-${id}-${start}`), employee_id: id, week_start: start, total_minutes: total, status: approved ? "approved" : "submitted",
          submitted_at: `${shift(start, 4)}T12:00:00Z`, decided_by: approved ? owner!.id : null, decided_at: approved ? `${shift(start, 7)}T05:00:00Z` : null,
        });
      }
      await add("recruitment_saved_openings", { employee_id: id, opening_id: sampleId("Product Designer") });
      for (const [index, stage] of ["interview", "applied"].entries()) {
        const [title] = openings[index * 3]!;
        await add("recruitment_candidates", {
          id: sampleId(`referral-${id}-${index}`), full_name: `Sample Candidate ${index + 1}`, email: `sample.candidate${people}.${index + 1}@example.com`, position_title: title,
          source: "Employee referral", stage, applied_on: shift(today, -9 + index * 5), notes: "Sample entry", opening_id: sampleId(title), referred_by_employee_id: id, created_by: login.id, updated_by: login.id,
        });
      }
    }
    console.log(`Sample entries for ${people} linked logins, ${posts.length} posts and policies, ${projects.length} projects, ${openings.length} openings.`);
  }

  async function addTeamAttendance() {
    const timezone = (await tenantDb.query<{ timezone: string }>("SELECT timezone FROM core_work_settings WHERE tenant_id=$1", [tenant])).rows[0]?.timezone ?? "Asia/Kolkata";
    const days = (await tenantDb.query<{ day: string }>(
      `SELECT d::date::text AS day FROM generate_series((now() AT TIME ZONE $2)::date-30,(now() AT TIME ZONE $2)::date-1,interval '1 day') d
       WHERE extract(isodow FROM d)<6
         AND NOT EXISTS (SELECT 1 FROM core_holidays h WHERE h.tenant_id=$1 AND h.archived_at IS NULL AND h.holiday_date=d::date)
         AND NOT EXISTS (SELECT 1 FROM core_attendance_month_closures c WHERE c.tenant_id=$1 AND c.month_start=date_trunc('month',d)::date)
       ORDER BY d DESC LIMIT 10`, [tenant, timezone])).rows.map((row) => row.day);
    const people = (await tenantDb.query<{ id: string; hired: string | null }>(
      "SELECT id,hire_date::text AS hired FROM core_employees WHERE tenant_id=$1 AND status='active' ORDER BY employee_code", [tenant])).rows;
    let added = 0;
    for (const [back, date] of days.entries()) for (const [index, person] of people.entries()) {
      if (person.hired && person.hired > date) continue;
      const turn = (index * 7 + back * 3) % 23;
      const status = turn === 4 || turn === 11 ? "on_leave" : turn % 6 === 5 ? "work_from_home" : "present";
      const minutes = 500 + turn * 2;
      const result = await tenantDb.query(
        `INSERT INTO attendance_records(tenant_id,id,employee_id,work_date,status,check_in_at,check_out_at,worked_minutes,note,approval_status,approved_by,approved_at,created_by,updated_by)
         SELECT $1,$2,$3,$4::date,$5,CASE WHEN $6::int>0 THEN start END,CASE WHEN $6::int>0 THEN start+make_interval(mins=>$6::int) END,$6::int,'Sample entry','approved',$7,now(),$7,$7
         FROM (SELECT ($4::date+time '09:30'+make_interval(mins=>$8::int)) AT TIME ZONE $9 AS start) s
         WHERE NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.tenant_id=$1 AND l.employee_id=$3 AND l.status='approved' AND $4::date BETWEEN l.starts_on AND l.ends_on)
         ON CONFLICT DO NOTHING`,
        [tenant, sampleId(`team-attendance-${person.id}-${date}`), person.id, date, status, status === "on_leave" ? 0 : minutes, owner!.id, turn, timezone]);
      added += result.rowCount ?? 0;
    }
    console.log(`Added ${added} attendance entries for ${people.length} employees over ${days.length} days.`);
  }

  /** The owner's login has no employee record, so every personal tab would stay empty. */
  async function addOwnerRecord(today: string, timezone: string) {
    const like = (await tenantDb.query(
      `SELECT company_id,department_id,location_id FROM core_employees
       WHERE tenant_id=$1 AND status='active' ORDER BY location_id IS NULL,department_id IS NULL,created_at LIMIT 1`, [tenant],
    )).rows[0] ?? {};
    await add("core_employees", {
      id: ownerRecord, employee_code: "SAMPLE-001", full_name: owner!.full_name, work_email: owner!.email, employment_type: "full_time", status: "active",
      hire_date: "2025-04-01", confirmation_date: "2025-10-01", job_title: "Director", company_id: like.company_id ?? null, department_id: like.department_id ?? null, location_id: like.location_id ?? null,
      date_of_birth: "1990-01-01", marital_status: "prefer_not_to_say", gender: "prefer_not_to_say", blood_group: "O+", nationality: "Indian", personal_email: "sample.personal@example.com",
      current_address: "Sample address, Sector 62", current_city: "Noida", current_state: "Uttar Pradesh", current_postal_code: "201301", current_country_code: "IN", permanent_same_as_current: true,
      emergency_contact_name: "Sample Contact", emergency_contact_phone: "0000000000", emergency_contact_relationship: "friend",
    });
    const sections = {
      previous_details: { employments: [{ employer_name: "Sample Company Pvt. Ltd.", job_title: "Senior Manager", start_date: "2018-06-01", end_date: "2025-03-15" }] },
      qualification_details: { qualifications: [{ level: "PG", qualification: "MBA", institution: "Sample University", specialization: "Human Resources", year_of_passing: 2014 }] },
      family_details: { members: [{ name: "Sample Family Member", relationship: "spouse" }] },
    };
    for (const [key, data] of Object.entries(sections)) await add("core_employee_detail_sections", { employee_id: ownerRecord, section_key: key, data: JSON.stringify(data), created_by: owner!.id, updated_by: owner!.id });

    const locked = new Set((await tenantDb.query<{ month: string }>("SELECT to_char(month_start,'YYYY-MM') AS month FROM core_attendance_month_closures WHERE tenant_id=$1", [tenant])).rows.map((row) => row.month));
    const open = (date: string) => !locked.has(date.slice(0, 7)) && weekday(date) < 5;
    const next = (from: string, step: 1 | -1) => { let date = from; for (let tries = 0; tries < 60 && !open(date); tries++) date = shift(date, step); return date; };
    const leaveType = (await tenantDb.query<{ id: string; code: string }>("SELECT id,code FROM core_leave_types WHERE tenant_id=$1 AND archived_at IS NULL ORDER BY created_at LIMIT 1", [tenant])).rows[0];
    let onLeave = "";
    if (leaveType) {
      await add("core_employee_leave_balances", { id: sampleId("balance"), employee_id: ownerRecord, leave_type_id: leaveType.id, accrual_start_on: `${today.slice(0, 4)}-01-01`, opening_balance: 12, created_by: owner!.id, updated_by: owner!.id });
      onLeave = next(shift(today, -8), -1);
      const requests = [
        ["pending", next(shift(today, 3), 1), "Sample request: family function"],
        ["approved", onLeave, "Sample request: personal work"],
        ["rejected", next(shift(onLeave, -4), -1), "Sample request: short trip"],
      ] as const;
      for (const [status, date, reason] of requests) if (open(date)) {
        const decided = status !== "pending";
        await add("leave_requests", {
          id: sampleId(`leave-${status}`), employee_id: ownerRecord, leave_type: leaveType.code, starts_on: date, ends_on: date, reason, status, submitted_by: owner!.id,
          decided_by: decided ? owner!.id : null, decided_at: decided ? `${shift(date, -1)}T06:00:00Z` : null, decision_note: status === "rejected" ? "Sample note: release week" : null, created_at: `${shift(decided ? date : today, -3)}T06:00:00Z`,
        });
      }
    }
    const holidays = new Set((await tenantDb.query<{ day: string }>("SELECT holiday_date::text AS day FROM core_holidays WHERE tenant_id=$1 AND archived_at IS NULL", [tenant])).rows.map((row) => row.day));
    for (let back = 1; back <= 26; back++) {
      const date = shift(today, -back);
      if (!open(date) || date === onLeave || holidays.has(date)) continue;
      const start = 540 + [2, 6, 25, 0, 8, 4][back % 6]!;
      const minutes = 520 + [18, 5, 32, 11][back % 4]!;
      const clock = (value: number) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
      const at = async (value: number) => (await tenantDb.query<{ at: Date }>("SELECT ($1::date+$2::time) AT TIME ZONE $3 AS at", [date, clock(value), timezone])).rows[0]!.at;
      await add("attendance_records", {
        id: sampleId(`attendance-${date}`), employee_id: ownerRecord, work_date: date, status: "present", check_in_at: await at(start), check_out_at: await at(start + minutes), worked_minutes: minutes,
        note: "Sample entry", approval_status: "approved", approved_by: owner!.id, approved_at: new Date(), created_by: owner!.id, updated_by: owner!.id,
      });
    }
  }

  async function remove(ownerId: string) {
    const drop = (table: string, column: string, ids: string[]) => tenantDb.query(`DELETE FROM ${table} WHERE tenant_id=$1 AND ${column}=ANY($2::uuid[])`, [tenant, ids]);
    const people = (await tenantDb.query<{ id: string }>("SELECT id FROM core_employees WHERE tenant_id=$1", [tenant])).rows.map((row) => row.id);
    const days = Array.from({ length: 800 }, (_, index) => shift(new Date().toISOString().slice(0, 10), 2 - index));
    const openingIds = openings.map(([title]) => sampleId(title));
    await drop("core_timesheets", "id", people.flatMap((id) => days.map((day) => sampleId(`sheet-${id}-${day}`))));
    await drop("core_time_entries", "id", people.flatMap((id) => days.flatMap((day) => [0, 1].map((part) => sampleId(`time-${id}-${day}-${part}`)))));
    await tenantDb.query("DELETE FROM core_employee_profile_extras WHERE tenant_id=$1 AND about_me LIKE 'Sample introduction.%'", [tenant]);
    await drop("recruitment_candidates", "id", people.flatMap((id) => [0, 1].map((index) => sampleId(`referral-${id}-${index}`))));
    await tenantDb.query("DELETE FROM recruitment_saved_openings WHERE tenant_id=$1 AND opening_id=$2 AND employee_id=ANY($3::uuid[])", [tenant, sampleId("Product Designer"), people]);
    await drop("core_workspace_posts", "id", posts.map((_, index) => sampleId(`post-${index}`)));
    // Anything real that people attached to a sample project, opening or employee stops the removal.
    await drop("core_projects", "id", projects.map(([name]) => sampleId(name)));
    await drop("recruitment_openings", "id", openingIds);
    await drop("attendance_records", "id", days.map((day) => sampleId(`attendance-${day}`)));
    await drop("attendance_records", "id", people.flatMap((id) => days.map((day) => sampleId(`team-attendance-${id}-${day}`))));
    await drop("leave_requests", "id", ["pending", "approved", "rejected"].map((status) => sampleId(`leave-${status}`)));
    await drop("core_employee_leave_balances", "id", [sampleId("balance")]);
    await drop("core_employee_detail_sections", "employee_id", [ownerId]);
    await drop("core_employees", "id", [ownerId]);
  }
} catch (error) {
  await tenantDb.query("ROLLBACK");
  if ((error as { code?: string }).code === "23503") console.error("Nothing was removed: real entries are attached to a sample project, opening or employee. Delete those first.");
  throw error;
} finally {
  await Promise.all([tenantDb.end(), parentDb.end()]);
}
