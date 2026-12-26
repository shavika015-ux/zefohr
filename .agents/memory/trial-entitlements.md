---
name: Module access defaults
description: Default HRMS module access and the employee cap for trial workspaces.
---

All current and new organisations receive every currently available HRMS module by default. Website Super Admin must be able to manage each actual HRMS workspace directly from the website's Organisations section; do not make controls depend on a separate manual website-record link. Leave and Recruitment are independently configurable modules, separate from Attendance and HRMS Core. Disabling a module blocks its API access while preserving data. HRMS plan tier, billing/trial status, module entitlements and all-workspace access suspension are separate controls; changing a plan must not implicitly activate billing or change module switches. Keep plan changes as a per-organisation action, not a dedicated table column. This does not override subscription-status restrictions. Trial workspaces remain limited to 20 employee records, including terminated employees; this is not a cap on workspace user accounts.

**Why:** The user confirmed all current and new organisations should start with all modules and clarified that the website Super Admin needs direct per-workspace controls; Leave and Recruitment need distinct switches, plan editing should not take a whole table column, and the 20-employee trial cap was set separately.

**How to apply:** Initialize new tenants from the active module catalog and roll the default out to existing tenants. Keep plan changes, module controls, access suspension, subscription-state checks, employee-count limits, and login-seat limits separate.
