# Core HRMS Role and Access Matrix

**Status:** Proposed baseline for review. It is not a claim that every rule below is already enforced.

## Security rules that apply to every role

- Tenant identity comes from the authenticated session, never from a submitted form field.
- The API and database enforce access; hiding a button or route is not an authorization check.
- Employee, attendance, leave, document, and payroll queries remain scoped to the authenticated tenant.
- Compensation values, identity documents, and private notes are visible only to explicitly authorized roles.
- Subscription entitlements and account lifecycle restrictions are checked separately from role permissions.
- Sensitive changes are audited without copying compensation values or document contents into audit events.

## Proposed built-in roles

| Role | Core access |
| --- | --- |
| **Owner** | Manage workspace users and roles, all employee and organization records, HR workflows, and payroll access. Billing remains governed by the existing account-billing rules. |
| **HR administrator** | Manage employee records, organization masters, onboarding/offboarding, attendance, and leave. Payroll amounts require separate payroll permission; no billing or owner-account control. |
| **Manager** | View only assigned team members' permitted work details; act on team attendance corrections and leave requests. No organization-wide directory administration or compensation access by default. |
| **Employee** | View permitted own-profile details, submit own leave and attendance requests, complete assigned onboarding tasks, and access only released personal payroll records. |
| **Payroll preparer** | Access encrypted compensation details, create and edit draft payroll runs, and submit them for review. Cannot approve or lock a run they submitted. |
| **Payroll approver** | Review submitted payroll runs, request changes or approve, and lock an approved run. Must be a different user from the submitter; no general employee-master access by default. |

## Compatibility and rollout

- Preserve the existing `owner`, `admin`, `hr_admin`, and `employee` accounts during rollout; map legacy `admin` and `hr_admin` permissions explicitly rather than silently removing access.
- Keep the existing maker-checker requirement: distinct user IDs are required for preparation/submission and approval/locking, even if a user has more than one role.
- Start with these built-in roles. Custom role creation and permission editing are not part of the first pass.
- Treat this matrix as a proposed default until the workspace owner approves it; do not grant manager access to payroll, identity documents, or unrelated employees by assumption.

## Current implementation gap

Current directory and attendance APIs use a small static administrator-role check. The control-plane permission tables exist, but there is no complete user/role administration screen or full manager-scoped access flow yet.
