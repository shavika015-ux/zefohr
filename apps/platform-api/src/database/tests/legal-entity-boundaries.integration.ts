/**
 * Disposable local PostgreSQL only. Deliberately never reads DATABASE_URL,
 * TRIAL_DATABASE_URL or migration credentials, and never connects over TCP.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

const root = await mkdtemp(join(tmpdir(), "zefohr-company-"));
const data = join(root, "data");
const port = 55441;
const migrationDir = new URL("../tenant-migrations/", import.meta.url);
const tenantA = "10000000-0000-4000-8000-000000000001";
const tenantB = "20000000-0000-4000-8000-000000000002";
const companyA = "30000000-0000-4000-8000-000000000001";
const companyB = "30000000-0000-4000-8000-000000000002";
const foreignCompany = "30000000-0000-4000-8000-000000000003";
const legacyEmployee = "40000000-0000-4000-8000-000000000001";
const legacyManager = "40000000-0000-4000-8000-000000000002";
const legacyDepartment = "50000000-0000-4000-8000-000000000001";
const legacyDesignation = "50000000-0000-4000-8000-000000000002";
const legacyLocation = "50000000-0000-4000-8000-000000000003";
const departmentA = "60000000-0000-4000-8000-000000000001";
const departmentB = "60000000-0000-4000-8000-000000000002";
const designationA = "60000000-0000-4000-8000-000000000003";
const designationB = "60000000-0000-4000-8000-000000000004";
const locationA = "60000000-0000-4000-8000-000000000005";
const locationB = "60000000-0000-4000-8000-000000000006";
const managerA = "70000000-0000-4000-8000-000000000001";
const managerB = "70000000-0000-4000-8000-000000000002";
let running = false;
let connected = false;
let checks = 0;
const client = new Client({ host: root, port, database: "postgres", user: "test_admin" });
const command = (binary: string, args: string[]) => {
  const result = spawnSync(binary, args, { encoding: "utf8", timeout: 30_000 });
  if (result.error || result.status !== 0) {
    throw new Error(`Disposable PostgreSQL ${binary} failed. Install PostgreSQL server tools and pgcrypto; no external database was contacted.`);
  }
};
const passed = (name: string) => { checks += 1; console.log(`PASS ${name}`); };
const rejected = async (sql: string, values: unknown[], expectedCode: string) => {
  await client.query("SAVEPOINT expected_failure");
  let actualCode: string | undefined;
  try { await client.query(sql, values); } catch (error) { actualCode = (error as { code?: string }).code; }
  await client.query("ROLLBACK TO SAVEPOINT expected_failure");
  await client.query("RELEASE SAVEPOINT expected_failure");
  assert.equal(actualCode, expectedCode, "Expected database constraint/privilege denial.");
};

try {
  command("initdb", ["-D", data, "-A", "trust", "-U", "test_admin", "--no-locale", "--encoding=UTF8"]);
  command("pg_ctl", ["-D", data, "-l", join(root, "postgres.log"), "-o",
    `-F -h '' -k '${root}' -p ${port}`, "-w", "start"]);
  running = true;
  await client.connect();
  connected = true;
  await client.query("CREATE ROLE zefohr_trial_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT");
  const files = (await readdir(migrationDir)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  for (const file of files.filter((name) => name < "013_")) {
    await client.query(await readFile(new URL(file, migrationDir), "utf8"));
  }
  await client.query(
    "INSERT INTO core_departments(tenant_id,id,code,name) VALUES($1,$2,'LEGACY','Legacy department')",
    [tenantA, legacyDepartment],
  );
  await client.query(
    "INSERT INTO core_designations(tenant_id,id,name,level) VALUES($1,$2,'Legacy designation','Original text grade')",
    [tenantA, legacyDesignation],
  );
  await client.query(
    "INSERT INTO core_locations(tenant_id,id,name,country_code) VALUES($1,$2,'Legacy location','IN')",
    [tenantA, legacyLocation],
  );
  await client.query(
    "INSERT INTO core_employees(tenant_id,id,employee_code,full_name,employment_type) VALUES($1,$2,'LEGACY-M','Legacy manager','full_time')",
    [tenantA, legacyManager],
  );
  await client.query(
    `INSERT INTO core_employees(tenant_id,id,employee_code,full_name,employment_type,department_id,
      designation_id,location_id,manager_id,personal_email,current_address)
     VALUES($1,$2,'LEGACY-E','Legacy employee','full_time',$3,$4,$5,$6,'private@example.test','Private original address')`,
    [tenantA, legacyEmployee, legacyDepartment, legacyDesignation, legacyLocation, legacyManager],
  );
  const oldRows = (await client.query("SELECT to_jsonb(e) AS record FROM core_employees e ORDER BY id")).rows;
  const migration = await readFile(new URL("013_hrms_legal_entity_boundaries.sql", migrationDir), "utf8");
  await client.query("BEGIN");
  await client.query(migration);
  await client.query(migration);
  await client.query("COMMIT");
  assert.deepEqual((await client.query(
    "SELECT to_jsonb(e)-'company_id' AS record FROM core_employees e ORDER BY id",
  )).rows, oldRows);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_legal_entities")).rows[0].n, 0);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_employees WHERE company_id IS NOT NULL")).rows[0].n, 0);
  passed("migration runs twice, preserving all legacy employee fields/links and seeding no companies");

  await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON
    core_departments,core_designations,core_locations,core_employees TO zefohr_trial_app`);
  await client.query("GRANT SELECT,INSERT,UPDATE ON core_legal_entities TO zefohr_trial_app");
  await client.query("SET ROLE zefohr_trial_app");
  const identity = (await client.query(
    `SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user`,
  )).rows[0];
  assert.deepEqual(identity, { rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false });
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_employees")).rows[0].n, 0);
  const rls = (await client.query(
    "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='core_legal_entities'::regclass",
  )).rows[0];
  assert.deepEqual(rls, { relrowsecurity: true, relforcerowsecurity: true });
  passed("runtime role is restricted and tenant context is mandatory, including forced legal-entity RLS");

  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantA]);
  await client.query("INSERT INTO core_legal_entities(tenant_id,id,code) VALUES($1,$2,'ENTITY-A'),($1,$3,'ENTITY-B')",
    [tenantA, companyA, companyB]);
  assert.deepEqual((await client.query(
    "SELECT status,is_active,legal_name,pan,legal_details_confirmed FROM core_legal_entities ORDER BY code",
  )).rows, [0, 1].map(() => ({ status: "draft", is_active: false, legal_name: null, pan: null, legal_details_confirmed: false })));
  await rejected("UPDATE core_legal_entities SET status='active' WHERE tenant_id=$1 AND id=$2", [tenantA, companyA], "23514");
  await rejected("INSERT INTO core_legal_entities(tenant_id,code) VALUES($1,'ENTITY-A')", [tenantA], "23505");
  await rejected("INSERT INTO core_legal_entities(tenant_id,code) VALUES($1,'entity-a')", [tenantA], "23514");
  await rejected("DELETE FROM core_legal_entities WHERE tenant_id=$1 AND id=$2", [tenantA, companyA], "42501");
  await rejected("INSERT INTO core_legal_entities(tenant_id,code) VALUES($1,'FORBIDDEN')", [tenantB], "42501");
  passed("draft defaults, activation gate, normalized unique codes, no hard delete and cross-tenant write denial");

  await client.query(
    `UPDATE core_legal_entities SET legal_name='Confirmed test entity',registered_address='Test-only address',
      registered_country_code='IN',pan='ABCDE1234F',financial_year_start_month=4,currency_code='INR',
      date_format='DD/MM/YYYY',timezone='Asia/Kolkata',legal_details_confirmed=true,status='active'
     WHERE tenant_id=$1 AND id=$2`,
    [tenantA, companyA],
  );
  assert.equal((await client.query("SELECT is_active FROM core_legal_entities WHERE tenant_id=$1 AND id=$2",
    [tenantA, companyA])).rows[0].is_active, true);
  await rejected("UPDATE core_legal_entities SET pan=NULL WHERE tenant_id=$1 AND id=$2", [tenantA, companyA], "23514");
  await rejected("UPDATE core_legal_entities SET legal_details_confirmed=false WHERE tenant_id=$1 AND id=$2",
    [tenantA, companyA], "23514");
  await rejected("UPDATE core_legal_entities SET effective_from='2026-02-01',effective_to='2026-01-01' WHERE tenant_id=$1 AND id=$2",
    [tenantA, companyA], "23514");
  passed("completed entities can activate; required details cannot be removed while active and date ranges stay valid");

  await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantB]);
  await client.query("INSERT INTO core_legal_entities(tenant_id,id,code) VALUES($1,$2,'ENTITY-A')", [tenantB, foreignCompany]);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_legal_entities")).rows[0].n, 1);
  await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantA]);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_legal_entities")).rows[0].n, 2);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_legal_entities WHERE id=$1", [foreignCompany])).rows[0].n, 0);
  await client.query("SELECT set_config('app.tenant_id','',true)");
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_legal_entities")).rows[0].n, 0);
  await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantA]);
  await rejected("UPDATE core_employees SET company_id=$3 WHERE tenant_id=$1 AND id=$2",
    [tenantA, legacyEmployee, foreignCompany], "23503");
  passed("same code is allowed across tenants; other-tenant entities are invisible and cannot be referenced");

  await client.query(
    "INSERT INTO core_departments(tenant_id,id,company_id,code,name) VALUES($1,$2,$3,'A','Dept A'),($1,$4,$5,'B','Dept B')",
    [tenantA, departmentA, companyA, departmentB, companyB],
  );
  await client.query(
    "INSERT INTO core_designations(tenant_id,id,company_id,name) VALUES($1,$2,$3,'Designation A'),($1,$4,$5,'Designation B')",
    [tenantA, designationA, companyA, designationB, companyB],
  );
  await client.query(
    "INSERT INTO core_locations(tenant_id,id,company_id,name,country_code) VALUES($1,$2,$3,'Location A','IN'),($1,$4,$5,'Location B','IN')",
    [tenantA, locationA, companyA, locationB, companyB],
  );
  await client.query(
    `INSERT INTO core_employees(tenant_id,id,company_id,employee_code,full_name,employment_type)
     VALUES($1,$2,$3,'MANAGER-A','Manager A','full_time'),($1,$4,$5,'MANAGER-B','Manager B','full_time')`,
    [tenantA, managerA, companyA, managerB, companyB],
  );
  for (const [column, target] of [
    ["department_id", departmentB], ["designation_id", designationB],
    ["location_id", locationB], ["manager_id", managerB],
  ]) {
    await rejected(`UPDATE core_employees SET ${column}=$3 WHERE tenant_id=$1 AND id=$2`, [tenantA, managerA, target], "23503");
  }
  await client.query(
    "UPDATE core_employees SET department_id=$3,designation_id=$4,location_id=$5 WHERE tenant_id=$1 AND id=$2",
    [tenantA, managerA, departmentA, designationA, locationA],
  );
  await rejected("UPDATE core_departments SET parent_id=$3 WHERE tenant_id=$1 AND id=$2",
    [tenantA, departmentA, departmentB], "23503");
  await rejected("UPDATE core_departments SET company_id=$3 WHERE tenant_id=$1 AND id=$2",
    [tenantA, departmentA, companyB], "23503");
  await rejected("UPDATE core_employees SET department_id=$3 WHERE tenant_id=$1 AND id=$2",
    [tenantA, managerA, legacyDepartment], "23503");
  passed("same-company assignments succeed; cross-company links, parent links, target remaps and unknown-company targets fail");

  await rejected("INSERT INTO core_departments(tenant_id,company_id,code,name) VALUES($1,$2,'A','Other name')",
    [tenantA, companyB], "23505");
  await rejected("INSERT INTO core_designations(tenant_id,company_id,name) VALUES($1,$2,'Designation A')",
    [tenantA, companyB], "23505");
  passed("existing tenant-wide uniqueness remains stricter than future per-company master codes");

  // Explicit test-only graph mapping: it is not part of the migration or shared data.
  await client.query("SET CONSTRAINTS ALL DEFERRED");
  await client.query("UPDATE core_employees SET company_id=$3 WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
    [tenantA, [legacyEmployee, legacyManager], companyA]);
  await client.query("UPDATE core_departments SET company_id=$3 WHERE tenant_id=$1 AND id=$2", [tenantA, legacyDepartment, companyA]);
  await client.query("UPDATE core_designations SET company_id=$3 WHERE tenant_id=$1 AND id=$2", [tenantA, legacyDesignation, companyA]);
  await client.query("UPDATE core_locations SET company_id=$3 WHERE tenant_id=$1 AND id=$2", [tenantA, legacyLocation, companyA]);
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  assert.equal((await client.query("SELECT company_id FROM core_employees WHERE tenant_id=$1 AND id=$2",
    [tenantA, legacyEmployee])).rows[0].company_id, companyA);
  passed("an explicitly reviewed graph can be mapped atomically with deferred constraints");
  await client.query("ROLLBACK");
  assert.equal((await client.query("SELECT count(*)::int AS n FROM core_legal_entities")).rows[0].n, 0);
  await client.query("RESET ROLE");
  assert.deepEqual((await client.query("SELECT to_jsonb(e)-'company_id' AS record FROM core_employees e ORDER BY id")).rows, oldRows);
  passed("all relationship fixtures and mapping changes roll back without altering legacy data");
  console.log(`Passed ${checks} isolated PostgreSQL checks. No shared or external database was contacted.`);
} finally {
  if (connected) await client.end();
  if (running) command("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  await rm(root, { recursive: true, force: true });
}
