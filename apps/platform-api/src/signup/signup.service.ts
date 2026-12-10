import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import { asc, desc, eq, sql } from "drizzle-orm";
import {
  createHmac,
  createHash,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { PlatformDatabase } from "../database/platform-database.js";
import { planModules, plans } from "../database/schema.js";
import { ConfiguredEmailProvider } from "./email-provider.js";
import type { SignupStartInput } from "./signup.schema.js";
import { createSignupToken, verifySignupToken } from "./signup-token.js";

const otpSecret = () => {
  const secret = process.env.OTP_HMAC_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("OTP_HMAC_SECRET must contain at least 32 bytes.");
  }
  return secret;
};

const hashOtp = (requestId: string, code: string) =>
  createHmac("sha256", otpSecret()).update(`${requestId}:${code}`).digest();
const hashEmail = (email: string) =>
  createHmac("sha256", otpSecret()).update(`email:${email}`).digest("hex");
const hashIp = (ip: string) =>
  createHmac("sha256", otpSecret()).update(`ip:${ip}`).digest("hex");
const requestHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest();
const newOtp = () => randomInt(0, 1_000_000).toString().padStart(6, "0");
const genericStartMessage =
  "If the details are eligible, a verification code will be sent.";
const tooManyRequests = (message: string) =>
  new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);

@Injectable()
export class SignupService {
  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(ConfiguredEmailProvider) private readonly email: ConfiguredEmailProvider,
  ) {}

  async activePlans() {
    const result = await this.database
      .getDrizzle()
      .select({
        code: plans.code,
        name: plans.name,
        description: plans.description,
        recommended: plans.recommended,
        trial_days: plans.trialDays,
        monthly_amount_minor: plans.monthlyAmountMinor,
        annual_amount_minor: plans.annualAmountMinor,
        tax_basis_points: plans.taxBasisPoints,
        currency: plans.currency,
        limits: plans.limits,
        modules: sql<string[]>`COALESCE(array_agg(${planModules.moduleCode} ORDER BY ${planModules.moduleCode}) FILTER (WHERE ${planModules.moduleCode} IS NOT NULL),'{}')`,
      })
      .from(plans)
      .leftJoin(planModules, eq(plans.code, planModules.planCode))
      .where(eq(plans.isActive, true))
      .groupBy(plans.code)
      .orderBy(desc(plans.recommended), asc(plans.code));
    return result.map((plan) => ({
      ...plan,
      monthly_amount_minor:
        plan.monthly_amount_minor === null ? null : Number(plan.monthly_amount_minor),
      annual_amount_minor:
        plan.annual_amount_minor === null ? null : Number(plan.annual_amount_minor),
    }));
  }

  async start(
    input: SignupStartInput,
    idempotencyKey: string,
    ip: string,
  ) {
    this.email.assertReady();
    otpSecret();
    const normalizedEmail = input.email.trim().toLowerCase();
    const bodyHash = requestHash({ ...input, email: normalizedEmail });
    const code = newOtp();
    const signupRequestId = randomUUID();
    const existingKey = await this.database.query(
      `SELECT request_hash,response_body
       FROM idempotency_records
       WHERE scope='signup_start' AND idempotency_key=$1`,
      [idempotencyKey],
    );
    if (existingKey.rowCount) {
      const row = existingKey.rows[0];
      if (!timingSafeEqual(row.request_hash, bodyHash)) {
        throw new ConflictException("This request key was already used for different details.");
      }
      return {
        body: row.response_body ?? {
          accepted: true,
          message: genericStartMessage,
          signup_request_id: signupRequestId,
        },
        sendOtp: false,
      };
    }
    await this.consumeRateLimit(
      `signup:ip:${hashIp(ip || "unknown")}`,
      5,
      15 * 60_000,
    );
    await this.consumeRateLimit(
      `signup:email:${hashEmail(normalizedEmail)}`,
      3,
      60 * 60_000,
    );

    const result = await this.database.transaction(async (client) => {
      const reservation = await client.query(
        `INSERT INTO idempotency_records(scope,idempotency_key,request_hash)
         VALUES('signup_start',$1,$2)
         ON CONFLICT(scope,idempotency_key) DO NOTHING
         RETURNING idempotency_key`,
        [idempotencyKey, bodyHash],
      );
      if (!reservation.rowCount) {
        const saved = await client.query(
          `SELECT request_hash,response_body
           FROM idempotency_records
           WHERE scope='signup_start' AND idempotency_key=$1
           FOR UPDATE`,
          [idempotencyKey],
        );
        const row = saved.rows[0];
        if (!row || !timingSafeEqual(row.request_hash, bodyHash)) {
          throw new ConflictException("This request key was already used for different details.");
        }
        return {
          body: row.response_body ?? {
            accepted: true,
            message: genericStartMessage,
            signup_request_id: signupRequestId,
          },
          sendOtp: false,
        };
      }

      const now = new Date();
      await client.query(
        `INSERT INTO signup_requests
          (id,company_name,owner_name,email,email_normalized,phone,country,company_size,
           plan_interest,utm,lead_source,status,last_otp_sent_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending_otp',$12)`,
        [
          signupRequestId,
          input.company_name,
          input.owner_name,
          normalizedEmail,
          normalizedEmail,
          input.phone,
          input.country.toUpperCase(),
          input.company_size,
          input.plan_interest ?? null,
          JSON.stringify(input.utm),
          input.lead_source,
          now,
        ],
      );
      await client.query(
        `INSERT INTO otp_codes(signup_request_id,purpose,code_hash,expires_at)
         VALUES($1,'signup_email',$2,$3)`,
        [signupRequestId, hashOtp(signupRequestId, code), new Date(now.getTime() + 10 * 60_000)],
      );
      const response = {
        accepted: true,
        message: genericStartMessage,
        signup_request_id: signupRequestId,
      };
      await client.query(
        `UPDATE idempotency_records
         SET response_status=202,response_body=$3
         WHERE scope='signup_start' AND idempotency_key=$1 AND request_hash=$2`,
        [idempotencyKey, bodyHash, JSON.stringify(response)],
      );
      return { body: response, sendOtp: true, to: normalizedEmail, code };
    });

    if (result.sendOtp && result.to && result.code) {
      await this.email.send({
        to: result.to,
        subject: "Verify your ZefoHR signup",
        text: `Your verification code is ${result.code}. It expires in 10 minutes.`,
      });
    }
    return { body: result.body, sendOtp: result.sendOtp };
  }

  async verifyOtp(signupRequestId: string, code: string, ip: string) {
    otpSecret();
    if (!process.env.JWT_SIGNING_SECRET || Buffer.byteLength(process.env.JWT_SIGNING_SECRET) < 32) {
      throw new Error("JWT_SIGNING_SECRET must contain at least 32 bytes.");
    }

    await this.consumeRateLimit(
      `otp_verify:ip:${hashIp(ip || "unknown")}`,
      10,
      15 * 60_000,
    );
    const requestForLimit = await this.database.query(
      "SELECT email_normalized FROM signup_requests WHERE id=$1",
      [signupRequestId],
    );
    const emailForLimit = requestForLimit.rows[0]?.email_normalized;
    if (emailForLimit) {
      await this.consumeRateLimit(
        `otp_verify:email:${hashEmail(emailForLimit)}`,
        5,
        15 * 60_000,
      );
    }

    const result = await this.database.transaction(async (client) => {
      const requestResult = await client.query(
        `SELECT id,email_normalized,status,wrong_attempts,expires_at
         FROM signup_requests WHERE id=$1 FOR UPDATE`,
        [signupRequestId],
      );
      const request = requestResult.rows[0];
      if (!request || request.status === "locked" || request.status === "expired") {
        return { kind: "invalid" as const };
      }
      if (new Date(request.expires_at).getTime() <= Date.now()) {
        await client.query(
          "UPDATE signup_requests SET status='expired',updated_at=now() WHERE id=$1",
          [signupRequestId],
        );
        return { kind: "expired" as const };
      }
      if (request.status !== "pending_otp") return { kind: "invalid" as const };

      const otpResult = await client.query(
        `SELECT id,code_hash,expires_at,attempts
         FROM otp_codes
         WHERE signup_request_id=$1 AND purpose='signup_email'
           AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [signupRequestId],
      );
      const otp = otpResult.rows[0];
      const suppliedHash = hashOtp(signupRequestId, code);
      const valid =
        Boolean(otp) &&
        new Date(otp.expires_at).getTime() > Date.now() &&
        Number(otp.attempts) < 5 &&
        Buffer.from(otp.code_hash).length === suppliedHash.length &&
        timingSafeEqual(Buffer.from(otp.code_hash), suppliedHash);

      if (!valid) {
        const attempts = Number(request.wrong_attempts) + 1;
        await client.query(
          `UPDATE signup_requests
           SET wrong_attempts=$2,status=$3,updated_at=now()
           WHERE id=$1`,
          [signupRequestId, Math.min(attempts, 5), attempts >= 5 ? "locked" : "pending_otp"],
        );
        if (otp) {
          await client.query(
            "UPDATE otp_codes SET attempts=LEAST(attempts+1,5) WHERE id=$1",
            [otp.id],
          );
        }
        return { kind: attempts >= 5 ? "locked" as const : "invalid" as const };
      }

      await client.query("UPDATE otp_codes SET consumed_at=now() WHERE id=$1", [otp.id]);
      const existing = await client.query(
        `SELECT t.id
         FROM users u
         JOIN tenants t ON t.id=u.tenant_id
         JOIN subscriptions s ON s.tenant_id=t.id
         WHERE u.email_normalized=$1
           AND u.status='active'
           AND s.status IN ('trial','active','past_due','grace')
         LIMIT 1`,
        [request.email_normalized],
      );
      if (existing.rowCount) {
        await client.query(
          "UPDATE signup_requests SET status='expired',updated_at=now() WHERE id=$1",
          [signupRequestId],
        );
        return { kind: "existing" as const };
      }
      await client.query(
        "UPDATE signup_requests SET status='verified',verified_at=now(),updated_at=now() WHERE id=$1",
        [signupRequestId],
      );
      return { kind: "verified" as const };
    });

    if (result.kind === "expired") {
      throw new BadRequestException("This signup request has expired.");
    }
    if (result.kind === "locked") {
      throw tooManyRequests("Too many incorrect verification attempts.");
    }
    if (result.kind === "existing") {
      return {
        verified: true,
        existing_account: true,
        message: "An account already exists for this email. Sign in to continue.",
      };
    }
    if (result.kind !== "verified") {
      throw new BadRequestException("The verification code is invalid or expired.");
    }
    return {
      verified: true,
      signup_token: createSignupToken(signupRequestId),
      expires_in_seconds: 24 * 60 * 60,
    };
  }

  async resendOtp(signupRequestId: string, ip: string) {
    this.email.assertReady();
    otpSecret();
    const code = newOtp();
    await this.consumeRateLimit(
      `otp_resend:ip:${hashIp(ip || "unknown")}`,
      5,
      60 * 60_000,
    );
    const requestForLimit = await this.database.query(
      "SELECT email_normalized FROM signup_requests WHERE id=$1",
      [signupRequestId],
    );
    const emailForLimit = requestForLimit.rows[0]?.email_normalized;
    if (emailForLimit) {
      await this.consumeRateLimit(
        `otp_resend:email:${hashEmail(emailForLimit)}`,
        3,
        60 * 60_000,
      );
    }
    const result = await this.database.transaction(async (client) => {
      const requestResult = await client.query(
        `SELECT id,email_normalized,status,resend_count,last_otp_sent_at,expires_at
         FROM signup_requests WHERE id=$1 FOR UPDATE`,
        [signupRequestId],
      );
      const request = requestResult.rows[0];
      if (!request || request.status !== "pending_otp") return null;
      if (new Date(request.expires_at).getTime() <= Date.now()) {
        await client.query(
          "UPDATE signup_requests SET status='expired',updated_at=now() WHERE id=$1",
          [signupRequestId],
        );
        return null;
      }
      const sentAt = request.last_otp_sent_at
        ? new Date(request.last_otp_sent_at).getTime()
        : 0;
      if (Date.now() - sentAt < 60_000) {
        throw tooManyRequests("Wait before requesting another code.");
      }
      if (Number(request.resend_count) >= 3) {
        throw tooManyRequests("The resend limit has been reached.");
      }
      await client.query(
        `UPDATE otp_codes SET consumed_at=now()
         WHERE signup_request_id=$1 AND purpose='signup_email' AND consumed_at IS NULL`,
        [signupRequestId],
      );
      await client.query(
        `INSERT INTO otp_codes(signup_request_id,purpose,code_hash,expires_at)
         VALUES($1,'signup_email',$2,$3)`,
        [signupRequestId, hashOtp(signupRequestId, code), new Date(Date.now() + 10 * 60_000)],
      );
      await client.query(
        `UPDATE signup_requests SET resend_count=resend_count+1,last_otp_sent_at=now(),updated_at=now()
         WHERE id=$1`,
        [signupRequestId],
      );
      return { email: request.email_normalized, code };
    });
    if (!result) throw new BadRequestException("This signup request is invalid or expired.");
    await this.email.send({
      to: result.email,
      subject: "Your new ZefoHR verification code",
      text: `Your verification code is ${result.code}. It expires in 10 minutes.`,
    });
    return { accepted: true, message: "If the request is eligible, a new code will be sent." };
  }

  async status(token: string) {
    const claims = verifySignupToken(token);
    if (!claims) throw new BadRequestException("Signup session has expired. Verify your email again.");
    const result = await this.database.query(
      `SELECT sr.status AS signup_status,sr.plan_interest,t.id AS tenant_id,t.name AS tenant_name,
              t.slug,t.db_mode,t.status AS tenant_status,d.status AS database_status,
              s.status AS subscription_status,p.payment_id,p.status AS payment_status,
              p.amount_minor,p.tax_minor,p.total_minor,p.currency,p.billing_period,
              p.metadata AS payment_metadata
       FROM signup_requests sr
       LEFT JOIN tenants t ON t.id=sr.activated_tenant_id
       LEFT JOIN tenant_databases d ON d.tenant_id=t.id
       LEFT JOIN subscriptions s ON s.tenant_id=t.id
       LEFT JOIN LATERAL (
         SELECT * FROM payments WHERE signup_request_id=sr.id
         ORDER BY created_at DESC LIMIT 1
       ) p ON true
       WHERE sr.id=$1`,
      [claims.signupRequestId],
    );
    const row = result.rows[0];
    if (!row) throw new BadRequestException("Signup session was not found.");
    const subdomainsReady = process.env.PLATFORM_SUBDOMAIN_ROUTING_READY === "true";
    const productDomain = subdomainsReady
      ? process.env.PLATFORM_PRODUCT_DOMAIN?.trim().toLowerCase()
      : undefined;
    const subdomain =
      row.db_mode === "dedicated" &&
      row.tenant_status === "active" &&
      row.database_status === "ready" &&
      productDomain
        ? `https://${row.slug}.${productDomain}/platform/`
        : null;
    return {
      signup_status: row.signup_status,
      plan_code: row.plan_interest,
      provisioning_status:
        row.tenant_status === "active" && row.database_status === "ready"
          ? "ready"
          : row.tenant_status === "provisioning"
            ? row.database_status === "failed" ? "failed" : "pending"
            : row.tenant_status ?? "pending",
      workspace_name: row.tenant_name ?? null,
      workspace_url: subdomain,
      subscription_status: row.subscription_status ?? null,
      payment: row.payment_id
        ? {
            reference: row.payment_id,
            status: row.payment_status,
            amount_minor: Number(row.amount_minor),
            tax_minor: Number(row.tax_minor),
            total_minor: Number(row.total_minor),
            currency: String(row.currency).trim(),
            billing_period: row.billing_period,
            simulated: row.payment_metadata?.simulated === true || row.payment_metadata?.testMode === true,
          }
        : null,
    };
  }

  async resolveTenantHost(hostInput: string) {
    if (process.env.PLATFORM_SUBDOMAIN_ROUTING_READY !== "true") {
      return { found: false };
    }
    const domain = process.env.PLATFORM_PRODUCT_DOMAIN?.trim().toLowerCase();
    if (!domain || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain)) {
      throw new HttpException("Workspace subdomains are not configured.", HttpStatus.SERVICE_UNAVAILABLE);
    }
    let hostname: string;
    try {
      hostname = new URL(`https://${hostInput}`).hostname.toLowerCase();
    } catch {
      throw new BadRequestException("Workspace host is invalid.");
    }
    const suffix = `.${domain}`;
    if (!hostname.endsWith(suffix)) return { found: false };
    const slug = hostname.slice(0, -suffix.length);
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) || slug.includes(".")) {
      return { found: false };
    }
    const result = await this.database.query(
      `SELECT t.name,t.slug
       FROM tenants t
       JOIN tenant_databases d ON d.tenant_id=t.id
       WHERE t.slug=$1 AND t.db_mode='dedicated'
         AND t.status='active' AND d.status='ready'
       LIMIT 1`,
      [slug],
    );
    const tenant = result.rows[0];
    return tenant
      ? { found: true, workspace_name: tenant.name, subdomain: `${tenant.slug}.${domain}` }
      : { found: false };
  }

  private async consumeRateLimit(
    bucketKey: string,
    maxRequests: number,
    windowMs: number,
  ) {
    const start = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const result = await this.database.query<{ request_count: number }>(
      `INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count)
       VALUES($1,$2,1)
       ON CONFLICT(bucket_key,window_start)
       DO UPDATE SET request_count=rate_limit_buckets.request_count+1
       RETURNING request_count`,
      [bucketKey, start],
    );
    if (Number(result.rows[0]?.request_count ?? 0) > maxRequests) {
      throw tooManyRequests("Too many attempts. Please try again later.");
    }
  }
}
