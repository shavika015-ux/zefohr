import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { hash } from "@node-rs/argon2";
import { Pool } from "pg";
import { passwordMeetsPolicy, passwordOptions } from "../auth/password-policy.js";
import { assignTenantUserRole } from "../security/tenant-role-provisioning.js";

class SetupError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string", default: "Workspace owner" },
      workspace: { type: "string", default: "HRMS Workspace" },
      "development-trial": { type: "boolean", default: false },
    },
    strict: true,
  });
  if (process.env.NODE_ENV === "production" || !values["development-trial"]) {
    throw new SetupError("EXPLICIT_DEVELOPMENT_TRIAL_REQUIRED");
  }
  const email = values.email?.trim().toLowerCase() ?? "";
  const name = values.name!.trim();
  const workspace = values.workspace!.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
      !name || name.length > 200 || !workspace || workspace.length > 200) {
    throw new SetupError("VALID_EMAIL_NAME_AND_WORKSPACE_REQUIRED");
  }
  const password = process.env.PLATFORM_INITIAL_OWNER_PASSWORD ?? "";
  if (!passwordMeetsPolicy(password)) {
    throw new SetupError("PASSWORD_MUST_MEET_PLATFORM_POLICY");
  }
  if (!process.env.PARENT_DATABASE_URL || !process.env.TRIAL_DATABASE_URL) {
    throw new SetupError("PLATFORM_DATABASE_CONNECTIONS_REQUIRED");
  }
  const parent = new Pool({ connectionString: process.env.PARENT_DATABASE_URL, max: 1, connectionTimeoutMillis: 10_000 });
  const trial = new Pool({ connectionString: process.env.TRIAL_DATABASE_URL, max: 1, connectionTimeoutMillis: 10_000 });
  try {
    const parentRole = await parent.query(
      `SELECT r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole
         OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relkind='r'
                     AND pg_has_role(current_user,c.relowner,'USAGE')) AS elevated
       FROM pg_roles r WHERE r.rolname=current_user`,
    );
    if (!parentRole.rows[0] || parentRole.rows[0].elevated) {
      throw new SetupError("RESTRICTED_PARENT_APPLICATION_ROLE_REQUIRED");
    }
    const trialSecurity = await trial.query(
      `SELECT count(*)::integer AS core_tables,
              bool_and(c.relrowsecurity AND c.relforcerowsecurity
                       AND NOT pg_has_role(current_user,c.relowner,'USAGE')
                       AND NOT r.rolsuper AND NOT r.rolbypassrls
                       AND NOT r.rolcreatedb AND NOT r.rolcreaterole
                       AND r.rolname=$1
                       AND EXISTS(SELECT 1 FROM pg_policies p
                                  WHERE p.schemaname=n.nspname AND p.tablename=c.relname
                                    AND p.policyname='tenant_isolation')) AS secure
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       CROSS JOIN pg_roles r
       WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN
         ('core_departments','core_designations','core_locations','core_employees',
          'core_employment_history','core_employee_documents')
         AND r.rolname=current_user`,
      [process.env.TRIAL_APP_ROLE],
    );
    if (trialSecurity.rows[0]?.core_tables !== 6 || !trialSecurity.rows[0]?.secure) {
      throw new SetupError("TRIAL_SCHEMA_AND_RLS_VALIDATION_REQUIRED");
    }
    const passwordHash = await hash(password, passwordOptions);
    const client = await parent.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`starter-owner:${email}`]);
      const prior = await client.query("SELECT 1 FROM users WHERE email_normalized=$1", [email]);
      if (prior.rowCount) throw new SetupError("ACCOUNT_ALREADY_EXISTS_NO_CHANGES_MADE");
      const plan = await client.query<{ trial_days: number }>("SELECT trial_days FROM plans WHERE code='trial'");
      const days = plan.rows[0]?.trial_days;
      if (!days || days < 1 || days > 365) throw new SetupError("EXISTING_TRIAL_CONFIGURATION_REQUIRED");
      const modules = await client.query<{ code: string; version: string }>(
        `SELECT code,version FROM modules WHERE is_enabled=true ORDER BY code`,
      );
      if (!modules.rows.some(module => module.code === "hrms_core")) {
        throw new SetupError("TRIAL_CORE_MODULE_REQUIRED");
      }
      const accountId = randomUUID();
      const tenantId = randomUUID();
      const userId = randomUUID();
      // This operator-created starter is not a completed company registration.
      // Unknown phone/company-size fields stay blank rather than being invented.
      await client.query(
        `INSERT INTO accounts(id,company_name,owner_name,email,email_normalized,phone,company_size)
         VALUES($1,$2,$3,$4,$4,'','')`,
        [accountId,workspace,name,email],
      );
      await client.query(
        `INSERT INTO tenants(id,account_id,name,slug,status,db_mode,is_demo)
         VALUES($1,$2,$3,$4,'active','shared',true)`,
        [tenantId,accountId,workspace,`starter-${tenantId}`],
      );
      await client.query(
        `INSERT INTO users(id,account_id,tenant_id,full_name,email,email_normalized,
                           role,status,password_hash,password_changed_at)
         VALUES($1,$2,$3,$4,$5,$5,'owner','active',$6,now())`,
        [userId,accountId,tenantId,name,email,passwordHash],
      );
      await client.query(
        `INSERT INTO tenant_databases(tenant_id,provider,status,schema_version)
         VALUES($1,'neon','ready','001_hrms_core')`,
        [tenantId],
      );
      await client.query(
        `INSERT INTO subscriptions(tenant_id,plan_code,status,trial_started_at,trial_ends_at,
                                   current_period_start,current_period_end,auto_renew)
         VALUES($1,'trial','trial',now(),now()+make_interval(days=>$2),
                now(),now()+make_interval(days=>$2),false)`,
        [tenantId,days],
      );
      for (const module of modules.rows) {
        await client.query(
          "INSERT INTO tenant_modules(tenant_id,module_code,enabled,enabled_at) VALUES($1,$2,true,now())",
          [tenantId,module.code],
        );
        await client.query(
          "INSERT INTO tenant_module_versions(tenant_id,module_code,version) VALUES($1,$2,$3)",
          [tenantId,module.code,module.version],
        );
      }
      await assignTenantUserRole(client,tenantId,userId,"owner");
      await client.query(
        `INSERT INTO provisioning_jobs(tenant_id,job_type,status,attempts,progress,started_at,finished_at)
         VALUES($1,'manual_starter_bootstrap','succeeded',1,
                '{"source":"operator_cli","database_mode":"shared","rls_verified":true}',now(),now())`,
        [tenantId],
      );
      await client.query(
        `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value)
         VALUES($1,$2,'owner.bootstrap','user',$3,
                '{"source":"operator_cli","role":"owner","starter_workspace":true}')`,
        [userId,tenantId,userId],
      );
      await client.query("COMMIT");
      console.log(JSON.stringify({ created: true, role: "owner", starterWorkspace: true, trialDays: days, paidBillingEnabled: false }));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await Promise.all([parent.end(),trial.end()]);
  }
}

main().catch(error => {
  // Driver/URL errors can contain credentials. Log only controlled codes.
  console.error(JSON.stringify({ created: false, code: error instanceof SetupError ? error.code : "OWNER_SETUP_FAILED" }));
  process.exitCode = 1;
});
