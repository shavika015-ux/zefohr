---
name: Payroll payslip snapshots
description: Preserve the exact salary and deduction breakdown used by each finalized payroll run.
---

Store each processed payslip's component names, amounts, attendance day counts, and adjustment lines with its encrypted payroll record. Do not reconstruct an old payslip from the employee's current salary structure.

**Why:** Salary structures and employee details can change after a run is locked; recalculating a past payslip from current settings could misstate what was actually paid.

**How to apply:** Snapshot payroll inputs at processing time. For older records that contain only totals, show the recorded totals and state that a detailed breakdown is unavailable instead of guessing.
