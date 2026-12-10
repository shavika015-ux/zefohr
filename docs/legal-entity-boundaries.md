# Legal entities: Phase 1 foundation

## Foundation delivery and application status

**Status update — 19 November 2026 (Asia/Kolkata):** the user subsequently approved
applying migrations 013/014 during Company Master implementation. They were
applied and the existing employee's data remained unchanged. No seeds or mappings
ran. See [Company Master controls](company-master-controls.md) for current delivery
and operator details. The preview below is the original pre-approval snapshot.

At foundation delivery, the schema and validation were implemented but **the
connected shared trial database had not been migrated.** No existing employee had been assigned to a
company, no company seed was executed, and no application screen or existing
employee/master API contract was changed.

Migration: `013_hrms_legal_entity_boundaries`.

Read-only preview of the connected trial tenant on 18 November 2026:

| Item | Existing rows | Company-assigned rows |
|---|---:|---:|
| Employees | 1 | 0 |
| Departments | 0 | 0 |
| Designations | 0 | 0 |
| Work locations | 0 | 0 |
| Legal entities | 0 | Not applicable |

Proposed legacy assignments: **none**. Company seed writes: **zero**.
Schema changes proposed: one new legal-entity table, nullable company links on four
existing tables, supporting indexes and foreign keys, and forced RLS for the new
table. No old columns, constraints, tables or routes are dropped or renamed.

The preview command computes a SHA-256 of the actual migration file so an operator
can match the reviewed proposal to the exact SQL before applying it.

## Ownership and security contract

- **Account:** existing billing/account ownership in the control plane, unchanged.
- **Tenant:** existing HR workspace and data-security boundary, unchanged.
- **Company:** one legal employer/entity inside one tenant. Multiple companies
  belong to a tenant; they are not new tenants and do not inherit account ownership.
- Legal entities live in the tenant database. No cross-database foreign key to
  control-plane `tenants` or `users` is introduced. Existing trusted tenant routing
  and tenant RLS remain the authority.
- Every company reference includes `tenant_id`; an entity in a different tenant
  cannot be referenced, even if its ID is known.
- These changes enforce **relationship integrity**, not per-company user access.
  They do not introduce company-level authorization, a company switcher or a new
  role system. Existing authorized HR users retain their current tenant-wide access.
- Future API handlers must obtain the tenant from the verified session, validate
  complete merged company state, and check company/action access server-side.
  A client-provided `company_id` is never proof of authorization.

## Data model

`core_legal_entities`:

| Area | Fields / rules |
|---|---|
| Identity | `tenant_id`, `id`, uppercase `code`, optional `legal_name`, `trade_name` |
| Registrations | nullable `cin`, `pan`, `tan`, `gstin`, `pf_establishment_code`, `esi_code` |
| Registered office | nullable `registered_address`, `registered_country_code` |
| Logo | nullable `logo_object_key`; a storage object key, not an arbitrary remote URL |
| Operating settings | nullable `financial_year_start_month`, `currency_code`, `date_format`, `timezone` |
| Readiness | `legal_details_confirmed=false`, `status='draft'` by default |
| Active flag | generated `is_active`, true exactly when `status='active'`; clients cannot set it independently |
| Validity | optional `effective_from`, `effective_to`; end cannot precede start |
| Record metadata | `created_at`, `updated_at` |

The company code is unique within the tenant: `(tenant_id, code)`. A company is
itself a member of the tenant namespace; future company-owned masters use
`(tenant_id, company_id, code)` uniqueness.

Nullable `company_id` is added only to:

- `core_departments`
- `core_designations`
- `core_locations`
- `core_employees`

No mapping is inferred from an account name, employee email, address, manager,
location, brand name or an operator's tenant ownership. Operational records such as
attendance, employee documents and payroll are not rewritten; company semantics
for them remain later integration work.

### Referential structure

```text
Tenant boundary (existing routing and RLS)
  └── Legal entity [tenant_id, id]
       ├── Department [tenant_id, company_id, id]
       │    └── parent department: same tenant and company when assigned
       ├── Designation [tenant_id, company_id, id]
       ├── Work location [tenant_id, company_id, id]
       └── Employee [tenant_id, company_id, id]
            ├── department / designation / location: same company when assigned
            └── manager employee: same company when assigned
```

### Legacy and assigned relationships

`company_id=NULL` means **unassigned**, not global/shared ownership or access to all
companies. All old records stay unassigned after migration.

Existing tenant-level foreign keys remain. Additional composite foreign keys use
`MATCH SIMPLE`:

1. An unassigned source retains its existing tenant-valid relationships.
2. Once a source is assigned to a company, each non-null linked target must also
   be assigned to that same company.
3. An assigned employee cannot reference an unassigned department/designation/
   location/manager. Mapping must include these linked records first or in the
   same approved transaction.
4. Reassigning or unassigning a referenced target cannot silently create a
   cross-company relationship; PostgreSQL rejects the change.
5. New foreign keys are deferrable, initially immediate. An explicitly reviewed
   graph-mapping transaction can defer them until all related records are mapped.
   The integration test demonstrates this with disposable fixtures only.

This uses database foreign keys rather than application-only checks, so direct
SQL and concurrent writes cannot bypass relationship consistency. An unknown
company on a legacy source remains deliberately permitted; future company-scoped
screens must distinguish these rows instead of assuming they are company-owned.

### Existing unique constraints remain stricter

The original tenant-wide uniqueness of department codes, designation names,
location names and employee codes is retained. In particular, the same department
or employee code **cannot yet be reused in another company in the same tenant**.

The new composite identity indexes support company-aware references; they do not
weaken those old unique constraints. Supporting repeated legacy codes per company
would need a separate reviewed compatibility migration and route/form handling.
Do not silently drop the existing constraints in a later seed or generic CRUD
implementation.

## Drafts and activation

Drafts may have only a code. Missing legal data is stored as NULL, never invented.
No company or subsidiary is created automatically by this migration.

Activation requires:

- a legal name and registered address/country;
- financial-year start month, currency, date format and timezone;
- an explicit confirmation that legal details/applicability have been reviewed;
- a company PAN for an Indian entity, as a product readiness requirement.

The database enforces the required-state gate and identifier/date formats.
The shared Zod complete-state contract also validates the IANA timezone. Identifier
shape validation is **not** a government registration lookup, GST checksum check
or legal compliance certification.

CIN, GSTIN, TAN, PF and ESI applicability varies. Their absence is not replaced by
fictional identifiers; the future company-management workflow must collect
applicability and confirmation before operational use. A confirmation flag records
an operator's assertion, not external verification. Future PATCH handlers must
merge with saved state and validate it, so clearing required data on an active
entity is rejected.

Company logos still require tenant ownership, file-type/size validation and secure
upload/read handling in the company UI task. A syntactically valid object key is
not authorization to read another tenant's asset.

## Safe future company seeds

This task defines the policy but performs no seeding:

1. Count actual legal entities for the selected tenant in a locked transaction.
2. If any legal entity exists, skip the draft company seed batch entirely.
3. If none exists and seeding has been approved, the future company seed may
   offer two draft slots for the requested company/subsidiary setup.
4. Do not populate legal/trade names, registrations, office details or benefits
   from assumptions. Do not infer a parent/subsidiary relationship. Actual legal
   names, ownership and relationship confirmation are still required.
5. Do not automatically assign employees or existing masters to either slot.
6. Reruns must insert only genuinely missing approved records, match codes and
   existing names where applicable, and never overwrite user-edited values.

The Company Master task owns the real draft-seed operation and UI. A default
financial year, currency or timezone displayed as a suggestion must not be treated
as confirmed legal-company configuration.

## Preview, test and approval

Read-only preview using the restricted trial connection:

```sh
npm run db:preview:legal-entities --workspace=@workspace/platform-api -- --tenant-id <tenant-uuid>
```

This command starts a read-only repeatable-read transaction, establishes tenant
context, and prints only aggregate counts, schema presence, a migration hash,
the no-mapping proposal and seed policy. It never prints employee details,
registration values, connection strings or credentials. It neither applies a
migration nor creates any company.

The preview reads the database selected by `TRIAL_DATABASE_URL`; it is an operator
CLI, not an authenticated HTTP endpoint, and must not be exposed publicly.

Isolated PostgreSQL verification:

```sh
npm run db:test:legal-entities --workspace=@workspace/platform-api
npm test --workspace=@workspace/platform-api
npm run typecheck --workspace=@workspace/platform-api
```

The integration command requires PostgreSQL server tools and `pgcrypto`. It creates
a disposable local cluster in a private temporary directory, listens only on a
Unix socket (no TCP), uses synthetic records and a non-owner runtime role, and
stops/removes the cluster afterward. It does not read or use any external database
credentials. Missing local server tools cause a clear failure rather than falling
back to the shared database.

It verifies migration repeatability and full legacy employee preservation, zero
automatic seeds/mappings, forced tenant RLS, runtime privilege separation, draft
and activation rules, duplicate codes, same-company links, rejection of
cross-tenant/cross-company links, protection against unsafe target remapping,
retained old uniqueness and an explicitly deferred graph-mapping transaction.

### Shared migration approval checkpoint

**Do not run the tenant migration command on the shared database until the user
has reviewed this preview and explicitly approved applying it.**

After approval, the existing operator migration runner will apply the SQL and
grant the restricted runtime role SELECT/INSERT/UPDATE on legal entities, explicitly
revoking DELETE. Runtime roles must remain non-owner/non-superuser without RLS
bypass or elevated role/database privileges. No runtime/startup auto-migration is
introduced.

This external Neon schema is managed by the project's migration workflow, not by
publishing the website. Fresh provisioning metadata remains at the previously
verified schema until the shared migration and its runtime checks are explicitly
completed; the next company integration task must reconcile that version before
requiring the new schema.

Any later actual legacy mapping or company seed needs its own counts/target
preview and approval; approval of the schema alone does not approve legal
assignments or seed content.

## Explicitly unchanged

Company management UI, subsequent organisation masters, Employee Master forms
and request payloads, Login, Subscription, Payment history, account ownership,
authentication and payroll run preparation/review/approval/locking logic.

No production schema or data was accessed. Approval is still needed for any
shared trial schema application.
