import test from "node:test";
import assert from "node:assert/strict";
import { HRMS_PERMISSIONS, HRMS_ROLE_TEMPLATES, roleCodeForUserRole } from "./hrms-role-catalog.js";

test("Payroll Admin prepares runs while Super Admin retains review and lock rights", () => {
  const payrollAdmin = HRMS_ROLE_TEMPLATES.find((role) => role.code === "payroll_admin")!;
  const superAdmin = HRMS_ROLE_TEMPLATES.find((role) => role.code === "super_admin")!;
  assert.ok(payrollAdmin.permissions.includes("hrms.payroll.submit"));
  assert.ok(!payrollAdmin.permissions.includes("hrms.payroll.approve"));
  assert.ok(!payrollAdmin.permissions.includes("hrms.payroll.lock"));
  assert.ok(superAdmin.permissions.includes("hrms.payroll.approve"));
  assert.ok(superAdmin.permissions.includes("hrms.payroll.lock"));
});

test("only the organization owner can receive Super Admin through role assignment", () => {
  assert.equal(HRMS_ROLE_TEMPLATES.find((role) => role.code === "super_admin")?.assignable, false);
  assert.equal(roleCodeForUserRole("owner"), "super_admin");
  assert.equal(roleCodeForUserRole("platform_admin"), null);
});

test("HR Admin and employee presets preserve payroll and self-service boundaries", () => {
  const hrAdmin = HRMS_ROLE_TEMPLATES.find((role) => role.code === "hr_admin")!;
  const employee = HRMS_ROLE_TEMPLATES.find((role) => role.code === "employee")!;
  const manager = HRMS_ROLE_TEMPLATES.find((role) => role.code === "manager")!;
  assert.ok(hrAdmin.permissions.includes("hrms.employees.create"));
  assert.ok(!hrAdmin.permissions.includes("hrms.payroll.salary_details"));
  assert.ok(employee.permissions.includes("hrms.employee_details.view"));
  assert.ok(employee.permissions.includes("hrms.attendance.punch"));
  assert.ok(employee.permissions.includes("hrms.leave.request"));
  assert.ok(employee.permissions.includes("hrms.payroll.self_view"));
  assert.ok(!employee.permissions.includes("hrms.employee_details.edit"));
  assert.ok(!employee.permissions.includes("hrms.documents.upload"));
  assert.ok(!employee.permissions.includes("hrms.employees.view"));
  assert.ok(manager.permissions.includes("hrms.attendance.approve"));
  assert.ok(manager.permissions.includes("hrms.leave.approve"));
  assert.ok(!manager.permissions.includes("hrms.employee_details.view"));
});

test("permission catalog codes are unique and every role grants only known permissions", () => {
  const codes = new Set(HRMS_PERMISSIONS.map((permission) => permission.code));
  assert.equal(codes.size, HRMS_PERMISSIONS.length);
  for (const role of HRMS_ROLE_TEMPLATES) {
    for (const permission of role.permissions) assert.ok(codes.has(permission), `${role.code} references ${permission}`);
  }
});
