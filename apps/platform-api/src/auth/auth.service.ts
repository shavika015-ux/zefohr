import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { randomBytes, randomUUID, createHmac, createHash } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { PlatformDatabase } from "../database/platform-database.js";
import { createAccessToken } from "./session-token.js";
import { ConfiguredEmailProvider } from "../signup/email-provider.js";
import { passwordMeetsPolicy, passwordOptions } from "./password-policy.js";
const genericLoginError = () => new UnauthorizedException("Invalid email or employee ID, or password.");
const normalizeIdentifier = (value: string) =>
  value.includes("@") ? value.trim().toLowerCase() : value.trim().toUpperCase();
const normalizeEmail = (email: string) => email.trim().toLowerCase();
export function resolveUniqueEmployeeLoginUser<T>(matches: T[]) {
  return matches.length === 1 ? matches[0] : undefined;
}

const hmacSecret = () => {
  const secret = process.env.OTP_HMAC_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("OTP_HMAC_SECRET must contain at least 32 bytes.");
  }
  return secret;
};

const hashValue = (purpose: string, value: string) =>
  createHmac("sha256", hmacSecret()).update(`${purpose}:${value}`).digest();

const refreshTokenHash = (token: string) =>
  createHash("sha256").update(token).digest();

const newOpaqueToken = () => randomBytes(32).toString("base64url");

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  user: {
    id: string;
    tenantId: string | null;
    workspaceName: string | null;
    fullName: string;
    email: string;
    role: string;
  };
}

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(ConfiguredEmailProvider) private readonly emailProvider: ConfiguredEmailProvider,
  ) {}

  async login(identifierInput: string, password: string, ip: string): Promise<AuthSession> {
    const identifier = normalizeIdentifier(identifierInput);
    const email = identifier.toLowerCase();
    const isEmail = identifier.includes("@");
    const emailBucket = hashValue(isEmail ? "login-email" : "login-employee-id", identifier).toString("hex");
    const ipBucket = hashValue("login-ip", ip || "unknown").toString("hex");
    const rateResult = await this.database.transaction(async (client) => {
      const emailCount = await client.query<{ blocked: boolean }>(
        `INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count)
         VALUES($1,date_trunc('hour',now()),1)
         ON CONFLICT(bucket_key,window_start) DO UPDATE
         SET request_count=rate_limit_buckets.request_count+1,
             blocked_until=CASE
               WHEN rate_limit_buckets.request_count+1>=10
               THEN now()+interval '15 minutes'
               ELSE rate_limit_buckets.blocked_until END
         RETURNING COALESCE(blocked_until>now(),false) AS blocked`,
        [`login_email:${emailBucket}`],
      );
      const ipCount = await client.query<{ blocked: boolean }>(
        `INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count)
         VALUES($1,date_trunc('hour',now()),1)
         ON CONFLICT(bucket_key,window_start) DO UPDATE
         SET request_count=rate_limit_buckets.request_count+1,
             blocked_until=CASE
               WHEN rate_limit_buckets.request_count+1>=60
               THEN now()+interval '15 minutes'
               ELSE rate_limit_buckets.blocked_until END
         RETURNING COALESCE(blocked_until>now(),false) AS blocked`,
        [`login_ip:${ipBucket}`],
      );
      const locked = await client.query(
        `SELECT 1 FROM auth_login_failures
         WHERE email_hash=$1 AND blocked_until>now()`,
        [emailBucket],
      );
      const userColumns = `u.id,u.tenant_id,u.full_name,u.email,u.email_normalized,u.role,u.status,u.password_hash,
        t.name AS workspace_name,
        COALESCE(((extract(epoch FROM password_changed_at)*1000000)::bigint)::text,'0') AS credential_version`;
      const userResult = isEmail
        ? await client.query<{
            id: string;
            tenant_id: string | null;
            full_name: string;
            email: string;
            email_normalized: string;
            role: string;
            status: string;
            password_hash: string | null;
            credential_version: string;
            workspace_name: string | null;
          }>(
            `SELECT ${userColumns}
             FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
             WHERE u.email_normalized=$1`,
            [email],
          )
        : await client.query<{
        id: string;
        tenant_id: string | null;
        full_name: string;
        email: string;
        email_normalized: string;
        role: string;
        status: string;
        password_hash: string | null;
        credential_version: string;
        workspace_name: string | null;
      }>(
        `SELECT ${userColumns}
         FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
         WHERE upper(u.employee_code)=upper($1)
         LIMIT 2`,
        [identifier],
      ).catch((error: unknown) => {
        if (error && typeof error === "object" && "code" in error && error.code === "42703") {
          return { rows: [] as Array<{
            id: string; tenant_id: string | null; full_name: string; email: string;
            email_normalized: string; role: string; status: string; password_hash: string | null;
            credential_version: string; workspace_name: string | null;
          }> };
        }
        throw error;
      });
      const matchedUser = isEmail
        ? userResult.rows[0]
        : resolveUniqueEmployeeLoginUser(userResult.rows);
      return {
        blocked:
          Boolean(emailCount.rows[0]?.blocked) ||
          Boolean(ipCount.rows[0]?.blocked) ||
          Boolean(locked.rowCount),
        user: matchedUser,
      };
    });

    if (rateResult.blocked) throw genericLoginError();
    const dummyHash = await (this.dummyHash ??= hash(
      "not-a-real-password-used-for-timing",
      passwordOptions,
    ));
    const user = rateResult.user;
    const passwordMatches = await verify(
      user?.password_hash ?? dummyHash,
      password,
      passwordOptions,
    ).catch(() => false);
    if (
      rateResult.blocked ||
      !user ||
      user.status !== "active" ||
      !user.password_hash ||
      !passwordMatches
    ) {
      await this.recordFailedLogin(emailBucket);
      throw genericLoginError();
    }
    await this.clearFailedLogin(emailBucket);
    return this.createSession(user);
  }

  async rotateRefreshToken(token: string): Promise<AuthSession> {
    const tokenHash = refreshTokenHash(token);
    const result = await this.database.transaction(async (client) => {
      const found = await client.query<{
        id: string;
        family_id: string;
        expires_at: Date;
        used_at: Date | null;
        revoked_at: Date | null;
        user_id: string;
      }>(
        `SELECT id,family_id,expires_at,used_at,revoked_at,user_id
         FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE`,
        [tokenHash],
      );
      const stored = found.rows[0];
      if (!stored) return { error: true as const };
      if (stored.used_at) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
           WHERE family_id=$1`,
          [stored.family_id],
        );
        return { error: true as const };
      }
      if (stored.revoked_at || new Date(stored.expires_at).getTime() <= Date.now()) {
        return { error: true as const };
      }
      const userResult = await client.query<{
        id: string;
        tenant_id: string | null;
        full_name: string;
        email: string;
        role: string;
        status: string;
        credential_version: string;
        workspace_name: string | null;
      }>(
        `SELECT u.id,u.tenant_id,u.full_name,u.email,u.role,u.status,t.name AS workspace_name,
                COALESCE(((extract(epoch FROM password_changed_at)*1000000)::bigint)::text,'0')
                  AS credential_version
         FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
         WHERE u.id=$1 FOR UPDATE OF u`,
        [stored.user_id],
      );
      const user = userResult.rows[0];
      if (!user || user.status !== "active") return { error: true as const };
      const refreshToken = newOpaqueToken();
      const csrfToken = newOpaqueToken();
      await client.query(
        `UPDATE refresh_tokens SET used_at=now() WHERE id=$1`,
        [stored.id],
      );
      await client.query(
        `INSERT INTO refresh_tokens(user_id,token_hash,family_id,expires_at)
         VALUES($1,$2,$3,now()+interval '7 days')`,
        [user.id,refreshTokenHash(refreshToken),stored.family_id],
      );
      return { user, refreshToken, csrfToken, error: false as const };
    });
    if (result.error) throw new UnauthorizedException("Session expired. Sign in again.");
    return {
      accessToken: createAccessToken({
        userId: result.user.id,
        tenantId: result.user.tenant_id,
        role: result.user.role,
        credentialVersion: result.user.credential_version,
      }),
      refreshToken: result.refreshToken,
      csrfToken: result.csrfToken,
      user: {
        id: result.user.id,
        tenantId: result.user.tenant_id,
        workspaceName: result.user.workspace_name,
        fullName: result.user.full_name,
        email: result.user.email,
        role: result.user.role,
      },
    };
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    await this.database.query(
      `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
       WHERE token_hash=$1`,
      [refreshTokenHash(refreshToken)],
    );
  }

  async completePasswordSetup(token: string, password: string, ip: string) {
    this.assertPasswordPolicy(password);
    const suppliedHash = hashValue("password_setup", token);
    const ipBucket = hashValue("password_setup_ip", ip || "unknown").toString("hex");
    const rate = await this.database.query<{ request_count: number }>(
      `INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count)
       VALUES($1,date_trunc('hour',now()),1)
       ON CONFLICT(bucket_key,window_start) DO UPDATE
       SET request_count=rate_limit_buckets.request_count+1
       RETURNING request_count`,
      [`password_setup:${ipBucket}`],
    );
    if (Number(rate.rows[0]?.request_count) > 10) {
      throw new UnauthorizedException("This password setup link is invalid or expired.");
    }
    const tokenCheck = await this.database.query(
      `SELECT u.id
       FROM otp_codes o
       JOIN users u ON u.id=o.user_id
       JOIN tenants t ON t.id=u.tenant_id
       JOIN tenant_databases d ON d.tenant_id=t.id
       WHERE o.purpose='password_setup' AND o.code_hash=$1
         AND o.consumed_at IS NULL AND o.expires_at>now()
         AND u.status='pending' AND t.status='active' AND d.status='ready'
       LIMIT 1`,
      [suppliedHash],
    );
    if (!tokenCheck.rowCount) {
      const pending = await this.database.query(
        `SELECT 1 FROM otp_codes o
         JOIN users u ON u.id=o.user_id
         JOIN tenants t ON t.id=u.tenant_id
         JOIN tenant_databases d ON d.tenant_id=t.id
         WHERE o.purpose='password_setup' AND o.code_hash=$1
           AND o.consumed_at IS NULL AND o.expires_at>now()
           AND u.status='pending' AND (t.status<>'active' OR d.status<>'ready')
         LIMIT 1`,
        [suppliedHash],
      );
      if (pending.rowCount) {
        throw new ConflictException("Your workspace is still being prepared. Try this link again shortly.");
      }
      throw new UnauthorizedException("This password setup link is invalid or expired.");
    }
    const passwordHash = await hash(password, passwordOptions);
    const updated = await this.database.transaction(async (client) => {
      const result = await client.query<{ user_id: string }>(
        `SELECT o.user_id
         FROM otp_codes o
         JOIN users u ON u.id=o.user_id
         JOIN tenants t ON t.id=u.tenant_id
         JOIN tenant_databases d ON d.tenant_id=t.id
         WHERE o.purpose='password_setup' AND o.code_hash=$1
           AND o.consumed_at IS NULL AND o.expires_at>now()
           AND u.status='pending' AND t.status='active' AND d.status='ready'
         ORDER BY o.created_at DESC LIMIT 1
         FOR UPDATE OF o,u,t,d`,
        [suppliedHash],
      );
      const record = result.rows[0];
      if (!record) return false;
      await client.query(
        `UPDATE otp_codes SET consumed_at=now()
         WHERE user_id=$1 AND purpose='password_setup' AND consumed_at IS NULL`,
        [record.user_id],
      );
      const activated = await client.query(
        `UPDATE users u SET password_hash=$2,status='active',
            password_changed_at=now(),updated_at=now()
         FROM tenants t JOIN tenant_databases d ON d.tenant_id=t.id
         WHERE u.id=$1 AND u.status='pending' AND u.tenant_id=t.id
           AND t.status='active' AND d.status='ready'`,
        [record.user_id,passwordHash],
      );
      if (!activated.rowCount) return false;
      await client.query(
        `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE user_id=$1`,
        [record.user_id],
      );
      return true;
    });
    if (!updated) throw new UnauthorizedException("This password setup link is invalid or expired.");
    return { success: true, message: "Password set. You can now sign in." };
  }

  async sendPasswordSetupInvitation(user: {
    id: string;
    email: string;
    fullName: string;
    workspaceName: string;
    roleLabel: string;
  }) {
    let websiteUrl: string;
    try {
      this.emailProvider.assertReady();
      websiteUrl =
        process.env.WEBSITE_PUBLIC_URL ??
        (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
      if (!websiteUrl) return false;
      const base = new URL(websiteUrl);
      if (process.env.NODE_ENV === "production" && base.protocol !== "https:") return false;
    } catch {
      return false;
    }

    const token = newOpaqueToken();
    const setupUrl = new URL("/platform/set-password", websiteUrl);
    setupUrl.searchParams.set("token", token);
    await this.database.transaction(async (client) => {
      const pending = await client.query(
        `SELECT 1 FROM users
         WHERE id=$1 AND email_normalized=$2 AND status='pending'
         FOR UPDATE`,
        [user.id, normalizeEmail(user.email)],
      );
      if (!pending.rowCount) {
        throw new UnauthorizedException("This invitation is no longer available.");
      }
      await client.query(
        `UPDATE otp_codes SET consumed_at=now()
         WHERE user_id=$1 AND purpose='password_setup' AND consumed_at IS NULL`,
        [user.id],
      );
      await client.query(
        `INSERT INTO otp_codes(user_id,purpose,code_hash,expires_at)
         VALUES($1,'password_setup',$2,now()+interval '24 hours')`,
        [user.id, hashValue("password_setup", token)],
      );
    });

    const fullName = user.fullName.replace(/\s+/g, " ").trim().slice(0, 160);
    const workspaceName = user.workspaceName.replace(/\s+/g, " ").trim().slice(0, 160);
    try {
      await this.emailProvider.send({
        to: user.email,
        subject: `Invitation to ${workspaceName}`,
        text: `Hello ${fullName},\n\nYou have been invited to ${workspaceName} as ${user.roleLabel}. Set your ZefoHR password using this one-time link (valid for 24 hours):\n${setupUrl.toString()}\n\nIf you did not expect this invitation, you can ignore this email.`,
      });
      return true;
    } catch {
      return false;
    }
  }

  async resendPasswordSetup(emailInput: string, ip: string) {
    this.emailProvider.assertReady();
    const email = normalizeEmail(emailInput);
    const emailHash = hashValue("password_resend_email", email).toString("hex");
    const ipHash = hashValue("password_resend_ip", ip || "unknown").toString("hex");
    const buckets = await this.database.query<{ allowed: boolean }>(
      `WITH email_bucket AS (
         INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count)
         VALUES($1,date_trunc('hour',now()),1)
         ON CONFLICT(bucket_key,window_start) DO UPDATE
         SET request_count=rate_limit_buckets.request_count+1
         RETURNING request_count
       ), ip_bucket AS (
         INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count)
         VALUES($2,date_trunc('hour',now()),1)
         ON CONFLICT(bucket_key,window_start) DO UPDATE
         SET request_count=rate_limit_buckets.request_count+1
         RETURNING request_count
       )
       SELECT ((SELECT request_count FROM email_bucket)<=3
         AND (SELECT request_count FROM ip_bucket)<=20) AS allowed`,
      [`password_resend_email:${emailHash}`,`password_resend_ip:${ipHash}`],
    );
    if (buckets.rows[0]?.allowed) {
      const found = await this.database.query<{ id: string; full_name: string }>(
        `SELECT id,full_name FROM users
         WHERE email_normalized=$1 AND status='pending'
         ORDER BY created_at DESC LIMIT 1`,
        [email],
      );
      const user = found.rows[0];
      if (user) {
        const websiteUrl =
          process.env.WEBSITE_PUBLIC_URL ??
          (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
        if (websiteUrl) {
          const token = newOpaqueToken();
          await this.database.transaction(async (client) => {
            await client.query(
              `UPDATE otp_codes SET consumed_at=now()
               WHERE user_id=$1 AND purpose='password_setup' AND consumed_at IS NULL`,
              [user.id],
            );
            await client.query(
              `INSERT INTO otp_codes(user_id,purpose,code_hash,expires_at)
               VALUES($1,'password_setup',$2,now()+interval '24 hours')`,
              [user.id,hashValue("password_setup",token)],
            );
          });
          const link = new URL("/platform/set-password", websiteUrl);
          link.searchParams.set("token", token);
          await this.emailProvider.send({
            to: email,
            subject: "Set your ZefoHR account password",
            text: `Hello ${user.full_name},\n\nSet your ZefoHR password using this one-time link (valid for 24 hours):\n${link.toString()}`,
          }).catch(() => undefined);
        }
      }
    }
    return {
      accepted: true,
      message: "If password setup is available for that address, an email will be sent.",
    };
  }

  private async createSession(user: {
    id: string;
    tenant_id: string | null;
    full_name: string;
    email: string;
    role: string;
    credential_version: string;
    workspace_name: string | null;
  }) {
    const refreshToken = newOpaqueToken();
    const csrfToken = newOpaqueToken();
    await this.database.transaction(async (client) => {
      // A reset must not race password verification and leave a new refresh
      // session behind after its revocation query has completed.
      const current = await client.query(
        `SELECT u.tenant_id,u.role,u.status,t.name AS workspace_name,
                COALESCE(((extract(epoch FROM password_changed_at)*1000000)::bigint)::text,'0')
                  AS credential_version
         FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
         WHERE u.id=$1 FOR UPDATE OF u`,
        [user.id],
      );
      const row = current.rows[0];
      if (!row || row.status !== "active" || row.role !== user.role ||
          row.tenant_id !== user.tenant_id || row.credential_version !== user.credential_version) {
        throw genericLoginError();
      }
      await client.query(
        `INSERT INTO refresh_tokens(user_id,token_hash,family_id,expires_at)
         VALUES($1,$2,$3,now()+interval '7 days')`,
        [user.id,refreshTokenHash(refreshToken),randomUUID()],
      );
    });
    return {
      accessToken: createAccessToken({
        userId: user.id,
        tenantId: user.tenant_id,
        role: user.role,
        credentialVersion: user.credential_version,
      }),
      refreshToken,
      csrfToken,
      user: {
        id: user.id,
        tenantId: user.tenant_id,
        workspaceName: user.workspace_name,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
      },
    };
  }

  private assertPasswordPolicy(password: string) {
    if (!passwordMeetsPolicy(password)) {
      throw new UnauthorizedException(
        "Choose a password with at least 12 characters, including upper and lower case letters and a number.",
      );
    }
  }

  private async recordFailedLogin(emailHash: string) {
    await this.database.query(
      `INSERT INTO auth_login_failures(email_hash,failure_count,window_started_at)
       VALUES($1,1,now())
       ON CONFLICT(email_hash) DO UPDATE
       SET failure_count=CASE
             WHEN auth_login_failures.window_started_at<now()-interval '15 minutes' THEN 1
             ELSE auth_login_failures.failure_count+1 END,
           window_started_at=CASE
             WHEN auth_login_failures.window_started_at<now()-interval '15 minutes' THEN now()
             ELSE auth_login_failures.window_started_at END,
           blocked_until=CASE
             WHEN auth_login_failures.window_started_at<now()-interval '15 minutes' THEN NULL
             WHEN auth_login_failures.failure_count+1>=5 THEN now()+interval '15 minutes'
             ELSE auth_login_failures.blocked_until END`,
      [emailHash],
    );
  }

  private async clearFailedLogin(emailHash: string) {
    await this.database.query(
      `DELETE FROM auth_login_failures WHERE email_hash=$1`,
      [emailHash],
    );
  }
}
