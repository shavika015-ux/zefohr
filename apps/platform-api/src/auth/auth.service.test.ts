import test from "node:test";
import assert from "node:assert/strict";
import { hash } from "@node-rs/argon2";
import type { PlatformDatabase } from "../database/platform-database.js";
import { AuthService } from "./auth.service.js";
import { passwordOptions } from "./password-policy.js";

test("employee ID and password create the same tenant-scoped session as email sign-in", async () => {
  const previousHmacSecret = process.env.OTP_HMAC_SECRET;
  const previousJwtSecret = process.env.JWT_SIGNING_SECRET;
  process.env.OTP_HMAC_SECRET = "test-only-otp-hmac-secret-at-least-32-bytes";
  process.env.JWT_SIGNING_SECRET = "test-only-jwt-signing-secret-at-least-32-bytes";
  try {
    const password = "EmployeePass123";
    const passwordHash = await hash(password, passwordOptions);
    const user = {
      id: "dba24b04-b0e4-4bd9-a48f-d0e244b029ca",
      tenant_id: "0ab9f517-2d14-485b-894b-3858c6404ea2",
      full_name: "Demo Employee",
      email: "employee@example.com",
      email_normalized: "employee@example.com",
      role: "employee",
      status: "active",
      password_hash: passwordHash,
      credential_version: "0",
      workspace_name: "Demo Workspace",
    };
    let employeeLookup: { sql: string; values: readonly unknown[] } | undefined;
    let refreshInsert: { sql: string; values: readonly unknown[] } | undefined;
    let signInAudit: { sql: string; values: readonly unknown[] } | undefined;
    let transactionCount = 0;
    const database = {
      transaction: async (work: (client: { query: (sql: string, values?: readonly unknown[]) => Promise<unknown> }) => Promise<unknown>) => {
        transactionCount++;
        const client = {
          query: async (sql: string, values: readonly unknown[] = []) => {
            if (sql.includes("INSERT INTO rate_limit_buckets")) {
              return { rows: [{ blocked: false }], rowCount: 1 };
            }
            if (sql.includes("FROM auth_login_failures")) return { rows: [], rowCount: 0 };
            if (sql.includes("upper(u.employee_code)")) {
              employeeLookup = { sql, values };
              return { rows: [user], rowCount: 1 };
            }
            if (sql.includes("FROM users u LEFT JOIN tenants")) {
              return { rows: [user], rowCount: 1 };
            }
            if (sql.includes("FOR UPDATE OF u")) {
              return {
                rows: [{
                  tenant_id: user.tenant_id,
                  role: user.role,
                  status: user.status,
                  workspace_name: user.workspace_name,
                  credential_version: user.credential_version,
                }],
                rowCount: 1,
              };
            }
            if (sql.includes("INSERT INTO refresh_tokens")) {
              refreshInsert = { sql, values };
              return { rows: [], rowCount: 1 };
            }
            if (sql.includes("auth.sign_in.succeeded")) {
              signInAudit = { sql, values };
              return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          },
        };
        return work(client);
      },
      query: async () => ({ rows: [], rowCount: 1 }),
    } as unknown as PlatformDatabase;

    const session = await new AuthService(database, {} as never).login("emp001", password, "");
    assert.equal("mfa_required" in session, false);
    if ("mfa_required" in session) throw new Error("This test account should not require MFA.");

    assert.match(employeeLookup?.sql ?? "", /upper\(u\.employee_code\)=upper\(\$1\)/);
    assert.deepEqual(employeeLookup?.values, ["EMP001"]);
    assert.match(refreshInsert?.sql ?? "", /NULLIF\(\$4::text,''\)::inet/);
    assert.equal(refreshInsert?.values[3], "");
    assert.match(signInAudit?.sql ?? "", /entity_id,\s*ip_address\)[\s\S]*VALUES\(\$1,\$2,'auth\.sign_in\.succeeded','account',\$3,NULLIF\(\$4::text,''\)::inet\)/);
    assert.deepEqual(signInAudit?.values, [user.id,user.tenant_id,user.id,""]);
    assert.equal(session.user.id, user.id);
    assert.equal(session.user.tenantId, user.tenant_id);
    assert.equal(transactionCount, 2);
  } finally {
    if (previousHmacSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = previousHmacSecret;
    if (previousJwtSecret === undefined) delete process.env.JWT_SIGNING_SECRET;
    else process.env.JWT_SIGNING_SECRET = previousJwtSecret;
  }
});
