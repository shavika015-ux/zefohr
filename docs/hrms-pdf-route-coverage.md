# ZefoHR PDF screen-to-route coverage

This map inventories the 93-page reference at
`attached_assets/ZefoHR_–_New_Organisation_Setup_&_Employee_Details-selection_1798122719465.pdf`.
It maps repeated screenshots and changing workflow states to the current Platform
Web routes. The PDF's sample people, totals, dates, and compliance values are
reference-only; the app must continue to use tenant records and API responses.

## Coverage meanings

- **Mapped** — an existing route and saved-data workflow covers the reference
  screen's purpose. It does not claim that every PDF control exists.
- **Partial** — the route covers the main workflow, but one or more reference
  actions or views are not supported.
- **API gap** — no matching route/API exists. Do not show a successful save or
  fabricate records; keep the gap explicit until a supported implementation is
  available.
- **Out of scope** — the separate My Profile composition or marketing website.

## Page-by-page route map

| PDF pages | Reference screen or state | Current route and access | Coverage |
| --- | --- | --- | --- |
| 1 | Sign in | `/login` | Mapped. Uses the existing account sign-in flow. |
| 2 | Getting Started overview; seven-step progress and next action | `/getting-started` (requires `hrms.masters.view`; dashboard gate applies only to the workspace owner acting as Owner/Super Admin) | Mapped. Progress is derived from API-backed saved records; missing responses remain unverified. |
| 3 | Settings/service catalogue, account and license context | `/settings/more`; links are permission/module filtered | Mapped. Services without a real destination are marked unavailable. |
| 4 | Company setup landing page, 0 of 13 | `/company-setup` (`hrms.masters.view`) | Mapped. Opens the saved setup overview. |
| 5–6 | Company details, first-step form and changed/saved state | `/company-setup?step=1` | Mapped. Both pages show the same step in different form states. |
| 7 | Tax details | `/company-setup?step=2` | Mapped. |
| 8 | Locations and registrations | `/company-setup?step=3` | Mapped. |
| 9 | Pay cycle | `/company-setup?step=4` | Mapped. |
| 10 | Salary components and template setup | `/company-setup?step=5`, `/payroll-settings`, `/payroll/salary-structures` | Mapped across guided setup and the full masters. |
| 11 | Provident Fund setup | `/company-setup?step=6` | Mapped. |
| 12 | ESI setup | `/company-setup?step=7` | Mapped. |
| 13 | Professional Tax and Labour Welfare Fund | `/company-setup?step=8` | Mapped. |
| 14 | Minimum wages and bonus/gratuity progression | `/company-setup?step=9` and `?step=10` | Mapped. Reference pages advance through separate saved steps. |
| 15 | Employee portal and declarations | `/company-setup?step=11` | Partial. Setup choices persist; employee-facing portal capabilities remain limited to implemented routes. |
| 16 | Employee import, one-by-one entry, and invitation options | `/company-setup?step=12`, `/upload`, `/employees/new`, `/team` | Mapped for existing import, employee creation, and user-invitation APIs. |
| 17 | Year-to-date payroll import and preview | `/company-setup?step=13` | Partial. Saved setup selection is available; unsupported import actions must remain errors rather than simulated success. |
| 18 | Manage Account: company details and setup progress | `/settings/account` (`hrms.masters.view`) | Mapped. Setup progress now uses the same seven saved-state steps as Getting Started. |
| 19–21 | Organization policy states: alerts/chat, profile-picture controls, locale/display format | `/settings/account/policy` (`hrms.masters.view`) | Mapped to policy controls, subject to fields supported by the current form/API. |
| 22 | Organization structure configuration | `/settings/account/structure` | Mapped for the existing structure configuration. |
| 23 | Parent/sub-company list and hierarchy | `/settings/account/structure/company` | Partial. Company records exist; the PDF's complete parent/sub-company hierarchy is not represented by this screen. |
| 24 | Business unit list and form state | `/settings/account/structure/business-unit` | Mapped to business-unit master data. |
| 25 | Location list with company setup locations and registrations | `/settings/account/locations` or `/locations` | Mapped to the location master; the separate location-screen redesign remains queued. |
| 26 | Add-location form state | `/settings/account/locations` or `/locations` | Mapped to the same location page's create flow. |
| 27 | Department list | `/settings/account/departments` or `/departments` | Mapped to department master data. |
| 28 | Add-department form state | `/settings/account/departments` or `/departments` | Mapped to the same department page's create flow. |
| 29 | Users and roles list; invite-user form state | `/team` (workspace owner) | Mapped. Uses current user, role, and invitation APIs. |
| 30 | Role permissions editor | `/team/access` (workspace owner) | Mapped. Uses the role/permission catalog and existing save API. |
| 31 | Employee directory, filters, bulk actions, and employee row | `/employees` (`hrms.employees.view`) | Mapped to the live directory; only supported employee actions are available. |
| 32 | Spreadsheet import: upload, validation, duplicates, and fixes | `/upload` (`hrms.employees.create`) | Partial. Existing import behavior is authoritative; unsupported mockup corrections are not implied. |
| 33–36 | Add Employee form and section-by-section states | `/employees/new` (`hrms.employees.create`) | Mapped to the existing multi-section employee wizard. These pages are image-only in extracted PDF text and were checked in the rendered page contact sheet. |
| 37–38 | Recruitment dashboard and add-candidate state | `/recruitment` (recruitment module and `hrms.recruitment.view`) | Mapped to candidate CRUD and current summary data. |
| 39 | Leave policy editor and leave-type rules | `/leave-policies` (Leave module and `hrms.leave.manage`) | Mapped to supported leave types and accrual settings. |
| 40 | Shift list and new-shift form | `/work-schedule` (Attendance module and `hrms.attendance.manage`) | Mapped to live shift setup. |
| 41 | Attendance capture and late/early/absence policy | `/attendance-policies`, `/work-schedule` | Mapped to existing policy and schedule settings. |
| 42 | Holiday calendars and weekly-off pattern | `/work-schedule` | Mapped to location calendars and weekly-off setup. |
| 43 | Salary template and component split | `/company-setup?step=5`, `/payroll/salary-structures` | Mapped to saved components and salary structures. |
| 44 | Opening balances, pay cycle, bank/payment setup | `/payroll-settings`, `/company-setup?step=13` | Partial. Only the existing payroll setup and YTD APIs are represented; no unsupported file import is claimed. |
| 45 | Payroll readiness and blocked employee reasons | `/payroll` (Payroll module and `hrms.payroll.view`) | Mapped to the payroll page's existing run and eligibility states. |
| 46 | Go-live checklist, blockers, and test-payroll call to action | `/go-live-check` (`hrms.masters.view`) | Partial. Saved readiness checks are shown. A separate non-paying test payroll action is not exposed unless the payroll API supports it. |
| 47 | Leave overview and team request summary | `/leave`, `/team-leave` (Leave module and role permissions) | Mapped to requests and the team calendar. |
| 48 | Attendance overview and team metrics | `/attendance`, `/team-attendance` (Attendance module and role permissions) | Mapped to current attendance records and summary. |
| 49 | Employee's own attendance and regularization state | `/my-attendance` (Attendance module; employee or assigned access profile) | Mapped. |
| 50 | Attendance regularization request and team review states | `/attendance-requests`, `/attendance-corrections` | Mapped to current requests and approval flows. |
| 51 | Team attendance list and statuses | `/team-attendance` | Mapped. |
| 52 | Monthly muster review, exception correction, lock, and payroll handoff | `/attendance-processing` (`hrms.attendance.manage`) | Mapped to implemented month processing; only server-supported transitions are offered. |
| 53 | Payroll overview, payout, tax, and pending-input summary | `/payroll` (Payroll module and `hrms.payroll.view`) | Mapped to existing live payroll summaries. |
| 54 | Payroll run inputs and four-stage run progression | `/payroll` | Mapped to the existing run workflow; only API-supported states are shown. |
| 55 | Payroll review and totals | `/payroll` | Mapped to the existing review step. |
| 56 | Approval trail, lock summary, and payment state | `/payroll` | Mapped to existing approval and lock boundaries. |
| 57 | Published payslip state and employee access | `/my-payslips` (Payroll module and `hrms.payroll.self_view`) | Mapped to saved payslips; no publish state is invented. |
| 58 | Statutory filing calendar, due dates, and filing package states | No complete filing route/API | API gap. Current verified tax-calendar and filing tasks remain separate planned work; do not estimate deadlines or report a filing as ready. |
| 59–60 | My Space dashboard and saved employee metrics | `/my-space` (employee or assigned access profile) | Mapped to the existing employee home, attendance, leave, onboarding, and payroll data. |
| 61 | My Space calendar with meetings and events | No matching calendar route/API | API gap. Existing holidays and leave calendars are not a substitute for a personal event calendar. |
| 62 | Delegation of approvals with dates and revocation | No matching delegation route/API | API gap. |
| 63–64 | Activity feed and create-update/announcement state | No matching feed route/API | API gap. Company announcements and policy distribution are tracked separately. |
| 65 | My Space profile details | `/profile` | Out of scope for the separate My Profile composition task. |
| 66 | Employee approvals inbox | `/manager-approvals` for authorized managers; employee home has no general approvals inbox | Partial. Keep role-specific existing approval actions; do not expose another employee's approvals. |
| 67 | My leave balances and request state | `/my-leave`, `/my-space` leave tab | Mapped to current leave balance and request APIs. |
| 68 | My attendance and attendance history | `/my-attendance`, `/my-space` Today tab | Mapped. |
| 69–70 | Time logs and submitted timesheets | No matching time-tracking/timesheet route/API | API gap. |
| 71 | Internal job openings and referrals | No internal jobs/referrals route/API; `/recruitment` is the recruiter workflow | API gap. Do not route employees into recruiter-only screens. |
| 72 | Employee files and payslip/documents | `/my-space` documents tab, `/my-letters`, `/my-payslips` | Partial. Existing employee documents, letters, and payslips stay separate; PDF sample folders are not synthesized. |
| 73 | Team Space reportees overview | `/` for managers, `/reporting-structure` | Partial. Manager dashboard and reporting relationships exist; no combined reportees workspace. |
| 74 | Reportee attendance availability | `/team-attendance` | Mapped to team attendance records, not the full reference's combined dashboard. |
| 75 | Manager's department summary | `/` for managers, `/reports` | Partial. Current manager dashboard and live report data exist; no department-specific Team Space page. |
| 76 | Team list with status filters | `/team-attendance`, `/employees` when permitted | Partial. Current team and employee lists are permission-filtered but not combined in one Team Space tab. |
| 77 | Team HR process shortcuts: transfer, promotion, confirmation, salary revision, resignation, separation | `/employees`, `/offboarding`, `/salary-details` subject to permissions | Partial. Existing employee history, offboarding, and payroll screens remain authoritative; no one-click mockup process is implied. |
| 78–79 | Team approvals list and manager approval dashboard | `/manager-approvals`, manager `/` dashboard | Mapped for supported leave/attendance approvals. Timesheets, expenses, and profile-change approvals shown in the PDF are unavailable. |
| 80 | Approval workflow setup and workflow detail | `/masters/approval-workflows` (`hrms.masters.view`) | Mapped to existing approval workflow master. The PDF's full workflow builder must not be implied where the current API lacks it. |
| 81 | Organization overview and quick links | `/organization` (HR admin and `hrms.employees.view`) | Partial. HR admin overview and existing modules are linked; feed and organization cards are not all present. |
| 82–83 | Announcements and policy acknowledgement states | No matching announcement/policy distribution route/API | API gap. Covered by the existing planned company-announcements and policies task. |
| 84 | Employee reporting tree | `/reporting-structure` (`hrms.masters.view`) | Mapped to existing reporting relationships; the PDF's full employee-tree display is not a separate route. |
| 85–86 | Department hierarchy, headcount and directory | `/departments`, `/reporting-structure`, `/reports` | Partial. Live masters and reports exist; the PDF's combined department directory and hierarchy presentation is not available as one screen. |
| 87 | Birthday cards and message actions | No matching birthday route/API | API gap. No birthday messages or dates are fabricated. |
| 88 | New-hire cards and welcome actions | `/employees`, `/reports` | Partial. Employee records and new-hire reporting exist, but no dedicated welcome-card action exists. |
| 89 | Employee-facing holiday and company-event calendar | `/work-schedule` for authorized attendance managers; `/my-space` shows upcoming holidays | Partial. Location holiday calendars exist; company events and employee-facing calendar downloads are not implemented. |
| 90 | Performance review dashboard | `/settings/more` marks Performance unavailable | API gap. No performance route/API exists. |
| 91 | Workforce reports and department headcount | `/reports` (`hrms.employees.view`) | Mapped to existing live reports. |
| 92–93 | Employee form field reference for attendance and payroll sections | `/employees/new`, work schedule, leave, and payroll setup routes | Partial. Existing persisted fields and setup masters are used; fields explicitly marked unavailable remain so until their separate task/API work lands. |

## Guided workflow checks

- **Getting Started:** account verification is the signed-in session; company,
  departments/users, employees, leave, attendance, pay setup, and go-live statuses
  are read from workspace APIs. The owner is sent back to this checklist until
  the configured checks complete. Disabled Leave, Attendance, and Payroll
  modules are excluded from completion requirements.
- **Company setup:** all 13 ordered steps use `/company-setup?step=1..13`.
  Completed state requires both a saved validation marker and the corresponding
  persisted record/settings. The user can reopen any step and continue later.
- **Role boundaries:** route access remains checked in `app.tsx` and the shared
  navigation. Managers, employees, HR admins, payroll admins, and owners keep
  their current specific home routes and permissions.
- **Responsive navigation:** the shared shell and setup flow provide the
  existing tablet/mobile navigation and grouped company-setup step controls.
  The Manage Account progress indicator now uses the same seven saved-state
  steps as Getting Started and is shown only to the owner acting as Owner or
  Super Admin.

## Known API-backed gaps

The reference includes attractive screens whose underlying operations are not
present in the current API. Those remain explicit gaps rather than fake success:
personal calendars and event creation, approval delegation, activity feeds and
announcements, timesheets/time tracking, internal job referrals, performance,
complete filing workflows/due-date calculations, and some employee-facing
organization directory cards. The current company setup, employee, attendance,
leave, payroll, report, and permission APIs remain the sources of truth for
their supported flows.
