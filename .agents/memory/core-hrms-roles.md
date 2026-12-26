---
name: Core HRMS role boundaries
description: User-approved default access boundaries for the core HRMS rollout.
---

Use these least-privilege roles for the ZefoHR core HRMS: owner, HR administrator, manager, employee, payroll preparer, and payroll approver. Managers see only assigned teams and do not see payroll by default. Employees see only their own permitted records. Requesters cannot approve their own attendance or leave requests; their requests belong in personal history, not the review queue. Payroll preparers cannot approve or lock their own runs; a different reviewer is required except that Super Admin may use an audited override to review and lock any approved run. HR administrator access to compensation must be explicit rather than inherited from general HR access. Preserve existing owner, admin, hr_admin, and employee accounts during rollout.

Tenant users may hold multiple assignable roles, with role assignment and switching controlled by Super Admin. The active role determines both navigation and effective API permissions; a direct per-user permission profile can only restrict that role's permissions, never expand them. Super Admin remains owner-only.

**Why:** the user explicitly chose selected-role permissions for role switching and later requested that Super Admin retain a way to complete payroll when acting as the only administrator. The user also requires attendance and leave requesters to be excluded from their own review screens and decisions.

**How to apply:** validate active-role membership on every API request, enforce the selected role's permission set server-side, and keep per-user profiles as an intersection. Filter requesters out of approval queues and hide their own approval actions in the UI; retain their status history. Audit Super Admin self-review and lock overrides explicitly. Preserve tenant isolation, owner-only administration, team scope, billing separation, and payroll maker-checker for non-Super-Admin users.
