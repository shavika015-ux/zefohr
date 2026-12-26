---
name: Platform migration tracking
description: How control-plane migrations applied through Neon fit the platform API migration history.
---

When a control-plane migration is applied through the Neon integration rather than the app's migration script, record its migration ID in `schema_migrations` after verifying the migration is present. This keeps later runs of the platform API migration runner from trying to reapply it.

**Why:** The one-off shell environment did not receive `PARENT_MIGRATION_DATABASE_URL`, while the connected Neon integration could apply and verify the migration on the intended control-plane database.

**How to apply:** Prefer the tested Neon migration workflow for this workspace when the migration secret is unavailable to the shell; only record the migration after the parent database reports success.
