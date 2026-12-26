---
name: Password changes and session revocation
description: Revoke sessions per user without rotating the platform-wide signing key.
---

Password resets must invalidate existing access tokens as well as refresh
sessions. Use a user-specific credential version; never rotate a shared signing
key merely to reset one user's password.

Remote sign-out is narrower: bind each access token to its refresh-session
family and verify that family remains active on protected requests. Revoking
other sessions must leave the current family valid.

**Why:** Refresh revocation alone leaves previously issued access tokens usable
until expiry. Second-resolution token issue times also cannot distinguish
multiple credential changes within the same second.

**How to apply:** Preserve the credential version's full database precision in
new and refreshed sessions. Password updates, refresh revocation and audit
recording belong in one transaction. Session issuance must recheck the version
under a user lock so an in-flight login cannot survive a concurrent reset.
For remote sign-out, revoke only the selected family and keep the current
refresh family out of bulk revocation.
