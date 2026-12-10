import { hash } from "@node-rs/argon2";
import { Pool, type PoolClient } from "pg";
import { parseArgs } from "node:util";
import { passwordMeetsPolicy, passwordOptions } from "../auth/password-policy.js";
import { assignTenantUserRole } from "../security/tenant-role-provisioning.js";

type UserRow = {
  id: string;
  tenant_id: string;
  account_id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
  password_hash: string | null;
};

type EmployeeRow = {
  employee_code: string;
  full_name: string;
  work_email: string | null;
};

type DemoLogin = {
  email: string;
  fullName: string;
  role: "owner" | "hr_admin" | "employee";
  employeeCode?: string;
};

class SetupError extends Error {
  constructor(readonly code: string) { super(code); }
}

const normalizeEmail = (value: string) => value.trim().toLowerCase();
const validEmail = (value: string) =>
  value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

async function assertRuntimeRole(pool: Pool, expectedDatabase: string, trial: boolean) {
  const result = await pool.query<{
    database_name: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    owns_app_tables: boolean;
  }>(
    `SELECT current_database() AS database_name,
            r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,
            EXISTS(
              SELECT 1 FROM pg_class c
              JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relkind IN ('r','p')
                AND (c.relname LIKE 'core_%' OR c.relname LIKE 'attendance_%'
                     OR c.relname LIKE 'leave_%' OR c.relname LIKE 'payroll_%'
                     OR c.relname='users')
                AND pg_has_role(r.oid,c.relowner,'USAGE')
            ) AS owns_app_tables
     FROM pg_roles r WHERE r.rolname=current_user`,
  );
  const role = result.rows[0];
  if (
    !role ||
    role.database_name !== expectedDatabase ||
    role.rolsuper ||
    role.rolbypassrls ||
    role.rolcreatedb ||
    role.rolcreaterole ||
    role.owns_app_tables
  ) {
    throw new SetupError(trial ? "TRIAL_RUNTIME_ROLE_NOT_RESTRICTED" : "PARENT_RUNTIME_ROLE_NOT_RESTRICTED");
  }
}

async function getActiveEmployees(trialPool: Pool, tenantId: string): Promise<EmployeeRow[]> {
  const client = await trialPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
    const result = await client.query<EmployeeRow>(
      `SELECT employee_code,full_name,work_email
       FROM core_employees
       WHERE status IN ('active','on_leave')
       ORDER BY employee_code`,
    );
    await client.query("COMMIT");
    return result.rows;
  } catch {
    try { await client.query("ROLLBACK"); } catch { /* Keep the original failure private. */ }
    throw new SetupError("TRIAL_EMPLOYEE_LOOKUP_FAILED");
  } finally {
    client.release();
  }
}

async function getDemoContext(parentPool: Pool, trialPool: Pool) {
  const adminResult = await parentPool.query<UserRow>(
    `SELECT id,tenant_id,account_id,full_name,email,role,status,password_hash
     FROM users WHERE email_normalized=$1`,
    ["admin@gifgor.in"],
  );
  const admin = adminResult.rows[0];
  if (!admin?.tenant_id || !admin.account_id) throw new SetupError("DEMO_ADMIN_ACCOUNT_NOT_FOUND");

  const tenantResult = await parentPool.query<{
    id: string;
    account_id: string;
    name: string;
    status: string;
    is_demo: boolean;
  }>(
    "SELECT id,account_id,name,status,is_demo FROM tenants WHERE id=$1",
    [admin.tenant_id],
  );
  const tenant = tenantResult.rows[0];
  if (
    !tenant ||
    tenant.id !== admin.tenant_id ||
    tenant.account_id !== admin.account_id ||
    tenant.status !== "active" ||
    !tenant.is_demo
  ) {
    throw new SetupError("TARGET_TENANT_IS_NOT_THE_ACTIVE_DEMO");
  }

  const userResult = await parentPool.query<UserRow>(
    `SELECT id,tenant_id,account_id,full_name,email,role,status,password_hash
     FROM users
     WHERE tenant_id=$1
       AND email_normalized=ANY($2::text[])
     ORDER BY email_normalized`,
    [tenant.id, ["hr@sofdev.com", "admin@gifgor.in", "hr@gifgor.in"]],
  );
  const users = new Map(userResult.rows.map((user) => [normalizeEmail(user.email), user]));
  const owner = users.get("hr@sofdev.com");
  const hrAdmin = users.get("admin@gifgor.in");
  const hrUser = users.get("hr@gifgor.in");
  if (
    !owner || owner.role !== "owner" || owner.status !== "active" ||
    !hrAdmin || hrAdmin.role !== "hr_admin" || !["pending", "active"].includes(hrAdmin.status) ||
    !hrUser || hrUser.role !== "hr_admin" || !["pending", "active"].includes(hrUser.status)
  ) {
    throw new SetupError("DEMO_OWNER_HR_OR_ADMIN_ACCOUNT_STATE_UNEXPECTED");
  }
  for (const user of [owner, hrAdmin, hrUser]) {
    if (user.account_id !== tenant.account_id) throw new SetupError("DEMO_USER_ACCOUNT_MISMATCH");
  }

  const employeeRows = await getActiveEmployees(trialPool, tenant.id);
  if (!employeeRows.length) throw new SetupError("NO_ACTIVE_DEMO_EMPLOYEES_FOUND");
  const seen = new Set<string>();
  const employeeLogins: DemoLogin[] = [];
  for (const employee of employeeRows) {
    const email = normalizeEmail(employee.work_email ?? "");
    if (!employee.full_name.trim() || !validEmail(email)) {
      throw new SetupError("ACTIVE_EMPLOYEE_MISSING_VALID_WORK_EMAIL");
    }
    if (seen.has(email)) throw new SetupError("DUPLICATE_ACTIVE_EMPLOYEE_EMAIL");
    seen.add(email);
    if (users.has(email)) continue;
    employeeLogins.push({
      email,
      fullName: employee.full_name.trim(),
      role: "employee",
      employeeCode: employee.employee_code,
    });
  }

  const logins: DemoLogin[] = [
    { email: owner.email, fullName: owner.full_name, role: "owner" },
    { email: hrAdmin.email, fullName: hrAdmin.full_name, role: "hr_admin" },
    { email: hrUser.email, fullName: hrUser.full_name, role: "hr_admin" },
    ...employeeLogins,
  ];
  return { tenant, owner, hrAdmin, hrUser, employeeRows, logins };
}

async function assertEmployeeAccountsAvailable(client: PoolClient, tenantId: string, logins: DemoLogin[]) {
  const employeeLogins = logins.filter((login) => login.role === "employee");
  if (!employeeLogins.length) return;
  const emails = employeeLogins.map((login) => login.email);
  const existing = await client.query<UserRow>(
    `SELECT id,tenant_id,account_id,full_name,email,role,status,password_hash
     FROM users
     WHERE email_normalized=ANY($1::text[])
     FOR UPDATE`,
    [emails],
  );
  const byEmail = new Map(existing.rows.map((user) => [normalizeEmail(user.email), user]));
  for (const login of employeeLogins) {
    const user = byEmail.get(login.email);
    if (!user) continue;
    if (user.tenant_id !== tenantId || user.role !== "employee") {
      throw new SetupError("EMPLOYEE_LOGIN_EMAIL_ALREADY_BELONGS_TO_ANOTHER_ACCOUNT");
    }
    if (!["pending", "active"].includes(user.status)) {
      throw new SetupError("EMPLOYEE_LOGIN_ACCOUNT_IS_NOT_ACTIVE_OR_PENDING");
    }
  }
}

async function assertSeatCapacity(client: PoolClient, tenantId: string, newEmployeeCount: number) {
  const result = await client.query<{
    limit: number | null;
    used: string;
    subscription_status: string;
  }>(
    `SELECT COALESCE(s.user_limit_override,NULLIF(p.limits->>'user_limit','')::integer) AS limit,
            s.status AS subscription_status,
            (SELECT count(*)::text FROM users u
             WHERE u.tenant_id=s.tenant_id
               AND u.status IN ('active','pending')
               AND u.role<>'platform_admin') AS used
     FROM subscriptions s JOIN plans p ON p.code=s.plan_code
     WHERE s.tenant_id=$1
     FOR UPDATE OF s`,
    [tenantId],
  );
  const subscription = result.rows[0];
  if (!subscription) throw new SetupError("DEMO_SUBSCRIPTION_NOT_FOUND");
  if (["read_only", "suspended", "cancelled"].includes(subscription.subscription_status)) {
    throw new SetupError("DEMO_SUBSCRIPTION_DOES_NOT_ALLOW_NEW_USERS");
  }
  if (subscription.limit !== null && Number(subscription.used) + newEmployeeCount > subscription.limit) {
    throw new SetupError("DEMO_SUBSCRIPTION_USER_LIMIT_WOULD_BE_EXCEEDED");
  }
}

async function saveTrialLogins(
  parentPool: Pool,
  tenantId: string,
  accountId: string,
  actorId: string,
  logins: DemoLogin[],
  passwordHash: string,
) {
  const client = await parentPool.connect();
  const resulting: Array<{ email: string; role: string }> = [];
  let stage = "begin_transaction";
  try {
    await client.query("BEGIN");
    stage = "lock_demo_owner";
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`trial-demo-logins:${tenantId}`]);
    const owner = await client.query(
      "SELECT 1 FROM users WHERE id=$1 AND tenant_id=$2 AND role='owner' FOR UPDATE",
      [actorId, tenantId],
    );
    if (!owner.rowCount) throw new SetupError("DEMO_OWNER_CHANGED_DURING_SETUP");
    stage = "validate_employee_accounts";
    await assertEmployeeAccountsAvailable(client, tenantId, logins);

    const employeeLogins = logins.filter((login) => login.role === "employee");
    stage = "lock_existing_accounts";
    const existingResult = await client.query<UserRow>(
      `SELECT id,tenant_id,account_id,full_name,email,role,status,password_hash
       FROM users WHERE tenant_id=$1 AND email_normalized=ANY($2::text[])
       FOR UPDATE`,
      [tenantId, logins.map((login) => login.email)],
    );
    const existing = new Map(existingResult.rows.map((user) => [normalizeEmail(user.email), user]));
    const newEmployeeCount = employeeLogins.filter((login) => !existing.has(login.email)).length;
    stage = "validate_subscription_seats";
    await assertSeatCapacity(client, tenantId, newEmployeeCount);

    for (const login of logins) {
      let user = existing.get(login.email);
      const wasCreated = !user;
      if (!user) {
        if (login.role !== "employee") throw new SetupError("EXPECTED_DEMO_ACCOUNT_MISSING");
        stage = "create_employee_account";
        const inserted = await client.query<UserRow>(
          `INSERT INTO users(account_id,tenant_id,full_name,email,email_normalized,role,status,password_hash,password_changed_at)
           VALUES($1,$2,$3,$4,$5,'employee','active',$6,now())
           RETURNING id,tenant_id,account_id,full_name,email,role,status,password_hash`,
          [accountId, tenantId, login.fullName, login.email, login.email, passwordHash],
        );
        user = inserted.rows[0];
        stage = "assign_employee_role";
        await assignTenantUserRole(client, tenantId, user.id, "employee");
      } else {
        if (
          user.tenant_id !== tenantId ||
          user.account_id !== accountId ||
          user.role !== login.role ||
          !["pending", "active"].includes(user.status)
        ) {
          throw new SetupError("DEMO_LOGIN_ACCOUNT_CHANGED_DURING_SETUP");
        }
        stage = "update_login_credentials";
        await client.query(
          `UPDATE users SET password_hash=$2,status='active',
             password_changed_at=now(),updated_at=now()
           WHERE id=$1 AND tenant_id=$3`,
          [user.id, passwordHash, tenantId],
        );
      }
      stage = "revoke_refresh_sessions";
      await client.query(
        `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE user_id=$1`,
        [user.id],
      );
      stage = "consume_password_setup_tokens";
      await client.query(
        `UPDATE otp_codes SET consumed_at=COALESCE(consumed_at,now())
         WHERE user_id=$1 AND purpose='password_setup' AND consumed_at IS NULL`,
        [user.id],
      );
      stage = "append_audit_record";
      await client.query(
        `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value)
         VALUES($1,$2,$3,'user',$4,$5::jsonb,$6::jsonb)`,
        [
          actorId,
          tenantId,
          wasCreated ? "hrms.demo_user.created" : "auth.demo_password_reset",
          user.id,
          JSON.stringify({ role: user.role, status: wasCreated ? "not_created" : user.status }),
          JSON.stringify({ role: user.role, status: "active", shared_trial_password: true }),
        ],
      );
      resulting.push({ email: user.email, role: user.role });
    }

    stage = "commit_transaction";
    await client.query("COMMIT");
    return resulting;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Preserve the original failure. */ }
    if (error instanceof SetupError) throw error;
    const pgCode = error && typeof error === "object" && "code" in error &&
      typeof error.code === "string" ? error.code : "UNKNOWN";
    throw new SetupError(`TRIAL_LOGIN_UPDATE_FAILED_${stage}_${pgCode}`);
  } finally {
    client.release();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: "boolean", default: false },
      "development-trial": { type: "boolean", default: false },
    },
    strict: true,
  });
  if (process.env.NODE_ENV === "production" || !values["development-trial"]) {
    throw new SetupError("EXPLICIT_NONPRODUCTION_TRIAL_REQUIRED");
  }
  const password = process.env.HRMS_DEMO_SHARED_PASSWORD ?? "";
  if (!passwordMeetsPolicy(password)) throw new SetupError("HRMS_DEMO_SHARED_PASSWORD_DOES_NOT_MEET_POLICY");
  if (!process.env.PARENT_DATABASE_URL || !process.env.TRIAL_DATABASE_URL) {
    throw new SetupError("RUNTIME_DATABASE_CONNECTIONS_REQUIRED");
  }

  const parentPool = new Pool({ connectionString: process.env.PARENT_DATABASE_URL, max: 1, application_name: "zefohr-demo-login-setup" });
  const trialPool = new Pool({ connectionString: process.env.TRIAL_DATABASE_URL, max: 1, application_name: "zefohr-demo-login-setup" });
  try {
    await assertRuntimeRole(parentPool, "zefohr_control_plane", false);
    await assertRuntimeRole(trialPool, "zefohr_trials", true);
    const context = await getDemoContext(parentPool, trialPool);
    if (!values.apply) {
      console.log(JSON.stringify({
        dryRun: true,
        tenant: context.tenant.name,
        existingAccounts: 3,
        employeeRecords: context.employeeRows.length,
        employeeLoginsToCreate: context.logins.filter((login) => login.role === "employee").length,
        accountsToUpdate: context.logins.filter((login) => login.role !== "employee").map(({ email, role }) => ({ email, role })),
        employeeLogins: context.logins.filter((login) => login.role === "employee").map(({ email, role }) => ({ email, role })),
      }));
      return;
    }
    const passwordHash = await hash(password, passwordOptions);
    const accounts = await saveTrialLogins(
      parentPool,
      context.tenant.id,
      context.tenant.account_id,
      context.owner.id,
      context.logins,
      passwordHash,
    );
    console.log(JSON.stringify({ success: true, accounts }));
  } finally {
    await Promise.all([parentPool.end(), trialPool.end()]);
  }
}

main().catch((error: unknown) => {
  const code = error instanceof SetupError ? error.code : "CONFIGURATION_OR_DATABASE_ERROR";
  console.error(`Trial demo login setup failed (${code}). No password value was logged.`);
  process.exitCode = 1;
});
