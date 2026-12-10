# Company Master and reusable new-screen controls

## Delivered

Route: `/platform/masters/companies`, under the collapsible **Master Data**
navigation group. Existing HRMS menus and routes have not moved.

The Company / Legal Entity screen supports:

- Server-paginated lists, selectable page size, name/code search, ascending/
  descending sorting, and All/Draft/Active/Inactive filters.
- View, create, edit, clone-as-draft and dependency-aware soft deactivation.
- All legal/profile fields from the approved foundation, with native form
  controls and server-side complete-state validation.
- Private logo browse/preview, upload, replacement and removal.
- CSV/XLSX templates, validation previews, row-error downloads, all-or-nothing
  create-only imports, and scoped exports.
- Per-action capabilities, useful redacted record history and explicit draft seeding.

**Shared trial migrations 013 and 014 were applied after explicit user approval
on 19 November 2026 (Asia/Kolkata).** The saved migration connection was refused;
the approved SQL and narrow grants were applied together using the already
connected Neon account, after matching its endpoint/database to the trial URL.
The application connection was not elevated and no credentials were changed.

Post-application checks found:

- Both migration versions recorded; forced tenant RLS on all three new tables.
- The existing employee's complete original data matched its pre-migration
  fingerprint, excluding the new nullable `company_id`.
- One employee still unassigned, zero companies and zero new-master audit events.
- No company seed or employee mapping ran as part of the schema application.

The separate CLI `db:migrate:tenants` still requires a working privileged
`TRIAL_MIGRATION_DATABASE_URL` matching the runtime database. Do not substitute
the runtime application role or grant it ownership when that operator connection
fails. Apply only approved migrations through a validated owner connection or the
connected Neon operator tools. No production database was accessed.

## Legal/profile field behavior

Companies have a code, legal/trade names, CIN, PAN, TAN, GSTIN, PF establishment
code, ESI code, registered address/country, logo, financial-year start month,
currency, date format, timezone, effective dates, legal-detail confirmation and
draft/active/inactive status.

Drafts require a code only. Activation requires actual legal name, address/country,
operating settings, confirmation and an Indian PAN where country is IN. Identifier
format validation is not legal verification or an external registration lookup.
No statutory applicability values or business registrations are fabricated.

All registration values are **write-only in ordinary records**. Lists, details,
exports and audit history do not return them. On edit, blank preserves an existing
registration; explicit removal sends NULL and requires a UI confirmation. The server
revalidates activation after merging saved state, so removing a required PAN from
an active Indian company fails.

Draft clones require a new unique uppercase code, copy only operating preferences
(FY month/currency/date format/timezone) and clear legal identity, registrations,
logo and legal confirmation. They are explicitly labeled drafts, not new verified
employers.

Effective dates must be valid ISO dates with end on/after start. New company-owned
masters use the shared `requireUsableCompany` helper, which checks tenant, active
status and validity on the current database date, taking a shared row lock. Status
and validity are separate: a configured active entity with future/expired dates
is not usable by that helper.

Legacy company links and tenant-wide uniqueness remain as documented in
[legal-entity boundaries](legal-entity-boundaries.md). This task does not implement
company-level user data scopes or map old records.

## Permissions and audit

The six actions are `view`, `create`, `edit`, `deactivate`, `import`, `export`.
Owner/admin/hr_admin retain explicit default access; employee, manager and payroll
roles do not gain access. Each service action checks capabilities again server-side.
Clone requires create+view; logo changes require edit+view; import requires
import+create+view; export requires export+view. A view denial denies all actions.

Tenant-scoped overrides live in `core_master_action_permissions`, keyed by tenant,
registered master key, current role and action. A trusted operator may set an
override; no HTTP endpoint lets a user grant their own permissions. The runtime
role can only SELECT this table. This is a narrow new-master permission overlay,
not a redesign of existing roles. A global role editor remains outside this task.

Each actual write inserts an event into append-only `core_master_audit` **in the
same tenant transaction**. This avoids committing a change before a second
control-plane database audit write can fail. Audit failure rolls back the change.
Events include actor, master, record, action, timestamp, changed field names and
safe before/after snapshots. Registration values, office address, storage object
paths and secrets are excluded. Registration replacements still list the field
as changed even if its presence flag remains true.

The runtime can SELECT/INSERT audit events, not UPDATE/DELETE them. The Company
details window shows per-record history (latest 100 events); no general Audit Log
Viewer or Import Center was added. A future general viewer must read these tenant
events as well as the older control-plane audit stream.

## Safe files

### Import and export

- CSV is strict UTF-8/RFC4180; XLSX is one worksheet. Input limit: 2 MB,
  500 non-header rows, 40 columns, 2,000 characters per cell.
- ZIP metadata and bounded sequential decompression are checked before XLSX XML
  parsing: at most 1,000 entries and 16 MB declared and actual total expanded size.
  Forged size declarations fail before the full-memory parser runs. Embedded objects/macros/external-link
  parts, formula cells, hyperlinks and spreadsheet errors are rejected.
- Headers must come from the template and include `code`. Logos cannot be
  imported. Dates are ISO; booleans are `true`/`false`; FY month is numeric.
- The preview returns row numbers, codes and validation messages, never
  submitted registration values. Preview is not authorization to commit a stale
  file: commit re-parses, revalidates and rechecks collisions under the same
  tenant/master write lock.
- Imports only create. Existing codes and duplicates within a file are errors;
  no rows commit if any row fails. They do not overwrite user edits.
- Exports apply current server filters/sort, not just the visible page, and
  explicitly reject over 10,000 matching rows rather than silently truncate.
  Registration columns are blank in export for privacy; this is not a full
  database backup. CSV/XLSX cells neutralize spreadsheet formula prefixes,
  including prefixes after whitespace.

### Logos

PNG, JPEG and simple SVG are accepted up to 2 MB, 4 megapixels and 4,000 pixels per
side. Decode failures, animations and dangerous SVG resources are rejected.
Accepted logos are rasterized to PNG with bounded dimensions and metadata removed.

Files use the existing private App Storage service, with server-generated tenant/
master/record/UUID object paths. No arbitrary URL/object-key field is accepted.
Reading requires the authenticated master view permission and record ownership;
the server streams PNG with private/no-store, nosniff and restrictive CSP headers.

The record is saved before a selected logo uploads. If the upload fails, the UI
explicitly says the record was saved and permits retry from Edit; it does not
pretend the logo succeeded or retry company creation. Replaced/removed old
objects remain private and inaccessible through the logo route; physical garbage
collection is intentionally left to the future retention/archive policy. Failed
metadata writes attempt cleanup of the just-uploaded object.

## Deactivation and seeding

The company dependency registry reports all mapped employees, departments,
designations and locations, with up to five examples per module. Any use blocks
deactivation, including historical/inactive links. It does not silently reassign
or delete those records. The company row is locked before checking.

Future masters register their own complete dependency queries and must validate
company usability in the same assignment transaction, not rely on the browser.
Existing master archive behavior was not changed.

The explicit **Create placeholder drafts** action runs only if the tenant has no
legal entity at all. Under a tenant/master lock it creates exactly two code-only
records: `PRIMARY_DRAFT`, `SUBSIDIARY_DRAFT`. Legal/trade names, registrations,
addresses and operating settings remain NULL. These are intended setup slots,
not an assertion about actual legal ownership or a stored parent/subsidiary
relationship. Real legal information and relationship confirmation are unresolved
until the administrator supplies them.

If any company exists, the entire seed skips. Repeated runs never overwrite any
field, delete a row or map an employee. Each inserted draft has its own audit
event. No automatic startup, migration or signup seed is introduced.

## Reuse contract for subsequent approved new screens

- Frontend: `MasterPage`/`MasterConfig` provide configurable fields, sections,
  columns, names/messages, permissions, dialogs and file controls. Company-specific
  wording/renderers live in the Company page config. The API client uses existing
  auth/CSRF helpers; do not bypass them.
- Backend: `master-registry.ts` is a **server-owned allowlist**, not a database
  table-name parameter. New definitions supply a fixed table, permitted fields,
  schema, search/sort columns, scope, dependency queries, clone policy and optional
  seed codes. Do not register a master merely because its name arrived via HTTP.
- New company-owned tables require forced tenant RLS, composite company foreign
  keys and database `UNIQUE(tenant_id,company_id,code)` constraints. Set scope to
  company and include a validated company UUID. The shared service checks company
  usability on inserts/updates.
- Reuse `masterCodeSchema`, `masterValidityFields`, `validateMasterValidity` and
  complete merged-state validation. Extend type conversions/import checks for any
  genuinely new field types; do not accept arbitrary formulas, SQL or table names.
- A new definition's sensitive values must be excluded from normal responses and
  audit snapshots and must never be reintroduced through export.
- Provisioning now requires 26 tenant tables with forced RLS/policies and records
  schema version 014 for future successful provisioning. No existing tenant
  lifecycle, login, billing or payroll transitions were changed by this task.
- No old page was migrated to the new abstraction.

## Storage map

```mermaid
erDiagram
    core_legal_entities ||..o{ core_master_audit : "logical company audit"
    core_legal_entities {
        uuid tenant_id PK
        uuid id PK
        text code "Unique with tenant_id"
        text status
        text logo_object_key "Private, never returned"
    }
    core_master_audit {
        uuid tenant_id PK
        uuid id PK
        text master_key
        uuid record_id "Logical reference, not a foreign key"
        uuid actor_user_id
        text action
        text_array changed_fields
        jsonb before_value "Redacted"
        jsonb after_value "Redacted"
    }
    core_master_action_permissions {
        uuid tenant_id PK
        text master_key PK
        text role_code PK
        text action PK
        boolean allowed
    }
```

The audit relation is deliberately logical/polymorphic and tenant-scoped, not a
foreign key to one master table. Actor accounts remain in the existing separate
control-plane database. All three tenant tables have forced RLS.

## Verification

```sh
npm run db:test:master-controls --workspace=@workspace/platform-api
npm run db:test:legal-entities --workspace=@workspace/platform-api
npm test --workspace=@workspace/platform-api
npm run build --workspace=@workspace/platform-api
npm run build --workspace=@workspace/platform-web
npm exec --workspace=@workspace/platform-web -- playwright test tests/company-master.spec.ts
```

Database write tests create an isolated local Unix-socket PostgreSQL cluster and
synthetic data. Their storage adapter is an in-memory test double; the application
itself uses the unchanged private App Storage service. Browser checks intercept
API calls with synthetic fixtures and exercise desktop/mobile presentation,
forms, permission controls, imports, dependencies, keyboard focus and downloads.
They are not evidence of a live signed-in trial create/edit session. No business
record was created just to test the connected trial database.

A separate authenticated smoke check used the real development proxy and verified
the settled empty list, blank create form, Escape dismissal, CSV/XLSX downloads
and desktop/mobile layouts without horizontal overflow. No business record was
written. The live app still contains zero legal entities until an administrator
adds one or explicitly creates the placeholder drafts.

The existing development PostgreSQL SSL-mode deprecation and preview Vite
websocket reconnect warnings remain in environment logs; they were not suppressed
or addressed by changing credentials. Company pages and templates loaded normally.

API regression suite: 105 passing tests. Desktop/mobile company browser suite:
28 passing checks. Isolated company-control suite: 9 passing
groups, including repeated seed/migration, no overwrites, tenant/action denial,
audit rollback/redaction, collisions/concurrent imports, file handling and in-use
deactivation. The separate legal-boundary integration suite passed all 9 groups.

Existing portal regressions covered all 64 desktop/mobile scenarios across the
initial run and a targeted continuation after the shell time limit. Two assertions
initially matched both a success banner and a transient loading status. Only those
test selectors were narrowed to the intended message; both scenarios then passed
on both devices. Existing forms, workflows, login, billing and payroll behavior
were not modified to satisfy the tests.
