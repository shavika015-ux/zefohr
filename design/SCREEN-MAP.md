# Screen Map — ZefoHR Restyle

Maps every existing app route to its corresponding PDF design page(s).

**PDF**: `design/ZefoHR – New Organisation Setup & Employee Details.pdf` (148 pages)

**Status legend**:
- `restyle-only` — Screen exists, layout is similar, needs visual/token updates
- `layout-change` — Screen exists but PDF shows a significantly different layout
- `no-pdf-page` — No matching PDF page; apply the same shell/tokens from the design spec
- `matches` — Already matches or will match after shell-level changes only

---

## 1. Auth & Onboarding

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/login` | LoginPage | 2 | layout-change |
| `/set-password` | SetPasswordPage | — | no-pdf-page |
| `/getting-started` | GettingStartedPage | 3 | restyle-only |

## 2. Dashboards

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/` (owner) | Overview | 4 | layout-change |
| `/` (manager) | ManagerDashboard | 104 | layout-change |
| `/` (hr_admin) → `/organization` | HrAdminDashboard | 5 | layout-change |
| `/` (employee) → `/my-space` | EmployeeHomePage | — | no-pdf-page |

## 3. Company Setup

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/company-setup` | CompanySetupFlowPage | 6–19 | layout-change |
| `/company-setup-import` | CompanySetupImportPage | 38 | restyle-only |
| `/go-live-check` | GoLiveCheckPage | 58 | restyle-only |

## 4. Account & Settings

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/settings/account/*` | ManageAccountPage | 24–36 | layout-change |
| `/settings/more` | SettingsMorePage | 118 | restyle-only |
| `/profile` | ProfilePage | 45 | layout-change |

## 5. Employees

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/employees` | EmployeesPage | 37 | restyle-only |
| `/employees/new` | AddEmployeePage | 39–42 | layout-change |
| `/employee-details` | EmployeesPage (detailsMode) | 45 | restyle-only |

## 6. HR Processes

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/onboarding` | OnboardingPage | 46 | restyle-only |
| `/offboarding` | OffboardingPage | 47 | restyle-only |
| `/my-onboarding` | MyOnboardingPage | 46 | restyle-only |
| `/my-letters` | MyLettersPage | 48 | restyle-only |
| `/recruitment` | RecruitmentPage | 43–44 | layout-change |

## 7. Organization Structure

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/departments` | DepartmentsPage | 30–31 | restyle-only |
| `/designations` | DesignationsPage | 32 | restyle-only |
| `/locations` | LocationsPage | 29 | restyle-only |
| `/imports/departments` | CoreImportPage | 38 | restyle-only |
| `/imports/designations` | CoreImportPage | 38 | restyle-only |
| `/imports/locations` | CoreImportPage | 38 | restyle-only |
| `/reporting-structure` | ReportingStructurePage | 106–114 | layout-change |
| `/organization` | HrAdminDashboard | 5, 106–114 | layout-change |

## 8. Team & Manager

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/team` | TeamUsersPage | 100–101 | layout-change |
| `/team/access` | TeamUsersPage | 101 | restyle-only |
| `/manager-approvals` | ManagerApprovalsPage | 103 | restyle-only |
| `/notifications` | NotificationsPage | — | no-pdf-page |

## 9. Attendance

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/attendance` | AttendancePage | 64 | layout-change |
| `/my-attendance` | MyAttendancePage | 60 | layout-change |
| `/team-attendance` | TeamAttendancePage | 62 | layout-change |
| `/attendance-corrections` | AttendanceCorrectionsPage | 61 | restyle-only |
| `/attendance-requests` | AttendanceRequestsPage | 66 | restyle-only |
| `/attendance-processing` | AttendanceProcessingPage | 69 | layout-change |
| `/work-schedule` | WorkSchedulePage | 50, 52–53 | layout-change |
| `/attendance-policies` | AttendancePoliciesPage | 51 | restyle-only |

## 10. Leave

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/leave` | LeavePage | 63 | layout-change |
| `/my-leave` | MyLeavePage | 65 | layout-change |
| `/team-leave` | LeaveCalendarPage | 63 | restyle-only |
| `/leave-policies` | LeavePoliciesPage | 49 | restyle-only |

## 11. Payroll

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/payroll` | PayrollPage | 70–72, 75 | layout-change |
| `/my-payslips` | MyPayslipsPage | 73 | restyle-only |
| `/my-tax-declarations` | TaxDeclarationsPage | 80–99 | restyle-only |
| `/payroll/tax-declarations-review` | TaxDeclarationReviewPage | 80–99 | restyle-only |
| `/payroll-settings` | PayrollSetupPage | 55–57 | layout-change |
| `/payroll/salary-components` | SalaryComponentsPage | 20 | restyle-only |
| `/payroll/salary-components/new` | SalaryComponentMasterPage | 20 | restyle-only |
| `/payroll/salary-components/:id` | SalaryComponentMasterPage (edit) | 20 | restyle-only |
| `/payroll/salary-structures` | SalaryStructuresPage | 22, 55 | restyle-only |
| `/payroll/salary-structures/:id` | SalaryStructuresPage (edit) | 22, 55 | restyle-only |
| `/salary-details` | SalaryDetailsPage | 59 | restyle-only |

## 12. Other

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/upload` | UploadPage | — | no-pdf-page |
| `/reports` | ReportsPage | 117 | layout-change |
| `/payments` | PaymentsPage | 79 | restyle-only |
| `/subscription` | SubscriptionPage | 128 | restyle-only |
| `/masters/*` | Various master pages | 21, 23 | restyle-only |

## 13. Owner Admin

| Existing Route | Screen Name | PDF Page(s) | Status |
|---|---|---|---|
| `/owner-admin` | OwnerAdminDashboard | 121 | layout-change |
| `/owner-admin/tenants` | TenantsPage | 127 | restyle-only |
| `/owner-admin/plans` | PlansPage | 128 | restyle-only |
| `/owner-admin/support-access` | SupportAccessPage | 129 | restyle-only |
| `/owner-admin/pay-cycle-masters` | PayCycleMastersPage | 122, 135–138 | layout-change |
| `/owner-admin/salary-masters` | SalaryMastersPage | 123, 139–141 | layout-change |
| `/owner-admin/statutory-rules` | StatutoryRulesPage | 124 | restyle-only |
| `/owner-admin/geography` | GeographyPage | 125, 142–145 | layout-change |
| `/owner-admin/calendars` | CalendarsPage | 126, 146–147 | layout-change |
| `/owner-admin/theme` | ThemePage | 148 | restyle-only |
| `/owner-admin/audit-log` | AuditLogPage | 130 | restyle-only |
| `/owner-admin/releases` | ReleasesPage | 131 | restyle-only |

---

## PDF Pages with No Matching App Screen

These pages in the PDF describe screens that do **not** currently exist in the app. They may need new routes if the restyle task requires them, but per the rules: **ask first** before adding new routes.

| PDF Page(s) | Screen Description | Notes |
|---|---|---|
| 21 | Add Minimum Wage Rate | May be a sub-view of `/masters/*` |
| 23 | PT and LWF Rules | May be a sub-view of `/masters/*` |
| 44 | Candidates + Attendance Summary | Composite view; parts may exist in other screens |
| 50 | Shifts | May be part of `/work-schedule` |
| 52 | Holidays & Weekly Offs | May be part of `/work-schedule` |
| 53 | Shift Roster | May be part of `/work-schedule` |
| 54 | Devices | No matching route — attendance device management |
| 56 | Opening Balances | May be part of `/payroll-settings` |
| 57 | Compensation Readiness | May be part of `/payroll-settings` |
| 67 | Overtime Approval | No matching route |
| 68 | Attendance Reports | May be part of `/reports` |
| 74 | Statutory & Filings | No matching route |
| 76 | Off-cycle Runs | No matching route |
| 77 | Expense Claims | No matching route |
| 78 | Loans & Advances | No matching route |
| 80–99 | Payroll sub-screens (Settlement, Tax, Reports, etc.) | Some may be tabs/modals within existing screens |
| 100 | Team Space – Department | May be a tab within `/team` |
| 102 | Team Space – HR Process | May be a tab within `/team` |
| 105 | Workflows | No matching route |
| 106–114 | Organization tabs | May be tabs within `/organization` or `/settings/account` |
| 115–116 | Performance | No matching route |
| 119–120 | Required Fields checklists | Reference only — not a user-facing screen |
| 132 | Revenue & Billing Dashboard | Owner admin sub-screen |
| 133 | Trials & Tenants Dashboard | Owner admin sub-screen |
| 134 | System Health Dashboard | Owner admin sub-screen |

## App Screens with No Matching PDF Page

These screens have no direct PDF design. Apply the shared shell, tokens, and component styles from `DESIGN-SPEC.md`.

| Route | Screen Name | Approach |
|---|---|---|
| `/set-password` | SetPasswordPage | Style like login (page 2) with same layout patterns |
| `/my-space` | EmployeeHomePage | Style like HR Dashboard (page 5) adapted for employee role |
| `/notifications` | NotificationsPage | Use standard list/card patterns from spec |
| `/upload` | UploadPage | Use standard form/upload patterns from spec |

---

## Restyle Priority Order

Recommended order for Phase 4 (screen-by-screen restyle):

1. **Login** (page 2) — first thing users see
2. **App Shell** (sidebar + topbar) — affects every screen
3. **Dashboards** (pages 4, 5, 104) — high-visibility landing pages
4. **Getting Started + Company Setup** (pages 3, 6–19) — onboarding flow
5. **Employee List + Details** (pages 37, 39–42, 45) — core HRMS screens
6. **Attendance module** (pages 51, 60–62, 64, 69) — daily-use screens
7. **Leave module** (pages 49, 63, 65) — daily-use screens
8. **Payroll module** (pages 20, 22, 55, 59, 70–75) — complex screens
9. **Account & Settings** (pages 24–36, 118) — admin screens
10. **Organization & Team** (pages 100–103, 106–114) — structure screens
11. **Owner Admin** (pages 121–148) — platform admin screens
12. **Remaining screens** — reports, recruitment, masters, etc.
