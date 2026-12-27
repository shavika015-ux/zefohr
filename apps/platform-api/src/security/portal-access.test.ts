import test from "node:test";
import assert from "node:assert/strict";
import type { ExecutionContext } from "@nestjs/common";
import { AuthGuard } from "../auth/auth.guard.js";
import { createAccessToken } from "../auth/session-token.js";
import { profileChangeSchema } from "../hrms/profile-changes.service.js";
import { allowedWhenClosed, applyPortalRules, followsPortalSwitches, forgetPortalRules } from "./portal-access.js";

const employee = ["hrms.attendance.view", "hrms.attendance.punch", "hrms.attendance.correct", "hrms.leave.view", "hrms.leave.request", "hrms.payroll.self_view"];
const person = (role: string, permissionCodes: string[], activeRoleCode = role) => ({ role, permissionCodes, activeRoleCode });

test("the switches limit employees and managers, never HR", () => {
  const on = { portal_enabled: true, leave_attendance: true };
  assert.deepEqual(applyPortalRules(on, person("employee", employee)), { permissionCodes: employee, portal: { closed: false, leave_attendance: true } });
  const quiet = applyPortalRules({ portal_enabled: true, leave_attendance: false }, person("employee", employee));
  assert.deepEqual(quiet, { permissionCodes: ["hrms.attendance.view", "hrms.leave.view", "hrms.payroll.self_view"], portal: { closed: false, leave_attendance: false } });
  const off = { portal_enabled: false, leave_attendance: true };
  assert.deepEqual(applyPortalRules(off, person("employee", employee)), { permissionCodes: [], portal: { closed: true, leave_attendance: false } });
  const manager = applyPortalRules(off, person("manager", ["hrms.leave.approve", "hrms.leave.request", "hrms.payroll.self_view"]));
  assert.deepEqual(manager, { permissionCodes: ["hrms.leave.approve"], portal: { closed: false, leave_attendance: false } });
  const helper = applyPortalRules(off, person("employee", ["hrms.employees.view", "hrms.leave.request"], "custom_desk"));
  assert.deepEqual([helper.portal.closed, helper.permissionCodes], [false, ["hrms.employees.view"]]);
  assert.deepEqual(["owner", "admin", "hr_admin", "payroll_admin", "platform_admin", "employee", "manager"].filter(followsPortalSwitches), ["employee", "manager"]);
});

test("only sign-in routes stay open on a closed portal", () => {
  assert.equal(allowedWhenClosed("/api/v1/auth/me"), true);
  assert.equal(allowedWhenClosed("/api/v1/hrms/leave/my"), false);
  assert.equal(allowedWhenClosed("/api/v1/hrms/leave/my?next=/auth/me"), false);
  assert.equal(allowedWhenClosed("/api/v1/hrms/auth/me"), false);
});

test("the guard refuses a closed portal and leaves HR alone", async () => {
  const previous = process.env.JWT_SIGNING_SECRET;
  process.env.JWT_SIGNING_SECRET = "test-only-secret-with-at-least-32-bytes";
  const userId = "dc4d3415-a1b5-46f1-902d-1c4f23e518bb", tenantId = "f64e1c2e-2db2-4bc5-9cf9-df96a458da31";
  let lookups = 0;
  const pools = { poolForTenant: async () => { lookups++; return { pool: { connect: async () => ({ release() {}, query: async (sql: string) =>
    ({ rows: sql.includes("to_regclass") ? [{ ready: true }] : sql.includes("step_key='portal'") ? [{ data: { portal_enabled: false } }] : [] }) }) } }; } };
  const run = async (role: string, url: string) => {
    const request: { url: string; headers: Record<string, string>; user?: { permissionCodes: string[]; portal?: unknown } } = {
      url, headers: { authorization: `Bearer ${createAccessToken({ userId, tenantId, role, credentialVersion: "0" })}` } };
    const database = { query: async () => ({ rows: [{ id: userId, tenant_id: tenantId, role, email: "a@example.test", full_name: "A", user_status: "active",
      tenant_status: "active", credential_version: "0", active_role_code: role, active_role: role, permission_codes: employee, access_profile_assigned: false }] }) };
    await new AuthGuard(database as never, pools as never).canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext);
    return request.user!;
  };
  try {
    forgetPortalRules(tenantId);
    await assert.rejects(() => run("employee", "/api/v1/hrms/workspace/posts"), /turned off the employee portal/);
    assert.deepEqual((await run("employee", "/api/v1/auth/me")).permissionCodes, []);
    assert.equal(lookups, 1);
    const hr = await run("hr_admin", "/api/v1/hrms/workspace/posts");
    assert.deepEqual([hr.permissionCodes, hr.portal], [employee, undefined]);
  } finally {
    forgetPortalRules(tenantId);
    if (previous === undefined) delete process.env.JWT_SIGNING_SECRET; else process.env.JWT_SIGNING_SECRET = previous;
  }
});

test("profile changes check PAN, IFSC and account numbers", () => {
  const bank = { account_holder: "A", bank_name: "HDFC", ifsc: "hdfc0001234", account_number: "123456789" };
  const good = (value: unknown) => profileChangeSchema.safeParse(value).success;
  assert.equal(good({ kind: "bank", values: bank }), true);
  assert.equal(good({ kind: "bank", values: { ...bank, ifsc: "HDFC1001234" } }), false);
  assert.equal(good({ kind: "bank", values: { ...bank, account_number: "12-34" } }), false);
  assert.equal(good({ kind: "pan", values: { pan: "abcde1234f" } }), true);
  assert.equal(good({ kind: "pan", values: { pan: "ABCDE1234F", employee_id: "x" } }), false);
});
