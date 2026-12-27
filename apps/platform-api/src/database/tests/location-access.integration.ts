import "reflect-metadata";
import assert from "node:assert/strict";
import { ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";
import { TenantDbService } from "../tenant-db.service.js";
import { localPostgres } from "./local-postgres.js";

// WORKSPACE_TEST_DATABASE_URL may name a disposable local database that already has every migration.
const given = process.env.WORKSPACE_TEST_DATABASE_URL;
if (given && new URL(given).hostname !== "127.0.0.1") throw new Error("Use a disposable database on 127.0.0.1.");
const local = given ? null : await localPostgres();
const admin = local?.pool ?? new Pool({ connectionString: given });
await admin.query("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO zefohr_trial_app");
const base = local ? local.pool.options : { connectionString: given };
const app = new Pool({ ...base, max: 1, options: "-c role=zefohr_trial_app" });

const hex = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
const uuid = (last: number) => `${hex}-0000-4000-8000-${String(last).padStart(12, "0")}`;
const tenantId = uuid(1), north = uuid(2), south = uuid(3), other = uuid(4);
const as = (accessLocationIds: string[] | null, email = "hr@example.test", tenant = tenantId) => {
  const service = new TenantDbService({ user: { tenantId: tenant, email, accessLocationIds } } as never,
    { poolForTenant: async () => ({ pool: app, mode: "shared" }) } as never);
  return <T,>(work: (client: PoolClient) => Promise<T>) => service.withTenantTransaction(work);
};
const codes = async (client: PoolClient) =>
  (await client.query("SELECT employee_code FROM core_employees ORDER BY 1")).rows.map((row) => row.employee_code);
const add = (client: PoolClient, id: number, code: string, location: string | null) => client.query(
  `INSERT INTO core_employees(tenant_id,id,employee_code,full_name,work_email,employment_type,location_id)
   VALUES($1,$2,$3,$3,$4,'full_time',$5) RETURNING id`,
  [tenantId, uuid(id), code, `${code.toLowerCase()}@example.test`, location]);

try {
  await as(null)(async (client) => {
    for (const [id, name] of [[north, "North"], [south, "South"], [other, "Other"]])
      await client.query("INSERT INTO core_locations(tenant_id,id,name,code,country_code) VALUES($1,$2,$3,upper($3),'IN')", [tenantId, id, name]);
    await add(client, 11, "N1", north); await add(client, 12, "S1", south);
    await add(client, 13, "O1", other); await add(client, 14, "X1", null);
    for (const id of [11, 12, 13]) await client.query(
      "INSERT INTO core_employment_history(tenant_id,employee_id,change_type,effective_date) VALUES($1,$2,'joined','2026-01-01')",
      [tenantId, uuid(id)]);
  });

  assert.deepEqual(await as(null)(codes), ["N1", "O1", "S1", "X1"]);
  assert.deepEqual(await as([north])(codes), ["N1"]);
  assert.deepEqual(await as([north, south])(codes), ["N1", "S1"]);
  assert.deepEqual(await as([north], "O1@Example.test")(codes), ["N1", "O1"], "own record stays visible");
  assert.deepEqual(await as([north], "hr@example.test", uuid(9))(codes), [], "tenant isolation still applies");
  assert.deepEqual(await as(null)(codes), ["N1", "O1", "S1", "X1"], "the limit does not leak through the pool");

  const history = (client: PoolClient) => client.query("SELECT employee_id FROM core_employment_history").then((r) => r.rows.map((row) => row.employee_id));
  assert.deepEqual(await as([north])(history), [uuid(11)]);

  // Changes outside the chosen locations.
  await as([north])((client) => add(client, 15, "N2", north));
  await assert.rejects(() => as([north])((client) => add(client, 16, "S2", south)), ForbiddenException);
  await assert.rejects(() => as([north])((client) => client.query("UPDATE core_employees SET location_id=$1 WHERE employee_code='N1'", [south])), ForbiddenException);
  assert.equal((await as([north])((client) => client.query("UPDATE core_employees SET full_name='x' WHERE employee_code='S1'"))).rowCount, 0);
  await assert.rejects(() => as([north])((client) => client.query(
    "INSERT INTO core_employment_history(tenant_id,employee_id,change_type,effective_date) VALUES($1,$2,'joined','2026-01-01')", [tenantId, uuid(12)])), ForbiddenException);
  await assert.rejects(() => as([])(codes), ForbiddenException);

  const missing = await admin.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='employee_id' AND NOT a.attisdropped
    WHERE c.relkind IN ('r','p') AND NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname AND p.policyname='location_access')`);
  assert.deepEqual(missing.rows, [], "every table with employee_id has the location policy");

  await admin.query("DROP POLICY location_access ON core_employees");
  await assert.rejects(() => as([north])(codes), ServiceUnavailableException);
  assert.equal((await as(null)(codes)).length, 5);
  console.log("Location access checks passed.");
} finally {
  await app.end();
  if (local) await local.stop(); else await admin.end();
}
