---
name: Payroll reversals
description: User-approved safeguards for reversing finalized payroll runs.
---

Only the active Super Admin may reverse a locked payroll run. Require a reason and confirmation that no bank transfer was sent. Preserve the original entries and statement, record who reversed it and when, and exclude it from employee payslips and current salary details. A reversed month may have one corrected active run, which must pass the review and lock process; Super Admin may use the audited self-review override. Do not edit or unlock the original run; paid-run corrections require a separate process.

**Why:** The user approved an audited reversal rather than editing a finalized payroll record in place, to keep payroll history intact and prevent an incorrect or already-paid run from being silently replaced.

**How to apply:** Enforce these rules in both the payroll API and UI. Treat bank-payment status as an explicit Super Admin confirmation because the application does not initiate bank transfers.
