# PeopleHub / ZefoHR VPS production checkpoint

This runbook captures the VPS deployment fixes discussed in the December 12,
2026 support session. It separates repository code changes from host-only
configuration. It is a record of that session, not proof that the VPS still has
these values or that every change was successfully applied there. Verify the
current host before relying on it.

## Important security rules

- Never commit `.env`, database URLs, passwords, CAPTCHA secrets, API signing
  keys, or private tokens. Keep them in the VPS environment file or a secrets
  manager, with restricted file permissions.
- Do not put temporary CAPTCHA test keys in production. Create real reCAPTCHA
  v2 or hCaptcha credentials for the production host and configure the secret
  only on the server.
- Use HTTPS for a public deployment. `ALLOW_HTTP=true` is an insecure,
  temporary accommodation for IP-only testing: it permits HTTP setup links,
  disables secure session cookies, and disables HSTS. Set it to `false` or
  remove it after HTTPS is available, then restart services.
- Back up both the control-plane and trial databases before any manual SQL or
  migration operation. Avoid broad deletes or direct edits to migration
  history; diagnose the specific failed check first.

## Host and runtime noted in the support session

- Application directory used in the commands: `/var/www/zefohrnew/zefohr`
- Node runtime: 22, loaded with `source ~/.nvm/nvm.sh && nvm use 22`
- PM2 process names seen in the session: `zefohr-website`,
  `zefohr-platform-api`, and `zefohr-platform-worker`
- Trial database named during the session: `zefohr_trials_local`
- Trial runtime role: `zefohr_trial_app`

Confirm the deployment directory, Node version, PM2 process names, and database
names on the target server before running commands; they may have changed.

## Repository fixes already reported from that session

The project agent reported that these code fixes were made in the repository:

1. The website signup idempotency key has a browser-compatible fallback when
   `crypto.randomUUID()` is unavailable. The website build was reported passing.
2. The platform API accepts an HTTP `WEBSITE_PUBLIC_URL` only when
   `ALLOW_HTTP=true`; otherwise production setup links must use HTTPS. The
   platform API build was reported passing.

These should normally arrive on the VPS through the normal Git deployment
process. Do not repeat one-off source edits directly on the server. Before
deploying, confirm the fixes are in the branch/commit being deployed.

## Server environment checklist

Set these values in the server environment using the deployment's real
hostnames, ports, and secrets:

| Setting | Production requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `WEBSITE_PUBLIC_URL` | Public HTTPS origin used for password-setup links; include the correct external port only if the public service actually uses one |
| `ALLOW_HTTP` | `false` or unset for HTTPS production; use `true` only for temporary IP-only testing |
| `CAPTCHA_PROVIDER` | `recaptcha` or `hcaptcha` |
| `CAPTCHA_SITE_KEY` | Public site key from the chosen provider, registered for the production host |
| `CAPTCHA_SECRET_KEY` | Matching private verification secret; server-side only |
| `CAPTCHA_VERIFICATION_URL` | `https://www.google.com/recaptcha/api/siteverify` for reCAPTCHA, or `https://api.hcaptcha.com/siteverify` for hCaptcha |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Must match the mail provider's TLS mode |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Valid sender credentials and approved From address; store the password as a secret |
| `TRIAL_DATABASE_URL` | Trial database connection using the restricted runtime role, not `postgres` or a migration/owner role |
| `TRIAL_APP_ROLE` | `zefohr_trial_app`, matching the database runtime role |
| `TRIAL_MIGRATION_DATABASE_URL` | Separate privileged migration connection; preserve it when rotating the runtime role |
| `PARENT_DATABASE_URL` | Control-plane runtime connection |
| `WEBSITE_API_KEY`, `WEBSITE_API_HMAC_SECRET` | Matching website/API credentials, server-side only |

For Gmail SMTP, the session documented either port `465` with
`SMTP_SECURE=true` (implicit TLS), or port `587` with `SMTP_SECURE=false`
(STARTTLS). Follow the actual provider's current instructions. If the provider
blocks one port, use another supported port rather than mismatching the secure
flag.

## Deployment and restart checklist

From the verified application directory:

```bash
cd /var/www/zefohrnew/zefohr
source ~/.nvm/nvm.sh && nvm use 22
git status --short
git log -1 --oneline
npm ci
npm run build
```

Review `git status` before pulling or deploying so local server-only changes are
not overwritten. Confirm required migrations have backups and an explicit
deployment plan; do not run production migrations blindly.

Restart only the service affected by a configuration change, with PM2 loading
the updated environment:

```bash
pm2 restart zefohr-website --update-env
pm2 restart zefohr-platform-api --update-env
pm2 restart zefohr-platform-worker --update-env
pm2 status
```

The website, API, and worker are separate services. Restarting one does not
reload environment variables in the others. Use the process-specific restart
rather than restarting the whole PM2 ecosystem unless a deployment procedure
explicitly requires it.

## Signup and trial provisioning checks

1. Verify that `/healthz` responds for the website/API routes and inspect
   `pm2 status`.
2. Confirm the browser receives a CAPTCHA site key from the same-origin
   `/api/v1/platform/captcha-config` endpoint. The production widget must use
   real keys for the deployed host.
3. Test email delivery and verify password-setup links use the correct public
   HTTPS origin and port.
4. On signup failures, inspect recent API and worker errors before changing
   database rows:

   ```bash
   pm2 logs zefohr-platform-api --err --lines 50 --nostream
   pm2 logs zefohr-platform-worker --lines 50 --nostream
   ```

5. Use the application's **Retry workspace setup** action for a failed
   provisioning job after correcting its cause. Check the job's recorded error
   and progress first.
6. Confirm the trial runtime connection does not use a superuser, has no
   `BYPASSRLS`, and matches `TRIAL_APP_ROLE`. The worker checks runtime role,
   RLS, required tables, and tenant migration readiness.
7. As of the December 12 support session, the operator reported 65/65 trial
   tables, RLS enabled, the restricted `zefohr_trial_app` role, and 39/39
   migrations present. These are historical checks only; rerun current checks
   after deployment.
8. If provisioning still fails, compare the latest applied tenant migration
   version with the application manifest. Do not change migration timestamps
   unless a verified ordering issue is the specific cause and a database backup
   exists.

The support session also used a direct `DELETE` from `rate_limit_buckets` to
clear a signup 429. Treat that as an exceptional troubleshooting action, not a
routine deployment step: inspect the affected rows and scope any cleanup to the
specific expired/blocked entries. Do not make a blanket table delete part of
future deployments.

## Source references

- `apps/platform-api/README.md` — required environment and database roles.
- `docs/customer-onboarding-rollout.md` — signup, CAPTCHA, worker, and trial
  provisioning requirements.
- `docs/platform-databases.md` — database and runtime-role separation.
- `.env.example` — variable names and local placeholders; never copy secrets
  from it into source control.
