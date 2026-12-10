import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.PARENT_MIGRATION_DATABASE_URL;
if (!connectionString) {
  throw new Error("Set PARENT_MIGRATION_DATABASE_URL to the control-plane migration role before running migrations.");
}

const pool = new Pool({ connectionString, max: 1, application_name: "zefohr-platform-migrations" });
const migrationDirectory = new URL("./migrations/", import.meta.url);
const client = await pool.connect();

try {
  await client.query("SELECT pg_advisory_lock(hashtext('zefohr-platform-migrations'))");
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const migrationFiles = (await readdir(migrationDirectory))
    .filter((file) => /^\d{3}_.+\.sql$/.test(file))
    .sort();
  for (const file of migrationFiles) {
    const migrationId = file.replace(/\.sql$/, "");
    const applied = await client.query(
      "SELECT 1 FROM schema_migrations WHERE id = $1",
      [migrationId],
    );
    if (applied.rowCount) {
      console.log(`Platform migration ${migrationId} is already applied.`);
      continue;
    }
    const sql = await readFile(new URL(file, migrationDirectory), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(id) VALUES($1)", [migrationId]);
      await client.query("COMMIT");
      console.log(`Applied platform migration ${migrationId}.`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(hashtext('zefohr-platform-migrations'))");
  client.release();
  await pool.end();
}
