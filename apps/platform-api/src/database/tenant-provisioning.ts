import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { getPlatformDatabaseUrl, getTrialDatabaseUrl } from "./runtime-connections.js";

type Migration = { version: string; sql: string; sha256: string };
type EncryptedConnection = {
  ciphertext: Buffer;
  nonce: Buffer;
  tag: Buffer;
  keyId: string;
};

const migrationDirectory = join(dirname(fileURLToPath(import.meta.url)), "tenant-migrations");

export async function tenantMigrationManifest(): Promise<Migration[]> {
  const files = (await readdir(migrationDirectory))
    .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
    .sort();
  if (!files.length) throw new Error("Tenant migration manifest is empty.");
  return Promise.all(files.map(async (file) => {
    const sql = await readFile(join(migrationDirectory, file), "utf8");
    return {
      version: file.replace(/\.sql$/, ""),
      sql,
      sha256: createHash("sha256").update(sql).digest("hex"),
    };
  }));
}

export function tenantTablesFromManifest(migrations: Migration[]) {
  const names = new Set<string>();
  for (const migration of migrations) {
    for (const match of migration.sql.matchAll(
      /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z][a-z0-9_]*)/gi,
    )) {
      const name = match[1].toLowerCase();
      if (/^(core|attendance|leave|payroll|recruitment)_/.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

export function encryptTenantConnection(connectionString: string): EncryptedConnection {
  const keyId = process.env.ENCRYPTION_KEY_ID;
  const encodedKey = process.env.ENCRYPTION_KEY;
  if (!keyId || !encodedKey) throw new Error("Tenant database encryption is not configured.");
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32) throw new Error("Tenant database encryption key is invalid.");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(connectionString, "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, nonce, tag: cipher.getAuthTag(), keyId };
}

function databaseIdentity(connectionString: string) {
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.pathname) {
    throw new Error("Provisioner returned an invalid database connection.");
  }
  return [
    url.hostname.toLowerCase().replace(/-pooler(?=\.|$)/, ""),
    url.port || "5432",
    decodeURIComponent(url.pathname),
  ].join("|");
}

function assertDedicatedTarget(connectionString: string) {
  const identity = databaseIdentity(connectionString);
  for (const shared of [getPlatformDatabaseUrl(), getTrialDatabaseUrl()]) {
    if (shared && identity === databaseIdentity(shared)) {
      throw new Error("Dedicated tenant database must not share a control-plane or trial database.");
    }
  }
}

export async function provisionDedicatedTenantDatabase(input: {
  tenantId: string;
  slug: string;
  companyName: string;
  jobId: string;
}) {
  const endpoint = process.env.TENANT_DATABASE_PROVISIONER_URL;
  const token = process.env.TENANT_DATABASE_PROVISIONER_TOKEN;
  if (!endpoint || !token) {
    throw new Error("Dedicated tenant database provisioner is not configured.");
  }
  let target: URL;
  try {
    target = new URL(endpoint);
  } catch {
    throw new Error("Dedicated tenant database provisioner URL is invalid.");
  }
  const localHttp = process.env.NODE_ENV !== "production" &&
    target.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(target.hostname);
  if (target.protocol !== "https:" && !localHttp) {
    throw new Error("Dedicated tenant database provisioner must use HTTPS.");
  }
  if (target.username || target.password || target.hash) {
    throw new Error("Dedicated tenant database provisioner URL must not contain credentials.");
  }

  const migrations = await tenantMigrationManifest();
  const response = await fetch(new URL("/provision", target), {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": input.tenantId,
    },
    body: JSON.stringify({
      tenant_id: input.tenantId,
      slug: input.slug,
      company_name: input.companyName,
      job_id: input.jobId,
      idempotency_key: input.tenantId,
      migrations,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`Dedicated tenant database provisioning failed with status ${response.status}.`);
  }
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== "object") {
    throw new Error("Dedicated tenant database provisioner returned an invalid response.");
  }
  const provisioned = result as {
    connection_string?: unknown;
    app_role?: unknown;
    schema_version?: unknown;
  };
  const latestVersion = migrations.at(-1)?.version;
  const expectedTables = tenantTablesFromManifest(migrations);
  if (
    typeof provisioned.connection_string !== "string" ||
    typeof provisioned.app_role !== "string" ||
    !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(provisioned.app_role) ||
    provisioned.schema_version !== latestVersion
  ) {
    throw new Error("Dedicated tenant database provisioning did not complete the required migrations.");
  }
  assertDedicatedTarget(provisioned.connection_string);

  const pool = new Pool({
    connectionString: provisioned.connection_string,
    max: 1,
    application_name: "zefohr-dedicated-tenant-verification",
    connectionTimeoutMillis: 5_000,
  });
  try {
    const migration = await pool.query<{ version: string }>(
      `SELECT version FROM platform_tenant_schema_migrations
       WHERE version=ANY($1::text[])`,
      [migrations.map((migration) => migration.version)],
    );
    const security = await pool.query<{
      table_count: string;
      secure_tables: boolean;
      policies_present: boolean;
      app_role_matches: boolean;
      app_superuser: boolean;
      app_bypass_rls: boolean;
      app_createdb: boolean;
      app_createrole: boolean;
      app_owns_table: boolean;
      app_inherits_owner: boolean;
    }>(
      `SELECT count(DISTINCT c.oid)::text AS table_count,
              bool_and(c.relrowsecurity AND c.relforcerowsecurity) AS secure_tables,
              bool_and(EXISTS (
                SELECT 1 FROM pg_policies p WHERE p.schemaname='public'
                  AND p.tablename=c.relname AND p.policyname='tenant_isolation'
              )) AS policies_present,
              current_user=$1 AS app_role_matches,
              r.rolsuper AS app_superuser,r.rolbypassrls AS app_bypass_rls,
              r.rolcreatedb AS app_createdb,r.rolcreaterole AS app_createrole,
              bool_or(c.relowner=r.oid) AS app_owns_table,
              bool_or(pg_has_role(current_user,c.relowner,'USAGE')) AS app_inherits_owner
       FROM unnest($2::text[]) AS expected(name)
       CROSS JOIN pg_roles r
       LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||expected.name)
         AND c.relkind IN ('r','p')
       WHERE r.rolname=current_user
       GROUP BY r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole`,
      [provisioned.app_role,expectedTables],
    );
    const checks = security.rows[0];
    if (
      migration.rowCount !== migrations.length ||
      !checks ||
      Number(checks.table_count) !== expectedTables.length ||
      !checks.secure_tables ||
      !checks.policies_present ||
      !checks.app_role_matches ||
      checks.app_superuser ||
      checks.app_bypass_rls ||
      checks.app_createdb ||
      checks.app_createrole ||
      checks.app_owns_table ||
      checks.app_inherits_owner
    ) {
      throw new Error("Dedicated tenant database migration or isolation checks failed.");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [input.tenantId]);
      await client.query(
        `INSERT INTO core_legal_entities(tenant_id,code,trade_name,status)
         VALUES($1,'SIGNUP',$2,'draft')
         ON CONFLICT(tenant_id,code) DO NOTHING`,
        [input.tenantId, input.companyName],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  return {
    schemaVersion: latestVersion!,
    encrypted: encryptTenantConnection(provisioned.connection_string),
  };
}
