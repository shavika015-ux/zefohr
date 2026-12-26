import "reflect-metadata";
import { Pool, type QueryResult } from "pg";
import PgBoss from "pg-boss";
import {
  provisionDedicatedTenantDatabase,
  tenantMigrationManifest,
  tenantTablesFromManifest,
} from "./database/tenant-provisioning.js";
import { runMissedPunchOutSweep } from "./hrms/attendance/missed-punch-job.js";
import { getPlatformDatabaseUrl, getTrialDatabaseUrl } from "./database/runtime-connections.js";

type PlatformEvent = {
  eventId: string;
  eventType: string;
  payload: { tenant_id?: string; job_id?: string };
};

const platformApiPrefix = process.env.PLATFORM_API_ROUTE_PREFIX?.trim().replace(/^\/+|\/+$/g, "");
const platformApiPort = Number(process.env.PLATFORM_API_PORT ?? 8000);
const platformApiHealthUrl = process.env.PLATFORM_API_HEALTH_URL?.trim() ||
  `http://127.0.0.1:${platformApiPort}/${[platformApiPrefix,"api/v1","healthz"].filter(Boolean).join("/")}`;

const parentConnectionString = getPlatformDatabaseUrl();
if (!parentConnectionString) {
  throw new Error("PARENT_DATABASE_URL must be set to run the platform worker.");
}

const parent = new Pool({
  connectionString: parentConnectionString,
  max: 5,
  application_name: "zefohr-platform-worker",
});
const boss = new PgBoss({
  connectionString: parentConnectionString,
  application_name: "zefohr-platform-worker",
  max: 5,
  migrate: false,
});
let monitorTimer: NodeJS.Timeout | undefined;

async function recordServiceCheck(
  serviceCode: "platform_api" | "platform_worker" | "platform_database",
  status: "healthy" | "unhealthy",
  responseMs: number | null,
  errorCode: string | null,
) {
  const sampledAt = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  await parent.query(
    `WITH sample AS (
       INSERT INTO platform_service_checks(service_code,sampled_at,status,response_ms,error_code)
       VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(service_code,sampled_at) DO UPDATE SET
         status=EXCLUDED.status,response_ms=EXCLUDED.response_ms,error_code=EXCLUDED.error_code
       RETURNING service_code,sampled_at,status,error_code
     )
     INSERT INTO platform_service_incidents(service_code,started_at,error_code)
     SELECT service_code,sampled_at,COALESCE(error_code,'HEALTH_CHECK_FAILED')
     FROM sample WHERE status='unhealthy'
     ON CONFLICT(service_code) WHERE resolved_at IS NULL
     DO UPDATE SET error_code=EXCLUDED.error_code`,
    [serviceCode,sampledAt,status,responseMs,errorCode],
  );
  if (status === "healthy") {
    await parent.query(
      `UPDATE platform_service_incidents SET resolved_at=$2
       WHERE service_code=$1 AND resolved_at IS NULL`,
      [serviceCode,sampledAt],
    );
  }
}

async function samplePlatformHealth() {
  const databaseStarted = Date.now();
  try {
    await parent.query("SELECT 1");
    await recordServiceCheck("platform_database","healthy",Date.now()-databaseStarted,null);
    await recordServiceCheck("platform_worker","healthy",null,null);
  } catch {
    // A database outage prevents the worker from writing its own health sample.
    return;
  }

  const apiStarted = Date.now();
  try {
    const response = await fetch(platformApiHealthUrl,{signal:AbortSignal.timeout(4_000)});
    await recordServiceCheck(
      "platform_api",
      response.ok ? "healthy" : "unhealthy",
      Date.now()-apiStarted,
      response.ok ? null : `HTTP_${response.status}`,
    );
  } catch (error) {
    const rawCode = (error as NodeJS.ErrnoException).code;
    const errorCode = rawCode && /^[A-Z0-9_-]{1,80}$/.test(rawCode) ? rawCode : "HEALTH_PROBE_FAILED";
    await recordServiceCheck("platform_api","unhealthy",Date.now()-apiStarted,errorCode);
  }
}

boss.on("error", (error) => {
  console.error(JSON.stringify({
    time: new Date().toISOString(),
    level: "error",
    service: "platform-worker",
    message: "Queue service error",
    code: (error as NodeJS.ErrnoException).code ?? "QUEUE_ERROR",
  }));
});

async function markProvisioningFailed(tenantId: string, jobId: string, error: unknown) {
  const code = (error as NodeJS.ErrnoException).code ?? "TENANT_PROVISIONING_FAILED";
  await parent.query(
    `UPDATE provisioning_jobs
     SET status='failed',attempts=attempts+1,last_error=$2,
         progress=jsonb_build_object('step','failed')
     WHERE id=$1 AND status<>'succeeded'`,
    [jobId, code],
  );
  await parent.query(
    `UPDATE tenant_databases SET status='failed',updated_at=now()
     WHERE tenant_id=$1 AND status<>'ready'`,
    [tenantId],
  );
}

async function provisionTrial(event: PlatformEvent) {
  const { tenant_id: tenantId, job_id: jobId } = event.payload;
  if (!tenantId || !jobId) throw new Error("Provision event is missing required identifiers.");
  let tenantInfo: QueryResult<{ db_mode: string; slug: string; name: string }>;
  let tenantName: string;
  let dedicated: Awaited<ReturnType<typeof provisionDedicatedTenantDatabase>> | undefined;
  let latestVersion: string | undefined;
  try {
    tenantInfo = await parent.query<{ db_mode: string; slug: string; name: string }>(
      "SELECT db_mode,slug,name FROM tenants WHERE id=$1",
      [tenantId],
    );
    tenantName = tenantInfo.rows[0]?.name ?? "";
    if (!tenantInfo.rowCount || !tenantName) throw new Error("Tenant was not found.");
    const migrations = await tenantMigrationManifest();
    const expectedMigrations = migrations.map((migration) => migration.version);
    const expectedTables = tenantTablesFromManifest(migrations);
    latestVersion = expectedMigrations.at(-1);
    if (tenantInfo.rows[0].db_mode === "shared") {
  const trialUrl = getTrialDatabaseUrl();
  if (!trialUrl) throw new Error("TRIAL_DATABASE_URL is not configured.");

  const trial = new Pool({
    connectionString: trialUrl,
    max: 2,
    application_name: "zefohr-trial-provision-check",
    connectionTimeoutMillis: 5_000,
  });
  try {
    const result = await trial.query<{
      table_count: string;
      row_security: boolean;
      force_row_security: boolean;
      app_bypass_rls: boolean;
      app_superuser: boolean;
      app_createdb: boolean;
      app_createrole: boolean;
      app_owns_table: boolean;
      app_inherits_owner: boolean;
      has_policy: boolean;
      app_role_matches: boolean;
      has_legal_entities: boolean;
      migration_version: string | null;
      migration_count: string;
    }>(
      `SELECT count(DISTINCT c.oid)::text AS table_count,
              bool_and(c.relrowsecurity) AS row_security,
              bool_and(c.relforcerowsecurity) AS force_row_security,
              r.rolbypassrls AS app_bypass_rls,r.rolsuper AS app_superuser,
              r.rolcreatedb AS app_createdb,r.rolcreaterole AS app_createrole,
              bool_or(c.relowner=r.oid) AS app_owns_table,
              bool_or(pg_has_role(current_user,c.relowner,'USAGE')) AS app_inherits_owner,
              bool_and(EXISTS (
                SELECT 1 FROM pg_policies p WHERE p.schemaname='public'
                  AND p.tablename=c.relname AND p.policyname='tenant_isolation'
              )) AS has_policy,
              current_user=$1 AS app_role_matches,
              bool_or(expected.name='core_legal_entities' AND c.oid IS NOT NULL) AS has_legal_entities,
              (SELECT version FROM platform_tenant_schema_migrations ORDER BY applied_at DESC LIMIT 1)
                AS migration_version,
              (SELECT count(*)::text FROM platform_tenant_schema_migrations
               WHERE version=ANY($2::text[])) AS migration_count
       FROM unnest($3::text[]) AS expected(name)
       CROSS JOIN pg_roles r
       LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||expected.name)
         AND c.relkind IN ('r','p')
       WHERE r.rolname=current_user
       GROUP BY r.rolbypassrls,r.rolsuper,r.rolcreatedb,r.rolcreaterole`,
      [process.env.TRIAL_APP_ROLE ?? "",expectedMigrations,expectedTables],
    );
    const security = result.rows[0];
    if (
      !security ||
      Number(security.table_count) !== expectedTables.length ||
      !security.row_security ||
      !security.force_row_security ||
      security.app_bypass_rls ||
      security.app_superuser ||
      security.app_createdb ||
      security.app_createrole ||
      security.app_owns_table ||
      security.app_inherits_owner ||
      !security.has_policy ||
      !security.app_role_matches ||
      !security.has_legal_entities ||
      security.migration_version !== latestVersion ||
      Number(security.migration_count) !== expectedMigrations.length
    ) {
      throw new Error("Trial database RLS or application-role checks did not pass.");
    }
    const client = await trial.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const tenant = await parent.query<{ name: string }>(
        "SELECT name FROM tenants WHERE id=$1",
        [tenantId],
      );
      if (!tenant.rows[0]) throw new Error("Tenant was not found.");
      await client.query(
        `INSERT INTO core_legal_entities(tenant_id,code,trade_name,status)
         VALUES($1,'SIGNUP',$2,'draft')
         ON CONFLICT(tenant_id,code) DO NOTHING`,
        [tenantId,tenant.rows[0].name],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await trial.end();
  }
    } else if (tenantInfo.rows[0].db_mode === "dedicated") {
      dedicated = await provisionDedicatedTenantDatabase({
        tenantId,
        slug: tenantInfo.rows[0].slug,
        companyName: tenantName,
        jobId,
      });
    } else {
      throw new Error("Tenant database mode is unsupported.");
    }
  } catch (error) {
    await markProvisioningFailed(tenantId, jobId, error);
    throw error;
  }

  const client = await parent.connect();
  try {
    await client.query("BEGIN");
    const job = await client.query(
      `SELECT id,status FROM provisioning_jobs WHERE id=$1 FOR UPDATE`,
      [jobId],
    );
    if (!job.rowCount) throw new Error("Provisioning job was not found.");
    if (job.rows[0].status === "succeeded") {
      await client.query("COMMIT");
      return;
    }
    await client.query(
      `UPDATE provisioning_jobs SET status='running',attempts=attempts+1,
         progress=jsonb_build_object('step',$2::text)
       WHERE id=$1`,
      [jobId,`validating_${tenantInfo.rows[0].db_mode}_database`],
    );
    const tenant = await client.query(
      `SELECT db_mode FROM tenants WHERE id=$1 FOR UPDATE`,
      [tenantId],
    );
    const dbMode = tenant.rows[0]?.db_mode;
    if (dbMode === "dedicated" && !dedicated) {
      throw new Error("Dedicated database provisioning did not complete.");
    }
    if (dbMode === "dedicated") {
      await client.query(
        `UPDATE tenant_databases
         SET provider='dedicated',encrypted_connection_string=$2,encryption_nonce=$3,
             encryption_tag=$4,key_id=$5,schema_version=$6,status='ready',updated_at=now()
         WHERE tenant_id=$1`,
        [tenantId,dedicated!.encrypted.ciphertext,dedicated!.encrypted.nonce,
         dedicated!.encrypted.tag,dedicated!.encrypted.keyId,dedicated!.schemaVersion],
      );
    } else {
      await client.query(
        `UPDATE tenant_databases SET status='ready',schema_version=$2,updated_at=now()
         WHERE tenant_id=$1`,
        [tenantId,latestVersion ?? "unknown"],
      );
    }
    await client.query(
      `UPDATE subscriptions SET status='active',updated_at=now()
       WHERE tenant_id=$1 AND status='read_only'`,
      [tenantId],
    );
    await client.query(
      `UPDATE tenants SET status='active',updated_at=now() WHERE id=$1`,
      [tenantId],
    );
    await client.query(
      `UPDATE provisioning_jobs SET status='succeeded',
       progress=jsonb_build_object('step','complete','database_mode',$2::text)
       WHERE id=$1`,
      [jobId,dbMode],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    await markProvisioningFailed(tenantId, jobId, error);
    throw error;
  } finally {
    client.release();
  }
}

await boss.start();
await boss.createQueue("platform_events");
await boss.createQueue("attendance_missed_punch_sweep");
await boss.schedule("attendance_missed_punch_sweep", "15 * * * *", {}, { tz: "UTC" });
await boss.work(
  "attendance_missed_punch_sweep",
  { batchSize: 1, pollingIntervalSeconds: 30 },
  async () => {
    const { closedCount } = await runMissedPunchOutSweep(parent);
    if (closedCount > 0) {
      console.info(JSON.stringify({
        time: new Date().toISOString(),
        level: "info",
        service: "platform-worker",
        message: "Closed missed punch-out sessions",
        closed_count: closedCount,
      }));
    }
  },
);
await boss.work<PlatformEvent>(
  "platform_events",
  { batchSize: 5, pollingIntervalSeconds: 2 },
  async (jobs) => {
    for (const job of jobs) {
      try {
        if (job.data.eventType === "tenant.provision.requested") {
          await provisionTrial(job.data);
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? "JOB_FAILED";
        console.error(JSON.stringify({
          time: new Date().toISOString(),
          level: "error",
          service: "platform-worker",
          event_id: job.data.eventId,
          message: "Platform job failed",
          code,
        }));
        throw error;
      }
    }
  },
);

console.info(JSON.stringify({
  time: new Date().toISOString(),
  level: "info",
  service: "platform-worker",
  message: "Platform worker started",
}));

void samplePlatformHealth();
monitorTimer = setInterval(() => { void samplePlatformHealth(); }, 60_000);

const shutdown = async () => {
  if (monitorTimer) clearInterval(monitorTimer);
  await boss.stop({ graceful: true, timeout: 10_000 });
  await parent.end();
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
