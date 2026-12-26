---
name: Setup-first login
description: First-login behavior for administrators who can configure HRMS setup.
---

The workspace owner acting as Super Admin lands on the admin dashboard after login even when setup is incomplete. Keep the setup checklist accessible from the dashboard and show saved setup readiness there. Everyone else keeps their role-specific home screen. Skip checklist steps for modules that are switched off, or the user can never finish.

**Why:** the user asked to see the Super Admin dashboard immediately after sign-in rather than being redirected to setup.

**How to apply:** derive setup readiness from persisted API data, not page visits or local browser state. Keep setup destinations available from the dashboard and label incomplete or unverifiable steps accurately.
