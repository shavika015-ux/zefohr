---
name: Reporting relationship duplicates
description: Product boundary for primary and additional reporting links.
---

Treat the primary manager as the employee's main reporting line, managed through Employee Master. Typed reporting relationships are additional links and may coexist when their type or manager differs.

**Why:** The user wants existing relationships visible during creation to avoid accidental duplicate membership, while the product supports distinct functional, dotted-line, HR partner, and mentor links.

**How to apply:** Show the primary manager and existing typed relationships when selecting an employee. Reject an overlapping duplicate for the same employee, manager, and relationship type; do not block distinct typed relationships or replace the primary manager implicitly.
