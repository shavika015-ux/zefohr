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
  assert.equal(migrations.at(-5)?.version,"035_employee_payroll_adjustments");
  assert.equal(migrations.at(-4)?.version,"036_payroll_run_reversals");
  assert.equal(migrations.at(-3)?.version,"037_super_admin_payroll_override");
  assert.equal(migrations.at(-2)?.version,"038_employee_self_service_dashboard");
  assert.equal(migrations.at(-1)?.version,"039_attendance_punch_sessions_and_approvals");
  assert.ok(tables.includes("core_employee_pay_ctc"));
  assert.ok(tables.includes("core_employee_payroll_adjustments"));
  assert.ok(tables.includes("attendance_punch_events"));
  const payCtc=migrations.find((migration)=>migration.version==="034_employee_pay_ctc");
  assert.match(payCtc?.sql??"",/ENABLE ROW LEVEL SECURITY/);
  assert.match(migrations.at(-5)?.sql??"",/ENABLE ROW LEVEL SECURITY/);
  assert.match(migrations.at(-4)?.sql??"",/reversal_reason/);
  assert.match(migrations.at(-3)?.sql??"",/reviewed_by/);
  assert.match(migrations.at(-3)?.sql??"",/locked_by/);
  assert.match(migrations.at(-2)?.sql??"",/employee_punch/);
  assert.match(migrations.at(-1)?.sql??"",/ENABLE ROW LEVEL SECURITY/);
  assert.match(migrations.at(-1)?.sql??"",/attendance_punch_events/);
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
