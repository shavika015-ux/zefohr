import "reflect-metadata";
import assert from "node:assert/strict";
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { Pool } from "pg";
import type { CoreUser } from "../../hrms/core/core.service.js";
import { postCreateSchema, profileExtrasSchema, timesheetSubmitSchema } from "../../hrms/employee-workspace.schema.js";
import { EmployeeWorkspaceService } from "../../hrms/employee-workspace.service.js";
import { localPostgres } from "./local-postgres.js";

// WORKSPACE_TEST_DATABASE_URL may name a disposable local database that already has every migration.
const given = process.env.WORKSPACE_TEST_DATABASE_URL;
if (given && new URL(given).hostname !== "127.0.0.1") throw new Error("Use a disposable database on 127.0.0.1.");
const local = given ? null : await localPostgres();
const pool = local?.pool ?? new Pool({ connectionString: given });
const tables = "core_employee_profile_extras,core_workspace_posts,core_projects,core_timesheets,recruitment_openings";
if (local) await local.admin.query(`GRANT SELECT,INSERT,UPDATE ON ${tables} TO zefohr_trial_app;
  GRANT SELECT,INSERT,DELETE ON core_time_entries,recruitment_saved_openings TO zefohr_trial_app;
  GRANT SELECT ON core_work_settings TO zefohr_trial_app`);

const hex = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
const uuid = (last: number) => `${hex}-0000-4000-8000-${String(last).padStart(12, "0")}`;
const user = (tenant: number, name: string, role: string): CoreUser => ({ id: uuid(name.length + tenant * 100), tenantId: uuid(tenant), role, email: `${name}@example.test`, fullName: name });
const manager = user(1, "manager", "manager"), worker = user(1, "worker", "employee"), peer = user(1, "someone", "employee"), hr = user(1, "hr", "hr_admin");
const stranger = user(2, "worker", "employee"), strangerHr = user(2, "hr", "owner");
const audit: string[] = [];

async function inTenant<T>(tenantId: string, run: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE zefohr_trial_app");
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
const as = (who: CoreUser) => new EmployeeWorkspaceService(
  { withTenantTransaction: (run: (client: PoolClient) => Promise<unknown>) => inTenant(who.tenantId!, run) } as never,
  { query: async (_sql: string, values: unknown[]) => { audit.push(String(values[2])); return { rows: [] }; } } as never,
);
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

try {
  for (const [who, id, managerId] of [[manager, 11, null], [worker, 12, 11], [peer, 13, null], [stranger, 21, null]] as const) {
    await inTenant(who.tenantId!, (client) => client.query(
      "INSERT INTO core_employees(tenant_id,id,employee_code,full_name,work_email,employment_type,manager_id) VALUES($1,$2,$3,$4,$5,'full_time',$6)",
      [who.tenantId, uuid(id), `T${id}`, who.fullName, who.email, managerId ? uuid(managerId) : null],
    ));
  }
  // Profile extras: own record only, partial updates keep the rest, blanks clear.
  const extras = (value: unknown) => profileExtrasSchema.parse(value);
  assert.deepEqual((await as(worker).myExtras(worker)).tags, []);
  await as(worker).saveMyExtras(worker, extras({ about_me: " Hello ", tags: ["Design", "design", "QA"], phone_extension: "204" }), "");
  assert.deepEqual(await as(worker).saveMyExtras(worker, extras({ seating_location: "Desk 4" }), ""), { about_me: "Hello", tags: ["Design", "QA"], seating_location: "Desk 4", phone_extension: "204" });
  assert.equal((await as(worker).saveMyExtras(worker, extras({ about_me: " " }), "")).about_me, null);
  assert.equal((await as(stranger).myExtras(stranger)).about_me, null);
  await assert.rejects(() => as(hr).myExtras(hr), ForbiddenException);
  assert.equal(profileExtrasSchema.safeParse({ employee_id: uuid(13), about_me: "x" }).success, false);
  assert.equal(profileExtrasSchema.safeParse({ phone_extension: "12a" }).success, false);

  // Announcements.
  const { id: postId } = await as(hr).createPost(hr, postCreateSchema.parse({ kind: "post", title: "News", body: "Text" }), "");
  assert.equal((await as(worker).posts(worker, "post")).items.length, 1);
  assert.equal((await as(worker).posts(worker, "policy")).items.length, 0);
  assert.equal((await as(stranger).posts(stranger, "post")).items.length, 0);
  await assert.rejects(() => as(worker).createPost(worker, { kind: "post", title: "x", body: "x" }, ""), ForbiddenException);
  await assert.rejects(() => as(strangerHr).archivePost(strangerHr, postId, ""), NotFoundException);
  await as(hr).archivePost(hr, postId, "");
  assert.equal((await as(worker).posts(worker, "post")).items.length, 0);

  // Time and timesheets.
  const { id: project } = await as(hr).createProject(hr, { name: "Alpha", is_billable: true }, "");
  await assert.rejects(() => as(hr).createProject(hr, { name: " alpha", is_billable: false }, ""), code("23505"));
  await assert.rejects(() => as(worker).createProject(worker, { name: "Beta", is_billable: false }, ""), ForbiddenException);
  const { today } = await as(worker).myTime(worker);
  const monday = new Date(Date.parse(today) - ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
  const entry = { project_id: project, work_date: today, minutes: 600, task: "Build", is_billable: true };
  await assert.rejects(() => as(worker).submitTimesheet(worker, monday, ""), ConflictException);
  const { id: first } = await as(worker).addTimeEntry(worker, entry);
  await assert.rejects(() => as(worker).addTimeEntry(worker, { ...entry, minutes: 900 }), ConflictException);
  await assert.rejects(() => as(worker).addTimeEntry(worker, { ...entry, work_date: new Date(Date.parse(today) + 3 * 864e5).toISOString().slice(0, 10) }), ConflictException);
  await assert.rejects(() => as(stranger).addTimeEntry(stranger, entry), NotFoundException);
  await assert.rejects(() => as(peer).removeTimeEntry(peer, first), NotFoundException);
  assert.equal(timesheetSubmitSchema.safeParse({ week_start: "2026-12-22" }).success, false);
  const { id: sheet } = await as(worker).submitTimesheet(worker, monday, "");
  await assert.rejects(() => as(worker).addTimeEntry(worker, { ...entry, minutes: 5 }), ConflictException);
  await assert.rejects(() => as(worker).removeTimeEntry(worker, first), ConflictException);
  const count = async (who: CoreUser, status = "submitted") => (await as(who).timesheets(who, status)).items.length;
  assert.deepEqual([await count(manager), await count(hr), await count(peer), await count(worker), await count(strangerHr)], [1, 1, 0, 0, 0]);
  for (const who of [peer, strangerHr]) await assert.rejects(() => as(who).decideTimesheet(who, sheet, { status: "approved" }, ""), NotFoundException);
  const promoted = { ...worker, role: "hr_admin" };
  await assert.rejects(() => as(promoted).decideTimesheet(promoted, sheet, { status: "approved" }, ""), ForbiddenException);
  await as(manager).decideTimesheet(manager, sheet, { status: "rejected", comment: "Split the task" }, "");
  assert.equal((await as(worker).myTime(worker)).timesheets[0].comment, "Split the task");
  await as(worker).removeTimeEntry(worker, first);
  await as(worker).addTimeEntry(worker, { ...entry, minutes: 480 });
  await as(worker).submitTimesheet(worker, monday, "");
  await as(manager).decideTimesheet(manager, sheet, { status: "approved" }, "");
  await assert.rejects(() => as(hr).decideTimesheet(hr, sheet, { status: "rejected" }, ""), ConflictException);
  assert.equal((await as(worker).myTime(worker)).timesheets[0].total_minutes, 480);

  // Jobs.
  const { id: opening } = await as(hr).createOpening(hr, { title: "Engineer", employment_type: "full_time" }, "");
  await assert.rejects(() => as(worker).createOpening(worker, { title: "x", employment_type: "intern" }, ""), ForbiddenException);
  await as(worker).saveOpening(worker, opening, true);
  await as(worker).saveOpening(worker, opening, true);
  await as(worker).refer(worker, opening, { full_name: "Avery", email: "avery@example.test" }, "");
  await assert.rejects(() => as(peer).refer(peer, opening, { full_name: "Avery", email: "AVERY@example.test" }, ""), code("23505"));
  const jobs = await as(worker).jobs(worker), others = await as(peer).jobs(peer);
  assert.deepEqual([jobs.openings[0].saved, jobs.referrals.length, jobs.can_manage, others.openings[0].saved, others.referrals.length], [true, 1, false, false, 0]);
  await assert.rejects(() => as(stranger).saveOpening(stranger, opening, true), NotFoundException);
  await as(hr).closeOpening(hr, opening, "");
  assert.deepEqual([(await as(peer).jobs(peer)).openings.length, (await as(worker).jobs(worker)).openings[0].status], [0, "closed"]);
  await assert.rejects(() => as(peer).refer(peer, opening, { full_name: "B", email: "b@example.test" }, ""), NotFoundException);
  await as(worker).saveOpening(worker, opening, false);

  assert.ok(audit.includes("hrms.timesheet.approved") && audit.includes("hrms.recruitment.candidate.referred"));
  const security = await pool.query(
    `SELECT relname,relrowsecurity AND relforcerowsecurity AS isolated,
       has_table_privilege('zefohr_trial_app',oid,'DELETE') AS can_delete FROM pg_class WHERE relname=ANY($1)`,
    [[...tables.split(","), "core_time_entries", "recruitment_saved_openings"]],
  );
  assert.equal(security.rowCount, 7);
  for (const row of security.rows) {
    assert.equal(row.isolated, true);
    assert.equal(row.can_delete, ["core_time_entries", "recruitment_saved_openings"].includes(row.relname));
  }
  console.log("Passed employee workspace persistence, isolation, approval, and least-privilege checks.");
} finally {
  await (local ? local.stop() : pool.end());
}
