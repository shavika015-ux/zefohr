---
name: Website and billing plan source
description: Source boundary between public pricing content and server-side signup billing.
---

The user wants signup plan names and public prices to come from the website pricing master. The platform control-plane catalog remains the server-side source used to calculate checkout amounts; do not price checkout directly from client-submitted or public CMS values.

**Why:** The website content store and control-plane plan table are separate, and the website pricing master does not hold all checkout requirements such as employee limits and tax settings.

**How to apply:** When website plan content changes, synchronize reviewed values into the control-plane catalog before activating checkout. Keep development mock defaults separate from production billing terms.
