---
name: Legal-entity scoping
description: Compatibility decisions for nullable company links inside the tenant boundary.
---

Company ownership is distinct from tenant security. A NULL company means unassigned legacy data, not a globally shared master or authorization to every company.

**Why:** Existing employee/master records must remain usable without inventing a legal employer. Account/brand names do not establish legal identity.

**How to apply:** Once a source record is assigned, its non-null department/designation/location/manager/parent references must be assigned to the same company. Map an entire reviewed relationship graph atomically when needed; do not bypass constraints to map only the employee.

Retain the existing tenant-wide unique constraints during company rollout, even though future new masters use company-scoped codes.

**Why:** Existing routes, lookups and seeds assume tenant-wide identifiers; silently allowing duplicate legacy identifiers would change working behaviour.

**How to apply:** Reusing an old department/employee code or designation/location name across companies needs a separate compatibility design and explicit migration approval. Company relationship integrity does not itself implement company-level user authorization.

Workspace branding may use one unambiguous active legal-entity logo, or a sole logo when no entity is active; otherwise retain the platform brand.

**Why:** A legal entity is not automatically the whole workspace brand, especially when a tenant has multiple active entities.

**How to apply:** Keep logo reads tenant-scoped and available to signed-in roles without granting master-data access. Do not choose arbitrarily among multiple active legal-entity logos.
