---
name: PostgreSQL date values
description: Handling payroll date-only values returned by the Node PostgreSQL driver.
---

When payroll code needs an ISO date or month from a SQL `DATE`, normalize the value with the Date-aware ISO helper; do not call `String(value).slice(...)`. This runtime can return JavaScript `Date` objects, whose string form starts with a weekday and month name and corrupts period calculations.

**Why:** A payroll batch preview passed a malformed date such as `Sun Nov-01` to PostgreSQL, producing a server error and leaving an existing draft unusable.

**How to apply:** Use the shared ISO-date normalization for payroll period values and test with both `Date` objects and ISO date strings.
