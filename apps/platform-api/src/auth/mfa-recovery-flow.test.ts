import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PlatformDatabase } from "../database/platform-database.js";
import { AuthService } from "./auth.service.js";
import { hashMfaRecoveryCode } from "./mfa-recovery-codes.js";

test("a recovery code completes MFA once, creates a session, and records its use", async (context) => {
  const previousHmacSecret = process.env.OTP_HMAC_SECRET;
  const previousJwtSecret = process.env.JWT_SIGNING_SECRET;
  process.env.OTP_HMAC_SECRET = "test-only-otp-hmac-secret-at-least-32-bytes";
  process.env.JWT_SIGNING_SECRET = "test-only-jwt-signing-secret-at-least-32-bytes";
  context.after(() => {
    if (previousHmacSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = previousHmacSecret;
    if (previousJwtSecret === undefined) delete process.env.JWT_SIGNING_SECRET;
    else process.env.JWT_SIGNING_SECRET = previousJwtSecret;
  });

  const userId = "dba24b04-b0e4-4bd9-a48f-d0e244b029ca";
  const tenantId = "0ab9f517-2d14-485b-894b-3858c6404ea2";
  const recoveryCode = "A1B2C3D4-E5F60718-192A3B4C-5D6E7F80";
  const storedHash = hashMfaRecoveryCode(recoveryCode)!;
  const tokens = ["challenge-token-first-0000000000000000", "challenge-token-second-000000000000000"];
  const challenges = new Map(tokens.map((token, index) => [
    createHash("sha256").update(token).digest("hex"),
    { id: `challenge-${index + 1}`, consumed: false },
  ]));
  let recoveryCodeUsed = false;
  let recoveryUseAudits = 0;

  const database = {
    transaction: async (work: (client: { query: (sql: string, values?: readonly unknown[]) => Promise<unknown> }) => Promise<unknown>) => {
      const client = {
        query: async (sql: string, values: readonly unknown[] = []) => {
          if (sql.includes("FROM auth_mfa_challenges c JOIN users u")) {
            const challengeHash = Buffer.isBuffer(values[0]) ? values[0].toString("hex") : String(values[0]);
            const challenge = challenges.get(challengeHash);
            if (!challenge || challenge.consumed) return { rows: [], rowCount: 0 };
            return {
              rows: [{
                id: userId, challenge_id: challenge.id, user_id: userId,
                attempts: 0, expires_at: new Date(Date.now() + 60_000),
                consumed_at: null, ip_address: "192.0.2.10", user_agent: "Test browser",
                mfa_secret_ciphertext: null, mfa_secret_nonce: null, mfa_secret_tag: null,
                mfa_last_used_step: null, active: true, full_name: "Platform Admin",
                email: "admin@example.com", role: "platform_admin", tenant_id: tenantId,
                workspace_name: "Example", credential_version: "0",
              }],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM auth_mfa_recovery_codes")) {
            const suppliedHash = values[1] as Buffer;
            return !recoveryCodeUsed && suppliedHash.equals(storedHash)
              ? { rows: [{ id: "recovery-code-1" }], rowCount: 1 }
              : { rows: [], rowCount: 0 };
          }
          if (sql.includes("UPDATE auth_mfa_recovery_codes SET used_at")) {
            recoveryCodeUsed = true;
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes("INSERT INTO audit_log")) {
            if (sql.includes("auth.mfa.recovery_code.used")) recoveryUseAudits++;
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes("UPDATE auth_mfa_challenges SET consumed_at")) {
            const challenge = [...challenges.values()].find((item) => item.id === values[0]);
            if (challenge) challenge.consumed = true;
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes("FOR UPDATE OF u")) {
            return {
              rows: [{
                tenant_id: tenantId, role: "platform_admin", status: "active",
                workspace_name: "Example", credential_version: "0",
              }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 1 };
        },
      };
      return work(client);
    },
  } as unknown as PlatformDatabase;

  const auth = new AuthService(database, {} as never);
  const first = await auth.completeMfaLogin(tokens[0], recoveryCode);
  assert.equal(first.user.id, userId);
  assert.equal(recoveryUseAudits, 1);
  await assert.rejects(auth.completeMfaLogin(tokens[1], recoveryCode));
  assert.equal(recoveryUseAudits, 1);
});
