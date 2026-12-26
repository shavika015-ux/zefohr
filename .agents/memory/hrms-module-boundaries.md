---
name: HRMS module boundaries
description: The user's preferred folder organization for HRMS feature areas.
---

Keep HRMS Core, Attendance, Leave, and Payroll in distinct feature folders in both the web app and API. Keep shared UI, session, API-client, database, and security utilities centralized rather than duplicating them in feature folders.

**Why:** the user explicitly requested a modular folder structure so each HRMS area remains separate and maintainable.

**How to apply:** put new web pages and module-specific UI under the matching platform-web module folder, and place API controllers, services, schemas, and tests under the matching platform-api HRMS module folder. Preserve shared utilities in shared locations.
