# Work Locations and Reporting Types

This is an additive Core HRMS extension. It does not change the existing
`core_employees.manager_id` primary-manager link or its approval behavior.

## Screens

- **Master Data → Work Locations** (`/platform/locations`): company-scoped location
  list, create/edit/archive, source-linked city catalogue preview and insert-only
  seed. Unknown addresses, postal codes, coordinates, contacts, weekly-off
  patterns and holiday calendars are left blank.
- **Master Data → Reporting Types** (`/platform/masters/reporting-types`): the
  reusable master list controls, with five starter types.
- **Reporting Structure → Additional reporting relationships**: dated
  same-company Functional Manager, Dotted-line Manager, HR Business Partner and
  Mentor relationships, separately from the primary-manager tree.
- **Employee Master → Assignments → Company**: optional company assignment for
  an employee. Existing unassigned employees remain unassigned until an
  authorised user assigns them. Once assigned, the employee cannot be moved to
  another company through the normal profile form.

## Location reference data and sources

These entries establish ten city-level placeholders, not verified premises.
Only the Delhi row is marked as a head office, following the requested default
for the catalogue; the actual office address and company details must be entered
by an administrator.

| City | State | GST state code | PT default | State reference |
| --- | --- | ---: | --- | --- |
| New Delhi | Delhi | 07 | No | [Delhi Government](https://delhi.gov.in/) |
| Mumbai | Maharashtra | 27 | Yes | [Maharashtra Profession Tax](https://mahagst.gov.in/en/profession-tax) |
| Bengaluru | Karnataka | 29 | Yes | [Karnataka Profession Tax](https://ptax.karnataka.gov.in/) |
| Hyderabad | Telangana | 36 | Yes | [Telangana Profession Tax](https://ptax.tgct.gov.in/Profession_Tax?v=1.0) |
| Chennai | Tamil Nadu | 33 | Yes | [Tamil Nadu Commercial Taxes](https://ctd.tn.gov.in/) |
| Pune | Maharashtra | 27 | Yes | [Maharashtra Profession Tax](https://mahagst.gov.in/en/profession-tax) |
| Kolkata | West Bengal | 19 | Yes | [West Bengal Profession Tax](https://professiontax.wb.gov.in/) |
| Ahmedabad | Gujarat | 24 | Yes | [Gujarat Commercial Taxes](https://commercialtax.gujarat.gov.in/) |
| Gurugram | Haryana | 06 | No | [Haryana Taxation](https://haryanatax.gov.in/) |
| Noida | Uttar Pradesh | 09 | No | [Uttar Pradesh Commercial Tax](https://comtax.up.nic.in/) |

The GST state-code reference is the [CBIC GST portal](https://cbic-gst.gov.in/).
The code and profession-tax values are editable reference defaults. They do not
configure payroll deductions, establish tax registration, or determine an
employee's statutory liability. Before using them operationally, the company
must verify current jurisdictional requirements with its tax adviser and the
relevant state authority. Applicability can depend on the establishment and
employee circumstances, not city name alone.

## Reporting types

The catalogue seeds these distinct codes without overwriting later edits:

- `PRIMARY_MANAGER` — visible as a reference type, but unavailable for typed
  links; the primary manager remains on Employee Master.
- `FUNCTIONAL_MANAGER`
- `DOTTED_LINE_MANAGER`
- `HR_BUSINESS_PARTNER`
- `MENTOR`

Typed relationships must use an active employee, manager and reporting type
belonging to the same company and tenant. Effective dates are checked against
the type's effective dates. A relationship cannot be self-referential or create
a reporting cycle across the primary-manager and typed-link graph. Archive is
reversible and preserves the original row.

## Data shape

```text
core_legal_entities 1 ── * core_locations
core_legal_entities 1 ── * core_reporting_types
core_legal_entities 1 ── * core_employee_reporting_relationships
core_employees      1 ── * core_employee_reporting_relationships (employee)
core_employees      1 ── * core_employee_reporting_relationships (manager)
core_reporting_types 1 ── * core_employee_reporting_relationships

core_employees.manager_id remains the separate primary-manager relationship.
```

## Verification

Run the isolated PostgreSQL suite from the repository root:

```sh
npm run db:test:locations-reporting --workspace=@workspace/platform-api
```

It exercises migration idempotency, seed preview/commit/rerun, preservation of
user edits, tenant/company scoping, permissions, soft archive, audit events,
reporting cycles and unchanged primary-manager links. It uses disposable local
PostgreSQL; it does not contact the shared trial database.

Migration 018 was applied to the shared trial database after explicit approval on
19 November 2026 (Asia/Kolkata). It added schema and runtime grants only; it did
not seed locations or reporting types. Catalogue preview/commit remains a
separate, explicit operation.
