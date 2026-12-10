import { Pool } from "pg";
import PgBoss from "pg-boss";
import { queueConstructionSql } from "./queue-construction.js";

const connectionString = process.env.PARENT_DATABASE_URL;
if (!connectionString) throw new Error("PARENT_DATABASE_URL must identify the platform application role.");
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
try {
  const role = await pool.query<{ owns_schema: boolean; elevated: boolean }>(
    `SELECT n.nspowner=r.oid AS owns_schema,
            (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole) AS elevated
     FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_user
     WHERE n.nspname='pgboss'`,
  );
  if (!role.rows[0]?.owns_schema || role.rows[0].elevated) {
    throw new Error("An operator must pre-create the pgboss schema for a non-elevated platform application role.");
  }
  const installed = await pool.query("SELECT to_regclass('pgboss.version') AS version_table");
  if (!installed.rows[0].version_table) {
    await pool.query(queueConstructionSql());
  }
} finally {
  await pool.end();
}
// Queue-version changes are explicit maintenance operations, never API startup
// migrations. pg-boss already handles installed-version upgrades transactionally.
const boss = new PgBoss({ connectionString, max: 1, migrate: true });
try {
  await boss.start();
  console.log("pg-boss queue schema is installed and at the current version.");
} finally {
  await boss.stop({ graceful: true, timeout: 5_000 });
}
