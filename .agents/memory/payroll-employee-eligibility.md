---
name: Payroll employee eligibility
description: Visibility rules for employees considered during monthly payroll preparation.
---

Keep active and on-leave employees visible in the payroll preview even when they cannot be processed. For example, a hire date after the payroll period must block processing with an explicit reason rather than silently removing the employee. Missing CTC, inactive salary structure, or missing locked attendance must likewise remain actionable blockers. Ineligible rows cannot be selected for processing.

**Why:** The user had a locked attendance close but saw no payroll employees; the active employee had a hire date after the month and no saved CTC. Showing the row and reason explains the mismatch without changing employee data or weakening payroll eligibility checks.

**How to apply:** Return the employee in batch preview with `can_process: false` and a reason. Apply the same rule to future payroll eligibility checks.
