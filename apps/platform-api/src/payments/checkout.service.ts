import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";
import { getTrialDatabaseUrl } from "../database/runtime-connections.js";
import { IdempotencyService } from "../database/idempotency.js";
import { verifySignupToken } from "../signup/signup-token.js";
import { ConfiguredEmailProvider, type EmailMessage } from "../signup/email-provider.js";
import { assignTenantUserRole } from "../security/tenant-role-provisioning.js";
import { calculateCheckoutAmounts } from "./checkout-amount.js";
import {
  getPaymentProvider,
  type SimulatedPaymentResult,
} from "./payment-provider.js";

type BillingPeriod = "monthly" | "annual";
type PlanRow = {
  code: string;
  name: string;
  trial_days: number;
  monthly_amount_minor: string | null;
  annual_amount_minor: string | null;
  tax_basis_points: number | null;
  currency: string;
  limits: Record<string, unknown>;
  modules: string[];
};

const makeSlug = (companyName: string) =>
  `${companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "tenant"}-${randomUUID().slice(0, 8)}`;

@Injectable()
export class CheckoutService {
  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ConfiguredEmailProvider) private readonly emailProvider: ConfiguredEmailProvider,
  ) {}

  async choosePlan(
    token: string,
    planCode: string,
    billingPeriod: BillingPeriod,
    idempotencyKey: string,
  ) {
    const requestId = this.signupRequestId(token);
    let passwordSetupEmail: EmailMessage | undefined;
    const response = await this.database.transaction((client) =>
      this.idempotency.run(
        client,
        "signup_select_plan",
        idempotencyKey,
        { requestId, planCode, billingPeriod },
        async () => {
          const signup = await this.lockVerifiedSignup(client, requestId);
          const plan = await this.getPlan(client, planCode);
          this.assertPlanConfigured(plan);
          if (plan.code === "trial") {
            if (!getTrialDatabaseUrl()) {
              throw new ServiceUnavailableException("The trial database is not configured.");
            }
            this.emailProvider.assertReady();
            return this.activateTenant(
              client,
              signup,
              plan,
              billingPeriod,
              null,
              (email) => { passwordSetupEmail = email; },
            );
          }
          await client.query(
            `UPDATE signup_requests
             SET plan_interest=$2,status='plan_selected',updated_at=now()
             WHERE id=$1`,
            [requestId, plan.code],
          );
          return {
            payment_required: true,
            plan_code: plan.code,
            billing_period: billingPeriod,
            message: "Continue to the checkout step.",
          };
        },
      ),
    );
    const emailDelivery = await this.sendPasswordSetupEmail(passwordSetupEmail);
    return emailDelivery ? { ...response, email_delivery: emailDelivery } : response;
  }

  async createCheckout(
    token: string,
    planCode: string,
    billingPeriod: BillingPeriod,
    idempotencyKey: string,
    employeeCount: number,
  ) {
    const requestId = this.signupRequestId(token);
    this.emailProvider.assertReady();
    const response = await this.database.transaction(async (client) =>
      this.idempotency.run(
        client,
        "checkout_create",
        idempotencyKey,
        { requestId, planCode, billingPeriod, employeeCount },
        async () => {
          const signup = await this.lockVerifiedSignup(client, requestId, [
            "verified",
            "plan_selected",
            "payment_pending",
          ]);
          if (signup.plan_interest && signup.plan_interest !== planCode) {
            throw new ConflictException("Choose the selected plan before checkout.");
          }
          const plan = await this.getPlan(client, planCode);
          this.assertPlanConfigured(plan);
          if (plan.code === "trial") {
            throw new BadRequestException("Trial plans do not require checkout.");
          }
          const configuredLimit = plan.limits.user_limit;
          if (configuredLimit !== null && configuredLimit !== undefined) {
            const limit = Number(configuredLimit);
            if (!Number.isSafeInteger(limit) || limit < 1) {
              throw new ConflictException("This plan has an invalid employee limit.");
            }
            if (employeeCount > limit) {
              throw new BadRequestException("The employee count exceeds this plan's limit.");
            }
          }
          const priceText =
            billingPeriod === "annual"
              ? plan.annual_amount_minor
              : plan.monthly_amount_minor;
          if (priceText === null || plan.tax_basis_points === null) {
            throw new ConflictException("This plan is not ready for checkout.");
          }
          const { amountMinor, taxMinor, totalMinor } =
            calculateCheckoutAmounts(priceText, plan.tax_basis_points, employeeCount);
          const provider = getPaymentProvider();
          const sequence = await this.nextPaymentSequence(client);
          const year = new Date().getUTCFullYear();
          const paymentId = `TEST-PAY-${year}-${String(sequence).padStart(6, "0")}`;
          const order = await provider.createOrder(paymentId, totalMinor, plan.currency);
          const periodStart = new Date();
          const periodEnd = new Date(periodStart);
          if (billingPeriod === "annual") {
            periodEnd.setUTCFullYear(periodEnd.getUTCFullYear() + 1);
          } else {
            periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
          }
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO payments
              (payment_id,signup_request_id,plan_code,billing_period,amount_minor,
               tax_minor,total_minor,currency,period_start,period_end,status,provider,provider_order_id,
               idempotency_key,metadata)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'created',$11,$12,$13,$14)
             RETURNING id`,
            [
              paymentId,
              requestId,
              plan.code,
              billingPeriod,
              amountMinor,
              taxMinor,
              totalMinor,
              plan.currency,
              periodStart,
              periodEnd,
              provider.mode,
              order.orderId,
              idempotencyKey,
              JSON.stringify({
                testMode: order.testMode,
                simulated: true,
                realFundsCollected: false,
                billableEmployeeCount: employeeCount,
                unitPriceMinor: Number(priceText),
                billingPeriod,
              }),
            ],
          );
          await client.query(
            `UPDATE signup_requests
             SET plan_interest=$2,status='payment_pending',updated_at=now()
             WHERE id=$1`,
            [requestId, plan.code],
          );
          return {
            payment_id: paymentId,
            simulated: order.testMode,
            provider_order_id: order.orderId,
            amount_minor: amountMinor,
            unit_amount_minor: Number(priceText),
            employee_count: employeeCount,
            billing_period: billingPeriod,
            tax_minor: taxMinor,
            total_minor: totalMinor,
            currency: plan.currency,
            mode: order.mode,
            test_mode: order.testMode,
            label: order.testMode ? "TEST MODE - payment simulation" : undefined,
            payment_row_id: inserted.rows[0].id,
          };
        },
      ),
    );
    const { payment_row_id: _privateId, ...safeResponse } = response as Record<string, unknown>;
    return safeResponse;
  }

  async confirmMockCheckout(
    input: {
      payment_id: string;
      provider_order_id: string;
      simulate_result: SimulatedPaymentResult;
    },
    idempotencyKey: string,
  ) {
    const provider = getPaymentProvider();
    if (provider.mode !== "mock") {
      throw new BadRequestException("Payment simulation is not enabled.");
    }
    let passwordSetupEmail: EmailMessage | undefined;
    const response = await this.database.transaction(async (client) =>
      this.idempotency.run(
        client,
        "checkout_confirm",
        idempotencyKey,
        input,
        async () => {
          const paymentResult = await client.query(
            `SELECT p.*,sr.id AS signup_id,sr.company_name,sr.owner_name,sr.email,
                    sr.phone,sr.country,sr.company_size,sr.status AS signup_status,
                    sr.expires_at AS signup_expires_at
             FROM payments p
             JOIN signup_requests sr ON sr.id=p.signup_request_id
             WHERE p.payment_id=$1
             FOR UPDATE OF p,sr`,
            [input.payment_id],
          );
          const payment = paymentResult.rows[0];
          if (!payment) throw new NotFoundException("Checkout session not found.");
          if (
            payment.provider !== "mock" ||
            payment.provider_order_id !== input.provider_order_id
          ) {
            throw new BadRequestException("Checkout session is invalid.");
          }
          if (payment.status === "success" && payment.tenant_id) {
            return {
              success: true,
              payment_id: payment.payment_id,
              tenant_id: payment.tenant_id,
              status: "provisioning",
              message: "Payment is already confirmed.",
            };
          }
          if (
            !["verified", "plan_selected", "payment_pending"].includes(payment.signup_status) ||
            new Date(payment.signup_expires_at).getTime() <= Date.now()
          ) {
            throw new ConflictException("This signup session is expired or has already been activated.");
          }
          const verification = await provider.verifyPayment(
            input.provider_order_id,
            payment.provider_order_id,
            input.simulate_result,
          );
          if (!verification.success) {
            await client.query(
              `UPDATE payments
               SET status='failed',failure_reason=$2,method=$3,updated_at=now()
               WHERE id=$1`,
              [payment.id, verification.failureReason, verification.method],
            );
            await client.query(
              `UPDATE signup_requests
               SET status='verified',updated_at=now()
               WHERE id=$1 AND status='payment_pending'`,
              [payment.signup_id],
            );
            return {
              success: false,
              payment_id: payment.payment_id,
              resumable: true,
              message: "Payment did not complete. You can try checkout again.",
            };
          }
          const now = new Date();
          await client.query(
            `UPDATE payments
             SET status='success',provider_payment_id=$2,method=$3,paid_at=$4,updated_at=$4
             WHERE id=$1`,
            [payment.id, verification.providerPaymentId, verification.method, now],
          );
          const plan = await this.getPlan(client, payment.plan_code);
          const activation = await this.activateTenant(
            client,
            {
              id: payment.signup_id,
              company_name: payment.company_name,
              owner_name: payment.owner_name,
              email: payment.email,
              email_normalized: payment.email.toLowerCase(),
              phone: payment.phone,
              country: payment.country,
              company_size: payment.company_size,
            },
            plan,
            payment.billing_period,
            payment.id,
            (email) => { passwordSetupEmail = email; },
          );
          await client.query(
            `UPDATE payments
             SET tenant_id=$2,account_id=$3,updated_at=now()
             WHERE id=$1`,
            [payment.id,activation.tenant_id,activation.account_id],
          );
          return {
            success: true,
            payment_id: payment.payment_id,
            tenant_id: activation.tenant_id,
            status: "provisioning",
            simulated: true,
            message: "TEST MODE: simulated payment confirmed; no funds were collected.",
          };
        },
      ),
    );
    const emailDelivery = await this.sendPasswordSetupEmail(passwordSetupEmail);
    return emailDelivery ? { ...response, email_delivery: emailDelivery } : response;
  }

  async retryProvisioning(token: string, idempotencyKey: string) {
    const requestId = this.signupRequestId(token);
    return this.database.transaction((client) =>
      this.idempotency.run(
        client,
        "signup_provision_retry",
        idempotencyKey,
        { requestId },
        async () => {
          const result = await client.query<{
            tenant_id: string;
            status: string;
            db_mode: "shared" | "dedicated";
            database_status: string;
            subscription_status: string;
            payment_ready: boolean;
          }>(
            `SELECT t.id AS tenant_id,t.status,t.db_mode,d.status AS database_status,
                    s.status AS subscription_status,
                    (t.db_mode='shared' OR EXISTS(
                      SELECT 1 FROM payments p WHERE p.tenant_id=t.id
                        AND p.provider='mock' AND p.status='success'
                    )) AS payment_ready
             FROM signup_requests sr
             JOIN tenants t ON t.id=sr.activated_tenant_id
             JOIN tenant_databases d ON d.tenant_id=t.id
             JOIN subscriptions s ON s.tenant_id=t.id
             WHERE sr.id=$1 AND sr.status='activated'
             FOR UPDATE OF sr,t,d,s`,
            [requestId],
          );
          const tenant = result.rows[0];
          if (!tenant || tenant.status !== "provisioning" || tenant.database_status !== "failed") {
            throw new ConflictException("This workspace does not need a provisioning retry.");
          }
          if (!tenant.payment_ready || !["trial", "read_only"].includes(tenant.subscription_status)) {
            throw new ConflictException("Workspace provisioning is not eligible for retry.");
          }
          await client.query(
            `UPDATE tenant_databases SET status='pending',updated_at=now() WHERE tenant_id=$1`,
            [tenant.tenant_id],
          );
          const job = await client.query<{ id: string }>(
            `INSERT INTO provisioning_jobs(tenant_id,job_type,status,progress)
             VALUES($1,$2,'queued',jsonb_build_object('step','retry_queued'))
             RETURNING id`,
            [tenant.tenant_id,tenant.db_mode === "shared" ? "attach_trial" : "create_dedicated"],
          );
          await client.query(
            `INSERT INTO outbox_events(event_type,tenant_id,payload)
             VALUES('tenant.provision.requested',$1,$2)`,
            [tenant.tenant_id,JSON.stringify({ tenant_id: tenant.tenant_id, job_id: job.rows[0].id })],
          );
          return { accepted: true, provisioning_status: "pending" };
        },
      ),
    );
  }

  private signupRequestId(token: string) {
    const claims = verifySignupToken(token);
    if (!claims) throw new BadRequestException("Signup session has expired. Verify your email again.");
    return claims.signupRequestId;
  }

  private async lockVerifiedSignup(
    client: PoolClient,
    requestId: string,
    allowedStatuses = ["verified"],
  ) {
    const result = await client.query(
      `SELECT id,company_name,owner_name,email,email_normalized,phone,country,company_size,
              plan_interest,status,expires_at
       FROM signup_requests WHERE id=$1 FOR UPDATE`,
      [requestId],
    );
    const signup = result.rows[0];
    if (!signup || new Date(signup.expires_at).getTime() <= Date.now()) {
      throw new BadRequestException("Signup session has expired.");
    }
    if (!allowedStatuses.includes(signup.status)) {
      throw new ConflictException("Complete email verification before choosing a plan.");
    }
    return signup;
  }

  private async getPlan(client: PoolClient, code: string): Promise<PlanRow> {
    const result = await client.query<PlanRow>(
      `SELECT p.code,p.name,p.trial_days,p.monthly_amount_minor::text,
              p.annual_amount_minor::text,p.tax_basis_points,p.currency,p.limits,
              COALESCE(array_agg(pm.module_code ORDER BY pm.module_code)
                FILTER (WHERE pm.module_code IS NOT NULL),'{}') AS modules
       FROM plans p
       LEFT JOIN plan_modules pm ON pm.plan_code=p.code
       WHERE p.code=$1 AND p.is_active=true
       GROUP BY p.code`,
      [code],
    );
    const plan = result.rows[0];
    if (!plan) throw new NotFoundException("This plan is not currently available.");
    return plan;
  }

  private assertPlanConfigured(plan: PlanRow) {
    if (!Array.isArray(plan.modules) || plan.modules.length === 0) {
      throw new ConflictException("This plan does not have any modules configured.");
    }
    if (!Object.hasOwn(plan.limits ?? {}, "user_limit")) {
      throw new ConflictException("This plan needs a user limit configured before signup.");
    }
    if (plan.code !== "trial" && plan.tax_basis_points === null) {
      throw new ConflictException("This plan needs tax settings configured before checkout.");
    }
  }

  private async activateTenant(
    client: PoolClient,
    signup: {
      id: string;
      company_name: string;
      owner_name: string;
      email: string;
      email_normalized: string;
      phone: string;
      country: string;
      company_size: string;
    },
    plan: PlanRow,
    billingPeriod: BillingPeriod,
    paymentDbId: string | null,
    onPasswordSetupEmail?: (email: EmailMessage) => void,
  ) {
    const prior = await client.query<{ tenant_id: string | null }>(
      `SELECT tenant_id FROM users WHERE email_normalized=$1 FOR UPDATE`,
      [signup.email_normalized],
    );
    if (prior.rowCount) {
      throw new ConflictException("An account already exists for this email. Sign in instead.");
    }
    if (plan.code === "trial" && !getTrialDatabaseUrl()) {
      throw new ServiceUnavailableException("The trial database is not configured.");
    }
    const accountId = randomUUID();
    const tenantId = randomUUID();
    const userId = randomUUID();
    const emailNormalized = signup.email_normalized || signup.email.toLowerCase();
    const dbMode = plan.code === "trial" ? "shared" : "dedicated";
    await client.query(
      `INSERT INTO accounts
        (id,company_name,owner_name,email,email_normalized,phone,country,company_size)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        accountId,signup.company_name,signup.owner_name,signup.email,emailNormalized,
        signup.phone,signup.country.toUpperCase(),signup.company_size,
      ],
    );
    await client.query(
      `INSERT INTO tenants(id,account_id,name,slug,status,db_mode)
       VALUES($1,$2,$3,$4,'provisioning',$5)`,
      [tenantId,accountId,signup.company_name,makeSlug(signup.company_name),dbMode],
    );
    await client.query(
      `INSERT INTO users(id,account_id,tenant_id,full_name,email,email_normalized,role,status,email_verified_at)
       VALUES($1,$2,$3,$4,$5,$6,'owner','pending',now())`,
      [userId,accountId,tenantId,signup.owner_name,signup.email,emailNormalized],
    );
    const passwordSetupToken = randomBytes(32).toString("base64url");
    const otpSecret = process.env.OTP_HMAC_SECRET;
    if (!otpSecret || Buffer.byteLength(otpSecret) < 32) {
      throw new ServiceUnavailableException("Password setup signing is not configured.");
    }
    await client.query(
      `INSERT INTO otp_codes(user_id,purpose,code_hash,expires_at)
       VALUES($1,'password_setup',$2,now()+interval '24 hours')`,
      [
        userId,
        createHmac("sha256", otpSecret)
          .update(`password_setup:${passwordSetupToken}`)
          .digest(),
      ],
    );
    const websiteUrl =
      process.env.WEBSITE_PUBLIC_URL ??
      (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
    if (!websiteUrl) {
      throw new ServiceUnavailableException("WEBSITE_PUBLIC_URL is required for password setup email.");
    }
    const setupUrl = new URL("/platform/set-password", websiteUrl);
    if (
      process.env.NODE_ENV === "production" &&
      process.env.ALLOW_HTTP !== "true" &&
      setupUrl.protocol !== "https:"
    ) {
      throw new ServiceUnavailableException("WEBSITE_PUBLIC_URL must use HTTPS in production.");
    }
    setupUrl.searchParams.set("token", passwordSetupToken);
    onPasswordSetupEmail?.({
      to: signup.email,
      subject: "Set your ZefoHR account password",
      text: `Hello ${signup.owner_name},\n\nYour ZefoHR workspace is being prepared. Set your password using this one-time link (valid for 24 hours):\n${setupUrl.toString()}\n\nIf you did not request this account, you can ignore this email.`,
    });

    const trial = plan.code === "trial";
    await client.query(
      `INSERT INTO subscriptions
        (tenant_id,plan_code,status,trial_started_at,trial_ends_at,current_period_start,
         current_period_end,user_limit_override)
       VALUES($1,$2,$3,$4,$5,now(),
         CASE WHEN $6 THEN now()+make_interval(days=>$7)
              WHEN $8='annual' THEN now()+interval '1 year'
              ELSE now()+interval '1 month' END,
         NULL)`,
      [
        tenantId,
        plan.code,
         trial ? "trial" : "read_only",
        trial ? new Date() : null,
        trial ? new Date(Date.now() + Number(plan.trial_days) * 86_400_000) : null,
        trial,
        Number(plan.trial_days),
        billingPeriod,
      ],
    );
    await client.query(
      `INSERT INTO tenant_modules(tenant_id,module_code,enabled,enabled_at)
       SELECT $1,code,true,now() FROM modules WHERE is_enabled=true
       ON CONFLICT(tenant_id,module_code) DO UPDATE SET enabled=true,enabled_at=now()`,
      [tenantId],
    );
    await assignTenantUserRole(client, tenantId, userId, "owner");
    await client.query(
      `INSERT INTO tenant_databases(tenant_id,provider,status)
       VALUES($1,$2,'pending')
       ON CONFLICT(tenant_id) DO NOTHING`,
      [tenantId,dbMode === "shared" ? "shared_trial" : "manual"],
    );
    const provisioning = await client.query<{ id: string }>(
      `INSERT INTO provisioning_jobs(tenant_id,job_type,status,progress)
       VALUES($1,$2,'queued',$3) RETURNING id`,
      [
        tenantId,
        dbMode === "shared" ? "attach_trial" : "create_dedicated",
        JSON.stringify({ step: "queued", payment_id: paymentDbId }),
      ],
    );
    await client.query(
      `INSERT INTO outbox_events(event_type,tenant_id,payload)
       VALUES('tenant.provision.requested',$1,$2)`,
      [tenantId,JSON.stringify({ tenant_id: tenantId, job_id: provisioning.rows[0].id })],
    );
    await client.query(
      `UPDATE signup_requests
       SET status='activated',activated_tenant_id=$2,updated_at=now()
       WHERE id=$1`,
      [signup.id,tenantId],
    );
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value)
       VALUES($1,$2,'signup.activate','tenant',$3,$4)`,
      [
        userId,tenantId,tenantId,
        JSON.stringify({ plan_code: plan.code, db_mode: dbMode, signup_request_id: signup.id }),
      ],
    );
    return {
      tenant_id: tenantId,
      account_id: accountId,
      subscription_status: trial ? "trial" : "read_only",
      provisioning_status: "queued",
    };
  }

  private async nextPaymentSequence(client: PoolClient) {
    const year = new Date().getUTCFullYear();
    const result = await client.query<{ last_value: string }>(
      `INSERT INTO payment_sequences(year,last_value) VALUES($1,1)
       ON CONFLICT(year) DO UPDATE
       SET last_value=payment_sequences.last_value+1
       RETURNING last_value::text`,
      [year],
    );
    return Number(result.rows[0].last_value);
  }

  private async sendPasswordSetupEmail(message?: EmailMessage) {
    if (!message) return undefined;
    try {
      await this.emailProvider.send(message);
      return "sent";
    } catch {
      return "failed";
    }
  }
}
