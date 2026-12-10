# Organisation reference masters

## Screens and scope

Under **Master Data**, management roles (owner/admin/hr_admin) can open:

| Screen | Route | Optional explicit catalogue top-up |
| --- | --- | --- |
| Business units / divisions | `/platform/masters/business-units` | 5 named units |
| Job families | `/platform/masters/job-families` | 13 families |
| Grades | `/platform/masters/grades` | G1–G12 |
| Bands | `/platform/masters/bands` | 13 names, Trainee through CXO |

All four reuse native list/search/filter/sort/pagination, view/create/edit,
clone-as-draft, dependency checks, soft deactivate/reactivate, CSV/XLSX
template/preview/atomic import/export, per-record audit and action permissions.
The existing Companies screen and protected HRMS flows remain in place.

Each record requires one active, currently valid company in the same tenant.
Company ownership is immutable, even in a draft. Codes and normalized names are
unique **within that company**; different companies may reuse them. Existing
legacy department/designation/location identifier uniqueness is not changed.
Lists can show all companies or one company; exports honor the same filters.
The metadata `validation_date` comes from PostgreSQL `CURRENT_DATE`, so a browser
in another timezone does not offer a company the API would reject around midnight.

Grade and Band are deliberately separate concepts, not an assumed paired
hierarchy. Both can optionally configure level, annual min/max CTC (INR), notice
days, probation months, leave entitlement group label, travel class, laptop
eligibility and mediclaim amount. **All start NULL**. In particular, NULL laptop
eligibility is not false. Numbers are nonnegative; money has at most two decimal
places; min CTC cannot exceed max CTC. Effective end cannot precede start.

The optional leave group is only an unresolved reference label. There is no
fabricated policy-group table, assigned membership, leave entitlement, salary
calculation or benefit calculation. Employee/department/designation dropdown
wiring belongs to subsequent Phase 1 work.

## Shared database approval

Migration **015_hrms_organisation_references was applied to the shared trial
database after explicit approval on 19 November 2026 (Asia/Kolkata)**. It added
four forced-RLS tables and an append-only seed-claim table, with narrow runtime
grants in the same transaction through the connected Neon operator. Endpoint,
branch and database were matched to the runtime target before writing.

Post-application verification confirmed all five forced-RLS tables and tenant
policies, the restricted non-owner runtime role and exact required privileges.
The existing employee's complete data fingerprint matched before/after.
There remained one employee, zero companies and zero new catalogue/claim records.
No legacy records or employee-company links were changed. Provisioning readiness
now checks the five additional tables; existing tenant metadata is not rewritten.
Other environments still show the pending-migration notice until migrated.

For another environment, obtain explicit approval and apply the migration and narrow grants together
using a validated operator connection matching the trial endpoint/database.
Do not elevate the runtime role. The local migration command remains
`npm run db:migrate:tenants --workspace=@workspace/platform-api`, requiring a
working privileged `TRIAL_MIGRATION_DATABASE_URL`; the saved operator URL was
previously refused. The connected Neon operator path can apply approved SQL
without replacing credentials. Do not split dollar-quoted blocks on semicolons.

Required runtime grants:

- Four reference tables: SELECT, INSERT, UPDATE; no DELETE.
- `core_master_seed_claims`: SELECT, INSERT; no UPDATE/DELETE.
- Existing audit SELECT/INSERT and permissions SELECT-only remain unchanged.

## Seed and import instructions

Nothing runs on startup, signup or migration. First create and validate a real
legal entity in Companies; **do not invent legal registrations to bypass the
activation gate**. Then open a new master, choose **Top up from catalogue**,
select the company and explicitly confirm. The HTTP operation is
`POST /platform/api/v1/hrms/masters/{key}/seed-catalogue`
with JSON `{"company_id":"<actual-company-uuid>"}`.

Missing catalogue rows are inserted as active **references**, not configured pay
or benefits. Existing matches by uppercase code or normalized case-insensitive
name remain byte-for-byte untouched. A separate append-only seed claim records
the match, so editing *both* code and name later does not recreate the original
seed. A repeated seed returns created/matched/skipped counts and creates nothing.
It does not reactivate inactive records. Concurrent seeds serialize safely.
Manual create and clones default to draft; clones need new code **and name**.

Imports require a selected usable company. Blank `company_id` cells are filled
from that selection; another company in any row is an error. Changing company
clears the UI preview. Both preview and commit validate ownership, types, dates,
code/name collisions and all rows. Any error prevents every insert. Imports are
create-only and never overwrite. Templates can download before selecting company.
All existing file safety limits and formula neutralization continue to apply.
See [shared master controls](company-master-controls.md).

## Relationships

```mermaid
erDiagram
  CORE_LEGAL_ENTITIES ||--o{ CORE_BUSINESS_UNITS : owns
  CORE_LEGAL_ENTITIES ||--o{ CORE_JOB_FAMILIES : owns
  CORE_LEGAL_ENTITIES ||--o{ CORE_GRADES : owns
  CORE_LEGAL_ENTITIES ||--o{ CORE_BANDS : owns
  CORE_LEGAL_ENTITIES ||--o{ CORE_MASTER_SEED_CLAIMS : scopes
```

Foreign keys include tenant and company. Seed claims record logical master/record
identity, not a false FK to one arbitrary table. All actual writes and audit
events commit atomically in the tenant database. Company dependency reports
include these four tables and block deactivation when records use the company.
No new incoming dependencies are invented before later wiring exists.

## Verification

```bash
npm run build --workspace=@workspace/platform-api
npm test --workspace=@workspace/platform-api
npm run db:test:organisation-references --workspace=@workspace/platform-api
npm run db:test:master-controls --workspace=@workspace/platform-api
npm run db:test:legal-entities --workspace=@workspace/platform-api
npm run build --workspace=@workspace/platform-web
npm exec --workspace=@workspace/platform-web -- playwright test organisation-reference.spec.ts --workers=2
npm exec --workspace=@workspace/platform-web -- playwright test company-master.spec.ts --workers=2
```

Database checks use an isolated temporary PostgreSQL cluster, replay migration
015 twice, enforce the restricted runtime role and never contact shared databases.
Browser fixtures cover all four routes, full company pagination, NULL/tri-state
forms, clone, seed confirmation on nonempty lists, import context invalidation,
permissions, pending states, empty-company guidance, keyboard and mobile layout.
They intercept API calls; they are not proof of shared-database writes.

Results before shared approval: both builds passed; 109 API unit tests passed;
8 organisation-reference, 9 company-control and 9 legal-boundary PostgreSQL groups
passed. All 28 new desktop/mobile browser cases passed, and the 28 existing Company
cases passed across an initial run and its six-case mobile continuation (the
combined first run reached the shell timeout after 48 successful cases).

After shared application, authenticated live-browser checks verified all four
masters reported ready, returned empty lists, showed real no-company guidance,
disabled catalogue top-up and had no horizontal overflow on desktop/mobile.
No master business records were created by these checks. Create/edit/import
mutations were verified in isolated PostgreSQL and browser fixtures, not by adding
synthetic data to the shared database. Screenshots are under the ignored
`generated-artifacts/organisation-reference/` directory.

The separate unauthenticated screenshot tool renders sign-in as intended.
Existing PostgreSQL SSL-mode deprecation and marketing HMR reconnect warnings are
not represented as newly fixed console warnings.
