# ZefoHR platform API — incremental implementation

This is an additive service. The existing marketing website and its current
accounts remain in place. No legacy data has been migrated or deleted.

## Current implementation

- NestJS/Fastify API, liveness/readiness checks and security headers.
- Parent database migration and inactive plan seeds.
- Website BFF request signing, OTP signup and resend rules.
- Plan selection, mock checkout and transactional activation records.
- Password setup, Argon2 password hashing, access-token signing and refresh-token
  rotation foundation.
- Subscriber-scoped subscription, payment-list/detail and invoice PDF APIs.
- Initial forced-RLS HRMS Core tenant schema, employee profile and reporting tree,
  additive organisation masters, migration command and trial worker foundation.
- Transactional outbox publisher.

The approved portal has been integrated into `apps/platform-web` and is served
at `/platform/` through the existing website. It uses platform API data and never
falls back to the canvas prototype's fictional prices or transactions.

The retained canvas prototype is only a design reference. Amounts in that
prototype are not approved commercial prices.

## Not ready for live use

Phase 1 is not complete. The following still need implementation and verification:

- Website subscriber email-OTP screens and sessions kept by the website BFF.
- Required TOTP enforcement, breached-password checks, session management UI,
  full authentication audit coverage and authorization review.
- Remaining HRMS business modules, full tenant permission seeding, entitlements,
  module SDK and broader authorization review.
- Field encryption, employee documents, subscription banner/widget and reminders.
- Database-backed signup/payment concurrency and activation rollback tests.
  Core HRMS row-level isolation has passed separate real-database tests.
- End-to-end signup, payment and provisioning tests through the running services.

Dedicated database provisioning, trial upgrades, lifecycle operations, attendance
and payroll remain later phases. Razorpay is deliberately a non-operational
adapter skeleton; no real payment gateway is connected.

## Configuration

Use the placeholders in the root `.env.example`, with real credentials supplied
through the environment. Do not commit a populated `.env`.

The new parent database must be separate from the current website database.
Do not substitute the legacy `DATABASE_URL` for `PARENT_DATABASE_URL`.

Required for database-backed development:

- `PARENT_DATABASE_URL`: new control-plane PostgreSQL database.
- `PARENT_MIGRATION_DATABASE_URL`: operator connection for control-plane migrations
  and catalogue seeding; do not run the API with this elevated role.
- `TRIAL_DATABASE_URL`: shared trial database accessed by a non-owner,
  non-superuser role without `BYPASSRLS`.
- `TRIAL_MIGRATION_DATABASE_URL`: privileged connection for trial migrations.
- `TRIAL_APP_ROLE`: the role used by `TRIAL_DATABASE_URL`.
- `OTP_HMAC_SECRET` and `JWT_SIGNING_SECRET`: independent strong server secrets.
- `WEBSITE_API_KEY` and `WEBSITE_API_HMAC_SECRET`: matching website/API credentials.
- `PLATFORM_API_URL`: the internal website-to-platform API address.
- `WEBSITE_PUBLIC_URL`: trusted public website base URL for password-setup links.
- Captcha verification configuration before public signup.
<<<<<<< HEAD
- Optional `IMAGEKIT_PRIVATE_KEY` and `IMAGEKIT_URL_ENDPOINT`: when both are
  configured, new private HRMS documents and logos use ImageKit. Store the
  private key only in the server environment, never in browser code. Existing
    Object Storage files keep their legacy references and need an explicit
  copy/mapping step before moving those records to a non-  host.
=======
- `IMAGEKIT_PRIVATE_KEY` and `IMAGEKIT_URL_ENDPOINT`: required for private HRMS
  employee document uploads, downloads, and deletion. Documents are stored only
  in ImageKit; the private key belongs only in the server environment. Existing
  documents with legacy storage references must be copied to ImageKit and their
  database references updated before they can be accessed or deleted.
>>>>>>> e8189521824f2e3fd993cd0dfe356c1800ec09fe

The development email provider prints messages to the **server console**. It
never returns OTPs in HTTP responses. Production requires the SMTP settings in
the example file and will not fall back to console delivery.

Mock checkout uses `PAYMENT_MODE=mock`; it refuses production execution unless
`ALLOW_MOCK_PAYMENTS=true` is explicitly set. This is a payment simulation,
not a real collection of funds.

The approved development plan snapshot comes from the website pricing master.
Run `npm run db:platform:seed-mock-plans` only against the development control
plane to expose Trial, Starter, Growth, and Enterprise. Starter and Growth use
the website's per-employee monthly rates; annual charges cover 12 months.
Temporary settings are unlimited seats and 0% tax. Enterprise remains
contact-sales because the website master has no fixed price. These values are
for mock checkout only, and must not be used as production billing terms.

## Commands

From the repository root:

```sh
npm run db:platform:migrate
npm run db:platform:seed
npm run db:platform:migrate:tenants
npm run db:platform:migrate:queue
npm run db:platform:test-isolation
npm run dev:platform-api
npm run dev:platform-web
npm run dev:platform-worker
npm test --workspace=@workspace/platform-api
npm run build --workspace=@workspace/platform-api
```

The API defaults to port 8000. Its routes are prefixed with `/api/v1`.
The website's signup BFF routes are under `/api/v1/platform`.
The portal uses same-origin `/platform/api/v1` service-proxy routes. HttpOnly
session cookies are rewritten to those paths and stay separate from website
admin sessions. Cross-origin cookie mutations are rejected by the website proxy.

`/api/v1/healthz` checks the process. `/api/v1/readyz` intentionally returns 503
when the new parent database has not been configured.

Plan seeds are inactive because commercial prices, tax settings and limits have
not been supplied. Configure and verify them before making a plan available.
Do not treat the demo amounts in the canvas as approved pricing.

Separate Neon development databases have now been provisioned and migrated.
See `docs/platform-databases.md` for the role mapping and verification results.
Runtime connection strings and signing secrets have been supplied through Secrets
and validated. Both runtime connections use the restricted application roles.
The restarted API reports database readiness, and the portal renders its sign-in
screen. A development owner account can be provisioned explicitly using the
operator command below.
The first starter owner has been provisioned and verified through real browser
sign-in, overview, subscription and payment-history views, mobile layout and
logout.

## Operator-created development owner

An operator can explicitly create a starter workspace owner without enabling
public signup or activating a paid plan:

```sh
npm run account:platform:create-owner -- --email owner@example.com --development-trial
```

Supply `PLATFORM_INITIAL_OWNER_PASSWORD` through Secrets, never as a command
argument. The command uses the platform password policy and Argon2id settings.
It refuses production mode, elevated database roles, unsafe trial RLS settings
and existing users; re-running it never resets a password.

The workspace is marked as a development starter and uses the existing trial
duration and trial modules. No plan prices, user limits or global activation
settings are changed. No payment or invoice is fabricated. Unknown contact and
company-size fields remain blank, and email verification is not claimed.
The owner has access only to their own workspace, not global platform
administration. A completed company registration and remaining Phase 1 features
are separate work.

Access tokens are bound to the user's current credential version. Password
resets must advance that version and revoke refresh sessions transactionally;
changing only the password hash is not a complete reset. Tokens issued before
credential-version enforcement require a fresh login.

## Verification boundaries

The portal has desktop/mobile browser tests with intercepted API fixtures.
These verify rendering, role-specific navigation, session refresh, payment
filters/pagination, detail views and file downloads. A separate proxy test checks
body forwarding, cookie path rewriting and cross-origin mutation rejection.

The trial isolation test has also passed against Neon using the real application
role, including missing-context and cross-tenant write/relationship checks. Its
fixture writes rolled back.

These checks do **not** replace real signup, invoice or provisioning tests through
the running services. Plan limits/pricing, public signup activation and the
remaining Phase 1 implementation are still pending.

## Organisation master rollout: legal-entity foundation

The additive company/legal-entity migration and complete-state validation contract
are prepared as the first step of the separate organisation-master rollout.
They retain tenant isolation, add nullable company links to employees and three
existing masters, preserve legacy unique constraints, and prevent mismatched
company relationships once a source record is assigned.

The shared trial database includes migrations 013/014, applied after explicit
approval on 19 November 2026 (Asia/Kolkata). No company seeds or employee assignments
ran automatically. Employee company assignment was added as an optional field;
existing unassigned employees remain unchanged.

See [the data model, preview and approval contract](../../docs/legal-entity-boundaries.md)
for the field list, relationship diagram, activation requirements, seed policy,
legacy mapping rules and remaining legal inputs.

```sh
# Read-only counts/proposal; requires the selected tenant UUID
npm run db:preview:legal-entities --workspace=@workspace/platform-api -- --tenant-id <tenant-uuid>

# Disposable local PostgreSQL only; never uses external database credentials
npm run db:test:legal-entities --workspace=@workspace/platform-api
```

Review and explicitly approve the shared schema migration before applying it.
Schema approval does not approve a later company seed or employee-company mapping.

### Organisation reference masters

Business units, Job families, Grades and Bands have separate company-scoped
screens under Master Data, with reusable controls and explicit insert-only
catalogues. Grade and Band remain separate; no pay/benefit/leave values or mapping
is inferred. Migration 015 and restricted runtime grants were applied to the
shared trial database after explicit approval on 19 November 2026 (Asia/Kolkata).
No companies or catalogue entries were created automatically.
See [screens, seed/import instructions and ER diagram](../../docs/organisation-reference-masters.md).

### Company / Legal Entity management

Open **Master Data → Companies / Legal Entities** at
`/platform/masters/companies`. The native screen includes reusable new-master
controls for list/view/create/edit, clone, dependency-aware deactivation, private
logos, CSV/XLSX preview/import/export, permissions and redacted record audit.

See [Company Master controls](../../docs/company-master-controls.md) for the
security/reuse contracts, seed rules, file limits, migration result, unresolved
legal inputs and verification commands. The general role editor, remaining master
screens and complete employee-company mapping remain separate planned work.

### Work Locations and typed reporting

Work Locations is extended with company scope, state tax references, office
metadata and an insert-only ten-city catalogue. Employee Master includes an
optional, company-scoped assignment. Reporting Types is a separate master, and
Additional Reporting Relationships is separate from the primary-manager tree.
The new trial migration and data seeding are separate approvals; no shared
catalogue data is applied by the local verification command. Migration 018 was
applied to the shared trial database after explicit approval on 19 November 2026
(Asia/Kolkata); the company-specific city catalogue remains unseeded.
See [Work Locations and Reporting Types](../../docs/hrms-location-reporting.md)
for screens, source links, data shape and verification.
