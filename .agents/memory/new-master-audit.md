---
name: New master audit consistency
description: Why new master mutations use a tenant-local audit stream and how later audit viewers must handle it.
---

New master data writes and their audit event must commit in one tenant database
transaction; do not replace this with a second control-plane database write.

**Why:** An audit write to a separate database can fail after the business write
has committed, leaving an unaudited change. Older audit behavior is outside the
additive master rollout and was intentionally not refactored.

**How to apply:** Keep new-master audit append-only and tenant-isolated. Any later
general audit viewer must include this tenant-local stream alongside the older
control-plane audit history rather than assuming all events live in one database.
