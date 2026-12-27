import "reflect-metadata";
import assert from "node:assert/strict";
import { ForbiddenException } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import type { CoreUser } from "../../hrms/core/core.service.js";
import { AttendanceProcessingService } from "../../hrms/attendance/attendance-processing.service.js";
import { AttendanceReviewService } from "../../hrms/attendance/attendance-review.service.js";
import { AttendanceService } from "../../hrms/attendance/attendance.service.js";
import { LeaveRequestService } from "../../hrms/leave/leave-request.service.js";
import { LeaveWorkflowService } from "../../hrms/leave/leave-workflow.service.js";
import { TenantDbService } from "../tenant-db.service.js";
import { localPostgres } from "./local-postgres.js";

// WORKSPACE_TEST_DATABASE_URL may name a disposable local database that already has every migration.
const given = process.env.WORKSPACE_TEST_DATABASE_URL;
if (given && new URL(given).hostname !== "127.0.0.1") throw new Error("Use a disposable database on 127.0.0.1.");
const local = given ? null : await localPostgres();
const admin = local?.pool ?? new Pool({ connectionString: given });
await admin.query("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO zefohr_trial_app");
const base = local ? local.pool.options : { connectionString: given };
const app = new Pool({ ...base, max: 2, options: "-c role=zefohr_trial_app" });

const hex = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
const uuid = (last: number) => `${hex}-0000-4000-8000-${String(last).padStart(12, "0")}`;
const tenantId = uuid(1), north = uuid(2), south = uuid(3);
const day = "2026-11-17";
const user = (extra: Partial<CoreUser>): CoreUser => ({ id: uuid(90), tenantId, role: "manager", recordScope: "team",
  email: "boss@example.test", fullName: "Boss", accessProfileAssigned: true, enabledModules: ["attendance", "leave"],
  permissionCodes: ["hrms.attendance.view", "hrms.attendance.approve", "hrms.leave.view", "hrms.leave.approve"], ...extra });
const make = (who: CoreUser) => {
  const db = new TenantDbService({ user: who } as never, { poolForTenant: async () => ({ pool: app, mode: "shared" }) } as never);
  const audit = { query: async () => ({ rows: [] }) } as never;
  return { db, review: new AttendanceReviewService(db, audit), processing: new AttendanceProcessingService(db, audit),
    attendance: new AttendanceService(db, audit), leave: new LeaveWorkflowService(db, audit), requests: new LeaveRequestService(db, audit) };
};
const names = (rows: Array<Record<string, unknown>>) => [...new Set(rows.map((row) => String(row.employee_code)))].sort();

try {
  await make(user({ role: "owner", recordScope: "all" })).db.withTenantTransaction(async (client: PoolClient) => {
    for (const [id, name] of [[north, "NORTH"], [south, "SOUTH"]])
      await client.query("INSERT INTO core_locations(tenant_id,id,name,code,country_code) VALUES($1,$2,$3,$3,'IN')", [tenantId, id, name]);
    for (const [id, code, location, manager] of [[10, "BOSS", north, null], [11, "TEAM", north, 10], [12, "DEEP", south, 11], [13, "OTHER", south, null]] as const) {
      await client.query(`INSERT INTO core_employees(tenant_id,id,employee_code,full_name,work_email,employment_type,location_id,manager_id)
        VALUES($1,$2,$3,$3,$4,'full_time',$5,$6)`, [tenantId, uuid(id), code, `${code.toLowerCase()}@example.test`, location, manager ? uuid(manager) : null]);
      await client.query("INSERT INTO attendance_records(tenant_id,employee_id,work_date,status,created_by,updated_by) VALUES($1,$2,$3,'present',$2,$2)", [tenantId, uuid(id), day]);
      await client.query("INSERT INTO leave_requests(tenant_id,id,employee_id,leave_type,starts_on,ends_on,reason,submitted_by) VALUES($1,$2,$3,'annual','2027-01-05','2027-01-06','Trip',$3)", [tenantId, uuid(id + 40), uuid(id)]);
      await client.query("INSERT INTO attendance_correction_requests(tenant_id,id,employee_id,work_date,requested_status,reason,submitted_by) VALUES($1,$2,$3,$4,'present','Forgot',$5)", [tenantId, uuid(id + 60), uuid(id), day, code === "BOSS" ? uuid(90) : uuid(id)]);
    }
  });
  const range = { from: "2027-01-01", to: "2027-01-31" };
  const seen = async (who: CoreUser) => {
    const services = make(who);
    return {
      attendance: names((await services.review.teamAttendance(who, { work_date: day } as never)).items),
      corrections: names((await services.review.corrections(who, { limit: 50 } as never)).items),
      leave: names((await services.leave.calendar(who, range as never)).items),
    };
  };

  assert.deepEqual(await seen(user({})), { attendance: ["DEEP", "TEAM"], corrections: ["DEEP", "TEAM"], leave: ["BOSS", "DEEP", "TEAM"] });
  const everyone = user({ recordScope: "all" });
  assert.deepEqual(await seen(everyone), { attendance: ["BOSS", "DEEP", "OTHER", "TEAM"], corrections: ["DEEP", "OTHER", "TEAM"], leave: ["BOSS", "DEEP", "OTHER", "TEAM"] });
  assert.deepEqual(await seen(user({ recordScope: "all", accessLocationIds: [north] })),
    { attendance: ["BOSS", "TEAM"], corrections: ["TEAM"], leave: ["BOSS", "TEAM"] }, "allowed locations still apply");

  // A manager limited to own records arrives as an employee without approval permissions.
  const own = user({ role: "employee", recordScope: "own", permissionCodes: ["hrms.attendance.view", "hrms.leave.view"] });
  await assert.rejects(() => make(own).review.teamAttendance(own, { work_date: day } as never), ForbiddenException);
  assert.deepEqual(names((await make(own).leave.calendar(own, range as never)).items), ["BOSS"]);
  assert.deepEqual(names((await make(own).review.corrections(own, { limit: 50 } as never)).items), ["BOSS"]);

  // Whole-company lists stay closed to team managers, even with an individual access profile.
  const team = user({});
  await assert.rejects(async () => make(team).requests.leaveRequests(team, { limit: 50 } as never), ForbiddenException);
  await assert.rejects(async () => make(team).attendance.attendance(team, { limit: 50 } as never), ForbiddenException);
  assert.equal((await make(everyone).requests.leaveRequests(everyone, { limit: 50 } as never)).items.length, 4);

  // Decisions.
  const decide = (who: CoreUser, id: number) => make(who).leave.reviewRequest(who, uuid(id), { status: "approved" } as never, "");
  await assert.rejects(() => decide(team, 53), ForbiddenException);
  await assert.rejects(() => decide(everyone, 50), ForbiddenException, "own leave");
  await assert.rejects(async () => make(everyone).requests.decideLeaveRequest(everyone, uuid(50), { status: "approved" } as never, ""), ForbiddenException);
  assert.equal((await decide(everyone, 53)).status, "approved");
  const hr = user({ role: "hr_admin", recordScope: "all", email: "hr@example.test" });
  assert.equal((await decide(hr, 51)).status, "approved");
  await assert.rejects(() => make(everyone).processing.closeMonth(everyone, "2026-10", ""), ForbiddenException);
  console.log("Record scope checks passed.");
} finally {
  await app.end();
  if (local) await local.stop(); else await admin.end();
}
