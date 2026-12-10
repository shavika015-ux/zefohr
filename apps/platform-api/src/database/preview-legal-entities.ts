import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { z } from "zod";
import { buildLegalEntityPreview, companyLinkedTables, legalEntityMigration } from "./legal-entity-preview.js";

const args = process.argv.slice(2);
const tenantId = args.length === 2 && args[0] === "--tenant-id"
  ? z.string().uuid().safeParse(args[1]) : null;
if (!tenantId?.success) {
  throw new Error("Usage: npm run db:preview:legal-entities --workspace=@workspace/platform-api -- --tenant-id <tenant-uuid>");
}
if (!process.env.TRIAL_DATABASE_URL) throw new Error("TRIAL_DATABASE_URL is required for the read-only preview.");
const pool = new Pool({
  connectionString: process.env.TRIAL_DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10_000,
  application_name: "zefohr-legal-entity-preview",
});
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId.data]);
    // Table discovery is not evidence of authorization; every count is tenant-filtered and RLS-protected.
    const present = await client.query(
      "SELECT to_regclass('public.core_legal_entities') IS NOT NULL AS applied",
    );
    const applied = present.rows[0].applied === true;
    const counts = {} as Parameters<typeof buildLegalEntityPreview>[0]["rowCounts"];
    for (const table of companyLinkedTables) {
      const hasColumn = await client.query(
        `SELECT EXISTS(SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name=$1 AND column_name='company_id') AS present`,
        [table],
      );
      const assigned = hasColumn.rows[0].present
        ? "count(*) FILTER (WHERE company_id IS NOT NULL)" : "0";
      const result = await client.query(
        `SELECT count(*)::int AS total,(${assigned})::int AS assigned FROM ${table} WHERE tenant_id=$1`,
        [tenantId.data],
      );
      counts[table] = result.rows[0];
    }
    const companies = applied ? await client.query(
      "SELECT count(*)::int AS count FROM core_legal_entities WHERE tenant_id=$1", [tenantId.data],
    ) : null;
    const migrationSql = await readFile(new URL(`./tenant-migrations/${legalEntityMigration}.sql`, import.meta.url), "utf8");
    console.log(JSON.stringify(buildLegalEntityPreview({
      migrationSql, migrationApplied: applied,
      companyCount: companies?.rows[0].count ?? 0, rowCounts: counts,
    }), null, 2));
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
} catch {
  console.error("Read-only legal-entity preview failed. Check tenant access and database configuration; no writes were made.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
