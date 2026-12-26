---
name: HR master archive behavior
description: Reversible archiving rules for departments, designations, and work locations.
---

Archive HR master records instead of removing records needed by employees or history. Exclude archived records from new assignments, but retain existing employee links and allow unrelated employee edits without requiring reassignment. A department with active child departments cannot be archived; restore a parent before its children.

**Why:** Archiving should prevent new use without rewriting past employee context or breaking references.

**How to apply:** Keep archive and restore operations reversible, tenant-scoped, and enforced by the API when adding HR master records or changing employee assignments.
