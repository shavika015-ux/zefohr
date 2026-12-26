# ZefoHR PDF reference route map

This map groups the 93 reference pages by screen and state. Several pages show
the same route with different form, modal, or progress states.

**Status key**

- **Connected** — this work adds or connects the page to the setup journey.
- **Existing** — an operational route and API already exist; keep using live tenant data.
- **Partial** — some of the reference journey exists, but not every reference view or action.
- **Gap** — the current platform has no real route/API for the referenced action. Do not show it as saved.

| PDF pages | Reference screen or state | Platform route | Status and notes |
| --- | --- | --- | --- |
| 1 | Sign in | `/login` | Existing authentication entry. |
| 2 | Seven-step Getting Started checklist | `/getting-started` | Connected. Each step links to a real setup destination and reads saved status. |
| 3 | Services catalogue and setup progress | `/settings/more` | Existing. Setup link now opens `/getting-started`. |
| 4–17 | Company setup, steps 0–12 of 13 | `/company-setup` | Connected. Links to existing company, location, payroll, and employee screens. Minimum wages, employee portal settings, and YTD import are visibly unavailable because their save/read APIs do not exist. |
| 18–22 | Manage Account, company details, policy, structure | `/settings/account`, `/settings/account/policy`, `/settings/account/structure` | Existing. |
| 23–24 | Company/sub-company and business-unit setup | `/settings/account/structure/company`, `/settings/account/structure/business-unit` | Existing company master and business-unit screens; verify tenant-specific setup in the linked screen. |
| 25–28 | Location and department lists/forms | `/settings/account/locations`, `/settings/account/departments` | Existing screens with create and list flows. |
| 29–30 | User roles and permissions | `/team`, `/team/access` | Existing; owner-only access is preserved. |
| 31–36 | Employee list, import, and employee details form | `/employees`, `/upload`, `/employees/new` | Existing. The employee form uses section chips and collapsible panels; it has no redundant Next buttons. |
| 37–38 | Recruitment dashboard and candidate entry | `/recruitment` | Existing route; verify supported candidate actions there. |
| 39, 47 | Leave tracker and leave request states | `/leave`, `/my-leave`, `/team-leave`, `/leave-policies` | Existing role-specific routes. |
| 40–42, 48–52 | Attendance overview, self-service, team, requests, and close | `/attendance`, `/my-attendance`, `/team-attendance`, `/attendance-requests`, `/attendance-corrections`, `/attendance-processing`, `/work-schedule` | Existing role-specific routes. |
| 43–45, 53–58 | Payroll overview, run, setup, salary, statutory, and payslips | `/payroll`, `/payroll-settings`, `/payroll/salary-structures`, `/my-payslips` | Existing. Setup links now open the requested pay-cycle, component, PF/ESI, and statutory master tabs. |
| 46 | First-payroll go-live checklist | `/go-live-check` | Connected. Blocks the review action until required saved setup records are present. |
| 59–72 | My Space dashboard and self-service views | `/my-space`, `/profile`, `/my-attendance`, `/my-leave`, `/my-onboarding`, `/my-payslips`, `/my-tax-declarations`, `/my-letters`, `/notifications` | Partial. `/my-space` reuses the saved-record Employee Home experience. Existing role-specific pages cover the available HRMS flows. Calendar, delegation, time logs, timesheets, internal job openings, and a unified employee file hub have no matching route/API yet. |
| 73–79 | Team Space, reportees, team list, HR process, approvals | `/`, `/team`, `/team-attendance`, `/team-leave`, `/manager-approvals`, `/reporting-structure` | Partial. Team, attendance, leave, and approval views exist; dedicated team-space department summary and transfer/promotion/confirmation flows are not connected. |
| 80 | Approval workflow settings | `/masters/approval-workflows` | Existing route. |
| 81–89 | Organization overview, announcements, policies, trees, directory, birthdays, new hires, calendar | `/organization` and existing master routes where available | Partial. `/organization` reuses the HR dashboard and its saved dashboard API. Announcement/policy publishing, employee and department trees, birthday/new-hire views, and the organization holiday calendar do not all have matching routes and saved-data APIs. |
| 90 | Performance dashboard | No route | Gap. The sidebar only lists Performance as planned; do not present it as a working module. |
| 91 | Reports dashboard | `/reports` | Existing route. |
| 92–93 | Attendance and payroll required-field reference for employee setup | `/employees/new`, `/work-schedule`, `/payroll-settings`, `/payroll/salary-structures` | Existing forms and setup routes; employee profile values remain attached to the real employee and payroll records. |

## Shared layout

Screens show a navy header (title or My Space / Team / Organization switcher, plus
screen search) and, where a section has several pages, one short tab row
(`src/components/section-nav.ts`). There is no breadcrumb row, following the
reference. The reference draws a white header on many pages; the navy header is
kept on request.

## Flow entry points added

- Overview, Settings, and the workspace navigation can open Getting Started.
- Role-aware workspace tabs open `/my-space` for employee self-service and
  `/organization` for HR users with employee-view access. The employee and HR
  dashboards continue to use their existing page behavior and APIs.
- Getting Started links to company setup, department/team access, employee entry,
  leave/attendance setup, salary setup, and the go-live checklist.
- Company Setup provides an ordered 13-step index and opens the applicable
  existing form or tab.
- Payroll setup reads its `step` query parameter so links land on the relevant
  pay-cycle, component, PF/ESI, or additional-master tab.
- Go-live readiness is derived from saved tenant records. Missing API responses
  remain unverified and do not count as complete.

## Known platform gaps

The reference includes screens that need real product work beyond route
navigation: minimum-wage configuration, company-wide portal settings, YTD payroll
import, My Space calendar/delegation/time tracking/files, team HR-process actions,
organization announcements/policies/tree/directory widgets, holidays, and
performance. They remain explicit gaps until supported by a real API and a
working permission-aware screen.

## Company setup (pages 4–17)

`/company-setup` follows the reference screen by screen (`src/pages/company-setup/`):
the overview, then `?step=1` to `13`. Choices with no record of their own are stored
per step through `/hrms/company-setup` (tenant migration 041). Payroll does not read
them. PAN and TAN go to the write-only company fields and are never stored there.
Year-to-date upload and employee self-fill invites have no backend and are disabled.
