export type HrmsRoleCode = "super_admin" | "hr_admin" | "payroll_admin" | "manager" | "employee";

export type HrmsPermission = {
  code: string;
  moduleCode: "hrms_core" | "attendance" | "leave" | "payroll" | "recruitment";
  label: string;
  group: string;
};

export type HrmsRoleTemplate = {
  code: HrmsRoleCode;
  name: string;
  description: string;
  userRole: "owner" | "hr_admin" | "payroll_admin" | "manager" | "employee";
  assignable: boolean;
  permissions: readonly string[];
};

export const HRMS_PERMISSIONS: readonly HrmsPermission[] = [
  { code: "hrms.employees.view", moduleCode: "hrms_core", label: "View employee records", group: "Employees" },
  { code: "hrms.employees.create", moduleCode: "hrms_core", label: "Create employees", group: "Employees" },
  { code: "hrms.employees.edit", moduleCode: "hrms_core", label: "Edit employee records", group: "Employees" },
  { code: "hrms.employees.deactivate", moduleCode: "hrms_core", label: "Deactivate employees", group: "Employees" },
  { code: "hrms.employee_details.view", moduleCode: "hrms_core", label: "View employee details", group: "Employee details" },
  { code: "hrms.employee_details.edit", moduleCode: "hrms_core", label: "Edit employee details", group: "Employee details" },
  { code: "hrms.documents.view", moduleCode: "hrms_core", label: "View employee documents", group: "Documents" },
  { code: "hrms.documents.upload", moduleCode: "hrms_core", label: "Upload employee documents", group: "Documents" },
  { code: "hrms.documents.delete", moduleCode: "hrms_core", label: "Delete employee documents", group: "Documents" },
  { code: "hrms.onboarding.view", moduleCode: "hrms_core", label: "View onboarding", group: "Onboarding" },
  { code: "hrms.onboarding.manage", moduleCode: "hrms_core", label: "Manage onboarding", group: "Onboarding" },
  { code: "hrms.offboarding.view", moduleCode: "hrms_core", label: "View offboarding", group: "Offboarding" },
  { code: "hrms.offboarding.manage", moduleCode: "hrms_core", label: "Manage offboarding", group: "Offboarding" },
  { code: "hrms.masters.view", moduleCode: "hrms_core", label: "View HR masters", group: "HR masters" },
  { code: "hrms.masters.create", moduleCode: "hrms_core", label: "Create HR masters", group: "HR masters" },
  { code: "hrms.masters.edit", moduleCode: "hrms_core", label: "Edit HR masters", group: "HR masters" },
  { code: "hrms.masters.deactivate", moduleCode: "hrms_core", label: "Deactivate HR masters", group: "HR masters" },
  { code: "hrms.masters.import", moduleCode: "hrms_core", label: "Import HR masters", group: "HR masters" },
  { code: "hrms.masters.export", moduleCode: "hrms_core", label: "Export HR masters", group: "HR masters" },
  { code: "hrms.attendance.view", moduleCode: "attendance", label: "View attendance", group: "Attendance" },
  { code: "hrms.attendance.punch", moduleCode: "attendance", label: "Punch in or out for own attendance", group: "Attendance" },
  { code: "hrms.attendance.record", moduleCode: "attendance", label: "Record attendance", group: "Attendance" },
  { code: "hrms.attendance.edit", moduleCode: "attendance", label: "Edit attendance", group: "Attendance" },
  { code: "hrms.attendance.correct", moduleCode: "attendance", label: "Request an attendance correction", group: "Attendance" },
  { code: "hrms.attendance.approve", moduleCode: "attendance", label: "Review attendance corrections", group: "Attendance" },
  { code: "hrms.attendance.manage", moduleCode: "attendance", label: "Manage schedules and holidays", group: "Attendance" },
  { code: "hrms.leave.view", moduleCode: "leave", label: "View leave requests", group: "Leave" },
  { code: "hrms.leave.request", moduleCode: "leave", label: "Create or cancel own leave requests", group: "Leave" },
  { code: "hrms.leave.approve", moduleCode: "leave", label: "Approve team leave requests", group: "Leave" },
  { code: "hrms.leave.manage", moduleCode: "leave", label: "Manage leave types and balances", group: "Leave" },
  { code: "hrms.payroll.view", moduleCode: "payroll", label: "View payroll runs", group: "Payroll" },
  { code: "hrms.payroll.create", moduleCode: "payroll", label: "Create payroll runs", group: "Payroll" },
  { code: "hrms.payroll.edit", moduleCode: "payroll", label: "Edit payroll entries", group: "Payroll" },
  { code: "hrms.payroll.submit", moduleCode: "payroll", label: "Submit payroll for review", group: "Payroll" },
  { code: "hrms.payroll.approve", moduleCode: "payroll", label: "Review payroll runs", group: "Payroll" },
  { code: "hrms.payroll.lock", moduleCode: "payroll", label: "Lock approved payroll runs", group: "Payroll" },
  { code: "hrms.payroll.salary_details", moduleCode: "payroll", label: "View sensitive salary details", group: "Payroll" },
  { code: "hrms.payroll.self_view", moduleCode: "payroll", label: "View own payroll statements", group: "Payroll" },
  { code: "hrms.payroll.setup", moduleCode: "payroll", label: "Manage payroll setup and salary structures", group: "Payroll setup" },
  { code: "hrms.recruitment.view", moduleCode: "recruitment", label: "View recruitment candidates", group: "Recruitment" },
  { code: "hrms.recruitment.create", moduleCode: "recruitment", label: "Create recruitment candidates", group: "Recruitment" },
  { code: "hrms.recruitment.edit", moduleCode: "recruitment", label: "Edit recruitment candidates", group: "Recruitment" },
  { code: "hrms.users.manage", moduleCode: "hrms_core", label: "Invite and manage users", group: "Administration" },
  { code: "hrms.roles.manage", moduleCode: "hrms_core", label: "Change role permissions", group: "Administration" },
];

const allPermissions = HRMS_PERMISSIONS.map(({ code }) => code);
const hrPermissions = allPermissions.filter((code) =>
  !code.startsWith("hrms.payroll.") &&
  code !== "hrms.users.manage" &&
  code !== "hrms.roles.manage",
);

export const HRMS_ROLE_TEMPLATES: readonly HrmsRoleTemplate[] = [
  {
    code: "super_admin",
    name: "Super Admin",
    description: "Full organization access. This role belongs to the organization owner and cannot be invited or edited.",
    userRole: "owner",
    assignable: false,
    permissions: allPermissions,
  },
  {
    code: "hr_admin",
    name: "HR Admin",
    description: "Manages employee records, HR masters, onboarding, offboarding, attendance, leave and recruitment. Payroll access is separate.",
    userRole: "hr_admin",
    assignable: true,
    permissions: hrPermissions,
  },
  {
    code: "payroll_admin",
    name: "Payroll Admin",
    description: "Prepares payroll and manages salary setup. Review and lock remain separate, and a user cannot approve their own run.",
    userRole: "payroll_admin",
    assignable: true,
    permissions: ["hrms.employees.view", "hrms.payroll.view", "hrms.payroll.create", "hrms.payroll.edit", "hrms.payroll.submit", "hrms.payroll.salary_details", "hrms.payroll.setup"],
  },
  {
    code: "manager",
    name: "Manager",
    description: "Works with assigned team members and reviews their attendance corrections and leave requests.",
    userRole: "manager",
    assignable: true,
    permissions: ["hrms.attendance.view", "hrms.attendance.correct", "hrms.attendance.approve", "hrms.leave.view", "hrms.leave.approve"],
  },
  {
    code: "employee",
    name: "Employee",
    description: "Accesses own profile, attendance, leave, onboarding and payroll self-service.",
    userRole: "employee",
    assignable: true,
    permissions: ["hrms.employee_details.view", "hrms.attendance.view", "hrms.attendance.punch", "hrms.attendance.correct", "hrms.leave.view", "hrms.leave.request", "hrms.onboarding.view", "hrms.payroll.self_view"],
  },
];

/** Payroll work that covers the whole company, unlike a person's own payslips. */
export const isCompanyPayrollPermission = (code: string) =>
  code.startsWith("hrms.payroll.") && code !== "hrms.payroll.self_view";

/** These act on every employee's attendance or leave, so they cannot be combined with a narrower record scope. */
export const EVERYONE_RECORD_PERMISSIONS: readonly string[] =
  ["hrms.attendance.record", "hrms.attendance.edit", "hrms.attendance.manage", "hrms.leave.manage"];

/**
 * Custom roles may hold any assignable permission. The employee and payroll types only
 * understand their own permissions, so a wider role uses the type that honours the rest.
 */
export function customRoleType(baseRole: string, permissionCodes: readonly string[]) {
  const template = HRMS_ROLE_TEMPLATES.find((role) => role.userRole === baseRole);
  if (!template || permissionCodes.every((code) => template.permissions.includes(code))) return baseRole;
  if (baseRole === "employee") return "manager";
  if (baseRole === "payroll_admin") return "hr_admin";
  return baseRole;
}

export function roleCodeForUserRole(role: string): HrmsRoleCode | null {
  if (role === "owner" || role === "admin") return "super_admin";
  if (role === "hr_admin" || role === "manager" || role === "employee" || role === "payroll_admin") return role;
  return null;
}

export function userRoleForRoleCode(code: string): string | null {
  if (code === "super_admin") return "owner";
  return HRMS_ROLE_TEMPLATES.some((role) => role.code === code && role.assignable) ? code : null;
}
