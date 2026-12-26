---
name: Setup-first login
description: First-login behavior for administrators who can configure HRMS setup.
---

Only the workspace owner acting as Super Admin (the one who can complete every step, including inviting admins) should land on Getting Started until all seven setup steps verify complete from saved workspace records. Show the dashboard action only after completion. Everyone else keeps their role-specific home screen. Skip steps for modules that are switched off, or the user can never finish.

**Why:** the user wants company setup completed before administrators enter the dashboard.

**How to apply:** derive completion from persisted API data, not page visits or local browser state. Keep setup destinations available while incomplete, and do not show the dashboard action when any step is incomplete or unverifiable.
