# Company Setup Data-Driven Audit

## Scope and existing data sources

The 13-step flow is rendered by `apps/platform-web/src/pages/company-setup/page.tsx`. Step forms are grouped in `steps-company.tsx`, `steps-payroll.tsx`, `steps-compliance.tsx`, and `steps-golive.tsx`. The flow order, labels, and completion predicates are code-defined.

Company setup preferences are currently stored as step-keyed JSON in `core_company_setup_settings` (migration 041). Company and location identity fields use the existing legal-entity and location records. The setup API accepts arbitrary step JSON after structural validation; it does not validate most business choices against option masters.

Existing reusable data sources include:

- Countries, states, and cities: `core_hr_countries`, `core_hr_states`, and `core_hr_cities`, served by the reference-master API. Company Details and the Locations add form use these masters.
- Locations and registration identifiers: existing Core location/company records plus the `locations` setup JSON for per-location fields not yet normalized.
- Holiday calendars: `core_holiday_calendars`, `core_holiday_calendar_locations`, and `core_holidays`, served by Work Schedule. Company Setup already loads calendar options from this master.
- Pay groups, components, and periods: payroll setup tables and APIs. Component details were extended by migration 042. Component records are tenant-scoped; migration 045 adds reimbursement as a supported component category.
- PF and ESI rules: `core_statutory_contribution_rules`, with effective dates and overlap checks. Company Setup uses a date-valid endpoint rather than an unqualified current-rule lookup.
- Professional Tax, LWF, income tax, bonus, gratuity, loans/advances, payment modes, and tax-declaration records: the existing `core_payroll_configuration_masters` and slab tables (migration 029), with state/regime and effective-date fields. The PT/LWF step continues to use these masters for state slabs and uses the shared options catalogue for cadence choices.
- Company setup step preferences: one JSON document per tenant and step. These values are not yet general-purpose option masters and most are not consumed by payroll calculations.

## Audit findings

| screen | field | current source (hardcoded/DB/enum) | proposed master or setting | who edits it (system, company admin, per-location) | needs effective dating (yes/no) |
|---|---|---|---|---|---|
| Details | Entity type, industry, employee bands, contract-worker bands, establishment type | Hardcoded option arrays; selected values saved in step JSON | System option masters for entity/industry/establishment; company setting for employee and contract-worker bands if these remain ranges | System for catalogues; company admin for bands/settings | No |
| Details | Pay practices and labels added to setup | Hardcoded chip list and label map; selected values saved in step JSON | System pay-practice master with a stable code and setup-step mapping | System | No |
| Details | Country, state, city | DB-backed country/state/city reference masters; city/state options are filtered by parent | Reuse reference masters; replace free-text state/city on the Locations add form as well | System-maintained geography, read-only to company admins | No |
| Details | Payroll history, last month paid, first pay run, financial year | Payroll-history options are hardcoded; month list is generated around the current date; FY is derived in code | System option for history choice; generated month options from a date service and tenant financial-year setting | System for choices; company admin for the selected month | No |
| Tax details | Deductor category and responsible-person address | Hardcoded option arrays; settings stored as step JSON | System option masters; selected values remain tenant settings | System for categories; company admin for selection | No |
| Tax details | Default tax regime, TDS distribution, missing-PAN action | Hardcoded option arrays; settings stored as step JSON | Tax-regime and TDS-policy system options; tenant settings select the policy | System for permitted policies; company admin for defaults | No |
| Tax details | Deposit deadline, tax year, PAN/TAN formats | Tax due date is not configured from an unverified calendar; FY is derived and identifier formats use validation rules | Keep deadlines unavailable until verified calendar data is configured; retain shared identifier validation | System | Yes for deadlines; no for identifier formats |
| Locations | Location, address, registration identifiers | Location/company DB fields plus per-location JSON; new location state/city now use geography masters | Reuse location master and retain registration values without adding a duplicate location table | Company admin per location | No |
| Locations | Minimum-wage zone and skill | Wage zones and skills reference active minimum-wage and skill masters; existing location assignments remain in saved settings | Reuse state and skill masters; minimum-wage rate records reference their IDs | Company admin maintains rates and location assignments | Yes |
| Locations | Holiday calendar | DB-backed calendar list; location assignments use Work Schedule API | Reuse holiday calendar and location-assignment masters | Company admin per location | Yes by calendar year |
| Pay cycle | Work days and alternate-week pattern | Weekday array and alternate-week choice are hardcoded; selected values are saved in step JSON | Work-week/weekly-off policy master, optionally assigned by location or shift | Company admin; per-location/shift assignments | No |
| Pay cycle | Per-day salary basis | Hardcoded choice cards | System calculation-type master | System | No |
| Pay cycle | Pay period, input lock, pay day, holiday adjustment | Pay period has one hardcoded option; lock and pay-day choices are hardcoded; period row is created in Payroll | Pay-period, input-lock, pay-day, and holiday-adjustment system option masters; reuse payroll-period records | System for options; company admin for policy | No for option catalogues; yes for payroll periods |
| Pay cycle | First pay run and processing rules | Month options are generated in the UI; processing rules are hardcoded checkboxes saved as JSON | Generated month choices; tenant pay-cycle settings with server-side validation and named policy options | Company admin | No |
| Components | Component categories and calculation labels | Tenant component master backs existing rows and flags; migration 045 extends the server enum and table constraint for reimbursement | Extend/reuse pay-component master for all categories; keep seeded entries idempotent and editable | Company admin for tenant components; system for calculation-type catalogue | No; component effective-from already exists |
| Components | Wages, PF, ESI, bonus, gratuity, tax, proration flags | Component fields are DB-backed; several classifications are seeded in code; some flags can be unset | Reuse pay-component fields, define editable rule options, and enforce the 50% wage check against the selected salary template | Company admin; system owns the rule definition | No; component changes already have effective-from |
| PF | Establishment type, employee/employer wage basis, pension and filing choices | Hardcoded select, radio, and checkbox lists; settings stored as JSON | System policy-option masters; tenant PF settings reference options; reuse effective-dated PF contribution rules | System for allowed options; company admin for policy choices | Yes for statutory rates/rules |
| PF | Registration code, coverage date, per-location file code | Company registration fields and location/setup values; test estimate reads effective PF rule | Reuse statutory-registration records mapped to company/location and effective PF rule | Company admin per company/location | Yes for coverage and PF rule |
| ESI | Applicability threshold, disability ceiling, contribution-period months, filing choices | Hardcoded options, month labels, default amount, and checkbox policies; settings stored as JSON | System coverage and filing option masters; ESI rule/period master; company settings select policies | System for statutory options; company admin for configuration | Yes for rates, ceiling, coverage periods |
| ESI | Employer code, coverage date, location branch and dispensary | Company registration field and per-location JSON; rate display uses effective ESI rule | Reuse statutory-registration and location masters; preserve registration values | Company admin per company/location | Yes for coverage/rule periods |
| PT and LWF | Deduction/return frequencies and deduction months | Hardcoded select lists saved in step JSON | Reuse state-specific PT/LWF rule masters for cadence and contribution months; remove duplicate choices from setup JSON | System maintains statutory possibilities; company admin selects applicable rule | Yes |
| PT and LWF | State registrations, PT slabs and LWF amounts | State/location DB records; PT/LWF master records and slabs are DB-backed and effective-dated | Reuse location registration data and payroll configuration masters; keep one authoritative state rule | Company admin per location; company admin maintains tenant rules | Yes |
| Minimum wages | State, zone, skill, Basic/VDA, and effective dates | New rates use the tenant-scoped effective-dated minimum-wage master; legacy JSON rows remain visible and inactive pending review | New minimum-wage rate master references active state and skill IDs; verified source required before activation | Company admin maintains rates and location assignment | Yes |
| Minimum wages | Coverage, wage comparison, below-rate action, proration and VDA/overtime behavior | Hardcoded choices/checklists; statutory amounts are manually typed into JSON | System rule-option masters plus tenant minimum-wage settings; validate the chosen action on the server | System for permitted policies; company admin for selection | Yes for statutory rate rules |
| Bonus and gratuity | Eligibility, rates, thresholds, wage basis, payment frequency, funding, tax limit, formula inputs | Numeric defaults, formula constants, select lists, and validation are in the UI; saved as step JSON | Reuse bonus/gratuity payroll configuration masters and slabs; store company applicability separately; move formulas/limits to effective-dated rules | System supplies verified rule sets; company admin configures applicability | Yes |
| Portal | Default regime, declaration opening, reminders, declaration sections, portal toggles | Hardcoded options/sections and settings saved as step JSON | System declaration-section and timing option masters; tenant portal settings reference selected options | System for available sections; company admin for settings | No |
| Employees | Import/entry methods and required assignments | Static cards and checkbox list; shift, calendar, leave and salary references exist elsewhere | Reuse employee import, shift, holiday-calendar, leave-policy, salary-template and identifier masters; make requirements tenant settings | Company admin; assignments can be per employee/location | No |
| YTD import | Source, upload template columns, reconciliation headings | Source and headings are hardcoded; upload controls are disabled; progress is placeholder content | Tenant import-source and column-mapping masters; generated template from the selected mapping | Company admin | No |
| All steps | Step order, labels, group membership, completion checks | The 13-step flow remains code-defined; completion requires persisted step validation plus required saved masters/settings | Keep flow system-owned; record server validation and derive readiness from setup state and active minimum-wage master counts | System | No |

## Proposed schema and API design

1. Reuse existing domain tables for geography, locations, holiday calendars, payroll periods, pay components, and statutory configuration. Migration 045 adds reimbursement to the existing component master.
2. Migration 044 adds the shared system/tenant option catalogue. It has stable IDs and master keys, system rows are read-only, tenant writes are RLS-scoped, and writes are audited.
3. Keep simple selections in `core_company_setup_settings`. Migration 047 adds `core_minimum_wage_rates` because wage rates need state/skill references, effective dates, status, source verification, and safe deactivation.
4. Active minimum-wage rates require a verified source and non-overlapping state/zone/skill periods. PF/ESI continues to use its existing effective-dated rule table and overlap checks. No rates, thresholds, or deadlines are seeded as verified values.
5. `/hrms/company-setup/options` loads the catalogue, with generated month choices from a date range. Tenant option create/update/deactivate APIs enforce company-admin roles, RLS, audit writes, and dependency-safe deactivation.
6. Server validation covers pay-cycle consistency, location and state requirements, selected salary-template wage composition, minimum-wage overlap and effective-date lookup, and PF/ESI effective-date lookup.
7. Migration 044 maps known legacy choice labels to option IDs without dropping columns. Unmatched values remain visible. Legacy minimum-wage JSON rows are retained and shown as inactive for manual review; they are not promoted to active rates.

## Risks and constraints

- Existing option sources spanned domain tables, enums, and JSON step settings; migrations preserve existing columns and values.
- Statutory values and dates need current, verified sources before activation. The minimum-wage master enforces an explicit verified-source step; the tax due date remains unavailable.
- Several setup choices remain saved preferences rather than live payroll behavior. The 50% wage-composition check and other server validations do not constitute full payroll calculation or filing behavior.

## Final schema decisions and retained fixed behavior

- The existing 13-step flow, step labels, and step order remain system-owned. Migration 046 adds `validated_at`; the UI combines successful server validation with required setup records and active minimum-wage rates.
- Migration 044 seeds neutral option labels only. Saved master-backed choices use IDs; legacy string values that do not match a catalogue row stay visible and are not silently discarded.
- Month choices are generated by the API. Geography, holidays, payroll periods, payroll components, PF/ESI rules, PT/LWF slabs, and other payroll configuration continue to use their existing masters.
- Migration 047 stores new minimum-wage rates by tenant, state, zone, skill, effective dates, status, verification flag, and source reference. Rates remain drafts until an authorized company admin explicitly verifies a cited source. Effective lookup is date-valid, and overlapping active periods are rejected.
- Existing minimum-wage JSON values stay in place and display as legacy/inactive until manually reviewed and re-entered. No automatic rate conversion can safely verify a source.
- System options include user-selectable pay-cycle dates and payroll calculation bases. These are configuration choices, not statutory deadlines or seeded rate assumptions. The 50% excluded-wage validation is retained because the approved task explicitly requires it.
- Bonus, gratuity, PF, ESI, and tax amounts remain unset by default; preview cards do not calculate statutory estimates without verified policy data. Tax deposit deadlines show an unavailable state until a verified calendar exists.
- YTD file upload and reconciliation remain clearly unavailable. This task adds data-backed source choices but does not implement upload processing.
- No production database was migrated. The tenant migration runner applies versions 044–047 through the normal reviewed migration process.

## Verification

API and web TypeScript checks passed. Focused API tests cover tenant scoping and roles, option loading and ID validation, legacy-preserving migration behavior, effective-date lookups and overlaps, minimum-wage verification, pay-component reimbursement, and migration registration. Production data and schema were not changed.
