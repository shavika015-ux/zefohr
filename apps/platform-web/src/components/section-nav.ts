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
  { title: "Employees", tabs: [["/employees", "All employees"], ["/employees/new", "Add employee"]] },
  { title: "Onboarding", tabs: [["/onboarding", "Onboarding"], ["/my-onboarding", "My onboarding"], ["/offboarding", "Offboarding"]] },
  { title: "Organisation setup", tabs: [
    ["/departments", "Departments"], ["/designations", "Designations"], ["/locations", "Locations"],
    ["/reporting-structure", "Reporting structure"], ["/team", "Users and roles"],
  ] },
  { title: "Subscription", tabs: [["/subscription", "Plan"], ["/payments", "Payment history"]] },
];

export const pageTitles: Record<string, string> = {
  "/getting-started": "Getting started",
  "/company-setup": "Company setup",
  "/go-live-check": "Go-live check",
  "/masters/approval-workflows": "Workflows",
  "/recruitment": "Recruitment",
  "/reports": "Reports",
  "/notifications": "Notifications",
  "/my-letters": "My letters",
  "/upload": "Upload employees",
  "/manager-approvals": "Approvals",
  "/settings/more": "Settings",
  "/organisations/features": "Organisation features",
};

export const sectionFor = (path: string) => sections.find((section) => section.tabs.some(([tab]) =>
  tab === path || (tab === "/employees" && path.startsWith("/employees/") && path !== "/employees/new")
));
