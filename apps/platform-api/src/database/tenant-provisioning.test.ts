import test from "node:test";
import assert from "node:assert/strict";
import {
  encryptTenantConnection,
  tenantMigrationManifest,
  tenantTablesFromManifest,
} from "./tenant-provisioning.js";

test("dedicated database provisioner receives the complete ordered tenant migration set", async () => {
  const migrations = await tenantMigrationManifest();
  assert.ok(migrations.length >= 30);
  assert.equal(migrations[0].version, "001_hrms_core");
  assert.match(migrations.at(-1)?.version ?? "", /^\d{3}_[a-z0-9_]+$/);
  assert.ok(migrations.every((migration) => /^[a-f0-9]{64}$/.test(migration.sha256)));
  const tables = tenantTablesFromManifest(migrations);
  assert.ok(tables.length >= 30);
  assert.ok(tables.includes("core_legal_entities"));
  const migration=(version:string)=>migrations.find((item)=>item.version===version);
  for(const version of [
    "036_payroll_run_reversals","037_super_admin_payroll_override",
    "038_employee_self_service_dashboard","039_attendance_punch_sessions_and_approvals",
    "040_company_basic_details","041_company_setup_settings","042_pay_component_master_details",
    "043_company_setup_sensitive_fields","044_company_setup_option_masters","045_pay_component_reimbursements",
     "046_company_setup_validation_state","047_minimum_wage_rate_master","048_pay_cycle_option_choices",
     "049_pay_component_master_controls","058_ytd_import_option_masters",
  ])assert.ok(migration(version),`Missing migration ${version}`);
  assert.ok(tables.includes("core_employee_pay_ctc"));
  assert.ok(tables.includes("core_employee_payroll_adjustments"));
  assert.ok(tables.includes("attendance_punch_events"));
  const payCtc=migrations.find((migration)=>migration.version==="034_employee_pay_ctc");
  assert.match(payCtc?.sql??"",/ENABLE ROW LEVEL SECURITY/);
  assert.match(migration("036_payroll_run_reversals")?.sql??"",/reversal_reason/);
  assert.match(migration("037_super_admin_payroll_override")?.sql??"",/reviewed_by/);
  assert.match(migration("037_super_admin_payroll_override")?.sql??"",/locked_by/);
  assert.match(migration("038_employee_self_service_dashboard")?.sql??"",/employee_punch/);
  assert.match(migration("039_attendance_punch_sessions_and_approvals")?.sql??"",/attendance_punch_events/);
  assert.match(migration("040_company_basic_details")?.sql??"",/core_legal_entities/);
  assert.match(migration("041_company_setup_settings")?.sql??"",/core_company_setup_settings/);
  assert.match(migration("042_pay_component_master_details")?.sql??"",/prorate_by_paid_days/);
  assert.match(migration("043_company_setup_sensitive_fields")?.sql??"",/core_company_setup_secrets/);
  assert.match(migration("044_company_setup_option_masters")?.sql??"",/core_company_setup_option_masters/);
  assert.match(migration("044_company_setup_option_masters")?.sql??"",/jsonb_set/);
  assert.match(migration("044_company_setup_option_masters")?.sql??"",/ON CONFLICT DO NOTHING/);
  assert.match(migration("045_pay_component_reimbursements")?.sql??"",/reimbursement/);
  assert.match(migration("046_company_setup_validation_state")?.sql??"",/validated_at/);
  assert.match(migration("047_minimum_wage_rate_master")?.sql??"",/effective_to/);
  assert.match(migration("047_minimum_wage_rate_master")?.sql??"",/status IN \('draft','active','inactive'\)/);
  assert.match(migration("048_pay_cycle_option_choices")?.sql??"",/semi_monthly/);
  assert.match(migration("048_pay_cycle_option_choices")?.sql??"",/23rd/);
  assert.match(migration("048_pay_cycle_option_choices")?.sql??"",/third_next_month/);
  assert.match(migration("049_pay_component_master_controls")?.sql??"",/max_amount_per_month/);
  assert.match(migration("049_pay_component_master_controls")?.sql??"",/counts_for_overtime_rate/);
  assert.match(migration("049_pay_component_master_controls")?.sql??"",/tax_exemption_section/);
  assert.match(migration("058_ytd_import_option_masters")?.sql??"",/ytd-import:figures/);
  assert.match(migration("058_ytd_import_option_masters")?.sql??"",/ytd-import:mismatch_rule/);
  assert.ok(tables.includes("core_company_setup_option_masters"));
  assert.ok(tables.includes("core_minimum_wage_rates"));
});

test("dedicated runtime connection strings are encrypted with the configured AES key", () => {
  const oldId = process.env.ENCRYPTION_KEY_ID;
  const oldKey = process.env.ENCRYPTION_KEY;
  process.env.ENCRYPTION_KEY_ID = "test-key";
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");
  try {
    const plaintext = "postgresql://private-user:private-password@db.invalid/tenant";
    const encrypted = encryptTenantConnection(plaintext);
    assert.equal(encrypted.keyId, "test-key");
    assert.equal(encrypted.nonce.length, 12);
    assert.equal(encrypted.tag.length, 16);
    assert.notEqual(encrypted.ciphertext.toString("utf8"), plaintext);
    assert.equal(encrypted.ciphertext.length, Buffer.byteLength(plaintext));
  } finally {
    if (oldId === undefined) delete process.env.ENCRYPTION_KEY_ID;
    else process.env.ENCRYPTION_KEY_ID = oldId;
    if (oldKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = oldKey;
  }
});
