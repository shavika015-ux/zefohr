import assert from "node:assert/strict";
import test from "node:test";
import { legalEntityCodeSchema, legalEntitySchema } from "./legal-entity.schema.js";
import { employeeCreateSchema } from "./core.schema.js";
import { buildLegalEntityPreview } from "../../database/legal-entity-preview.js";

const active = {
  code: "ENTITY-1", legal_name: "Test entity", registered_address: "Test address",
  registered_country_code: "IN", pan: "ABCDE1234F", financial_year_start_month: 4,
  currency_code: "INR", date_format: "DD/MM/YYYY", timezone: "Asia/Kolkata",
  legal_details_confirmed: true, status: "active",
};

test("legal entities start as unverified drafts without fabricated legal details", () => {
  assert.deepEqual(legalEntitySchema.parse({ code: " draft-1 " }), {
    code: "DRAFT-1", status: "draft", legal_details_confirmed: false,
  });
  assert.equal(legalEntitySchema.safeParse({ code: "DRAFT-1", is_active: true }).success, false);
  assert.equal(legalEntityCodeSchema.safeParse("../bad code").success, false);
});

test("activation requires reviewed legal identity and configured locale, not every optional registration", () => {
  assert.equal(legalEntitySchema.safeParse(active).success, true);
  for (const field of ["legal_name", "registered_address", "registered_country_code", "pan",
    "financial_year_start_month", "currency_code", "date_format", "timezone", "legal_details_confirmed"]) {
    const copy: Record<string, unknown> = { ...active };
    delete copy[field];
    assert.equal(legalEntitySchema.safeParse(copy).success, false, field);
  }
  assert.equal(legalEntitySchema.safeParse({ ...active, registered_country_code: "US", pan: null }).success, true);
});

test("legal contract rejects malformed identifiers, invalid locale and date ranges", () => {
  for (const invalid of [
    { pan: "wrong" }, { tan: "wrong" }, { cin: "wrong" }, { gstin: "wrong" },
    { registered_country_code: "IND" }, { currency_code: "Rupees" },
    { financial_year_start_month: 13 }, { timezone: "Not/AZone" }, { date_format: "anything" },
    { effective_from: "2026-02-01", effective_to: "2026-01-01" }, { effective_from: "2026-02-30" },
    { logo_object_key: "https://example.test/logo.svg" }, { logo_object_key: "tenant/../logo.svg" },
  ]) {
    assert.equal(legalEntitySchema.safeParse({ code: "DRAFT-1", ...invalid }).success, false);
  }
  assert.equal(legalEntitySchema.safeParse({ code: "DRAFT-1", logo_object_key: "logos/tenant/logo.svg" }).success, true);
});

test("employee creation requires a work email and rejects unknown tenant fields", () => {
  const employee = { employee_code: "E-1", full_name: "Employee", employment_type: "full_time", work_email: "employee@example.com" };
  assert.equal(employeeCreateSchema.safeParse(employee).success, true);
  assert.equal(employeeCreateSchema.safeParse({ ...employee, work_email: null }).success, false);
  assert.equal(employeeCreateSchema.safeParse({ ...employee, tenant_id: "10000000-0000-4000-8000-000000000001" }).success, false);
});

test("company preview has zero writes or mappings and never seeds over existing companies", () => {
  const input = {
    migrationSql: "example migration", migrationApplied: false, companyCount: 0,
    rowCounts: {
      core_departments: { total: 0, assigned: 0 }, core_designations: { total: 0, assigned: 0 },
      core_locations: { total: 0, assigned: 0 }, core_employees: { total: 1, assigned: 0 },
    },
  };
  const preview = buildLegalEntityPreview(input);
  assert.equal(preview.company_seed_writes, 0);
  assert.equal(preview.shared_database_writes, 0);
  assert.deepEqual(preview.proposed_legacy_assignments, []);
  assert.match(preview.migration_sha256, /^[0-9a-f]{64}$/);
  assert.match(buildLegalEntityPreview({ ...input, companyCount: 1 }).seed_policy, /^Skip/);
});
