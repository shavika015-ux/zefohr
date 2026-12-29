// Section titles and tabs, following the HRMS design reference.
export type Section = { title: string; tabs: Array<[path: string, label: string]> };

export const sections: Section[] = [
  { title: "Attendance", tabs: [
    ["/attendance", "Overview"], ["/my-attendance", "My attendance"], ["/team-attendance", "Team"],
    ["/attendance-requests", "Regularization"], ["/attendance-corrections", "Corrections"],
    ["/attendance-processing", "Muster & lock"], ["/work-schedule", "Setup"], ["/attendance-policies", "Policies"],
  ] },
  { title: "Leave Tracker", tabs: [
    ["/leave", "Overview"], ["/my-leave", "My leave"], ["/team-leave", "Calendar"], ["/leave-policies", "Leave policy"],
  ] },
  { title: "Payroll", tabs: [
    ["/payroll", "Run payroll"], ["/salary-details", "Compensation"], ["/payroll/salary-components", "Salary components"], ["/payroll/salary-structures", "Salary templates"],
    ["/my-payslips", "Payslips"], ["/my-tax-declarations", "Tax declarations"],
    ["/payroll/tax-declarations-review", "Declaration review"], ["/payroll-settings", "Settings"],
  ] },
  { title: "Employees", tabs: [["/employees", "Employee Detail"], ["/employees/new", "Add Employee"]] },
  { title: "Onboarding", tabs: [["/onboarding", "Onboarding"], ["/my-onboarding", "My onboarding"], ["/offboarding", "Offboarding"]] },
  { title: "Organisation setup", tabs: [
    ["/departments", "Departments"], ["/designations", "Designations"], ["/locations", "Locations"],
    ["/reporting-structure", "Reporting structure"], ["/team", "Users and roles"],
  ] },
  { title: "Subscription", tabs: [["/subscription", "Plan"], ["/payments", "Payment history"]] },
];

/** The Super Admin tab row, shown on the dashboard and on each of these screens. */
export const adminTabs: Array<[path: string, label: string, href?: string]> = [
  ["/", "Admin dashboard"], ["/team", "Users and roles"], ["/company-setup", "Company setup"],
  ["/locations", "Locations", "/locations?setupReturn=locations&create=1"],
  ["/masters/approval-workflows", "Workflows"], ["/settings/more", "Settings"],
];

export const pageTitles: Record<string, string> = {
  "/getting-started": "Getting started",
  "/go-live-check": "Go-live check",
  "/recruitment": "Recruitment",
  "/reports": "Reports",
  "/notifications": "Notifications",
  "/my-letters": "My letters",
  "/upload": "Upload employees",
  "/manager-approvals": "Approvals",
  "/organisations/features": "Organisation features",
};

export const sectionFor = (path: string) => sections.find((section) => section.tabs.some(([tab]) =>
  tab === path || (tab === "/employees" && (path === "/employee-details" || (path.startsWith("/employees/") && path !== "/employees/new")))
));
