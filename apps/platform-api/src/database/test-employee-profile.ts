import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { CoreService } from "../hrms/core/core.service.js";
import { employeeCreateSchema } from "../hrms/core/core.schema.js";
import { decryptEmployeeIdentifiers } from "../hrms/core/employee-sensitive-crypto.js";
import type { PlatformDatabase } from "./platform-database.js";
import type { TenantDbService } from "./tenant-db.service.js";

if (!process.env.TRIAL_DATABASE_URL) throw new Error("TRIAL_DATABASE_URL is required.");
const pool = new Pool({
  connectionString: process.env.TRIAL_DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10_000,
  application_name: "zefohr-employee-profile-test",
});
let stage = "connect";
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = { id: randomUUID(), tenantId: randomUUID(), role: "hr_admin", fullName: "Profile validation" };
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [user.tenantId]);
    const identity = await client.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    assert.equal(identity.rows[0].rolsuper, false);
    assert.equal(identity.rows[0].rolbypassrls, false);
    // All service writes share this outer rollback-only transaction.
    const db = {
      withTenantTransaction: async <T>(work: (connection: PoolClient) => Promise<T>) => work(client),
    } as unknown as TenantDbService;
    const audits: unknown[] = [];
    const parent = {
      query: async (_sql: string, values: unknown[]) => { audits.push(values); return { rows: [] }; },
    } as unknown as PlatformDatabase;
    const service = new CoreService(db, parent);
    stage = "create";
    const employee = await service.createEmployee(user, employeeCreateSchema.parse({
      employee_code: "PROFILE-VALIDATION",
      full_name: "Profile validation",
      work_email: "profile-validation@example.com",
      employment_type: "full_time",
      hire_date: "2025-01-01",
      confirmation_date: "2025-04-01",
      date_of_birth: "1990-01-01",
      current_address: "Rollback-only test address",
      permanent_same_as_current: true,
      pan: "ABCDE1234F",
      aadhaar: "123456789012",
    }), "");
    assert.equal(employee.government_ids_saved, true);
    assert.equal(employee.permanent_address, employee.current_address);
    assert.equal("government_id_encrypted" in employee, false);
    stage = "update";
    await service.updateEmployee(user, employee.id, { personal_email: "profile-validation@example.test", pan: null }, "");
    const saved = await client.query(
      "SELECT government_id_encrypted,government_id_nonce,government_id_tag,government_id_key_id FROM core_employees WHERE tenant_id=$1 AND id=$2",
      [user.tenantId, employee.id],
    );
    const row = saved.rows[0];
    assert.deepEqual(decryptEmployeeIdentifiers(user.tenantId, employee.id, {
      ciphertext: row.government_id_encrypted, nonce: row.government_id_nonce,
      tag: row.government_id_tag, key_id: row.government_id_key_id,
    }), { pan: null, aadhaar: "123456789012" });
    stage = "profile";
    const profile = await service.employeeProfile(user, employee.id);
    assert.equal(profile.employee.personal_email, "profile-validation@example.test");
    assert.equal("government_id_encrypted" in profile.employee, false);
    assert.equal(JSON.stringify(profile).includes("123456789012"), false);
    assert.equal(JSON.stringify(profile.history).includes("profile-validation@example.test"), false);
    assert.equal(JSON.stringify(audits).includes("123456789012"), false);
    const directory = await service.employees(user, { limit: 25 });
    assert.equal(directory.items.length, 1);
    assert.equal("date_of_birth" in directory.items[0], false);
    assert.equal("personal_email" in directory.items[0], false);
    stage = "tenant isolation";
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [randomUUID()]);
    assert.equal((await service.employees({ ...user, tenantId: randomUUID() }, { limit: 25 })).items.length, 0);
    console.log("Passed: employee create/edit, addresses, encrypted identifiers, safe profiles, directory privacy and tenant isolation. All test writes rolled back.");
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
} catch {
  console.error(`Employee profile verification failed during ${stage}. No test writes were committed.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
