import { ForbiddenException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Pool, QueryResultRow } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantPoolManager } from "../database/tenant-pool-manager.js";

type PlatformAdminUser = { id: string; tenantId: string | null; role: string };
type TenantRoute = {
  id: string;
  name: string;
  status: string;
  created_at: Date | string;
  subscription_status: string | null;
  trial_ends_at: Date | string | null;
  plan_name: string | null;
  payroll_enabled: boolean;
};
type TenantSnapshot = {
  id: string;
  employee_count: number | null;
  validated_steps: number | null;
  validated_setup_steps: string[] | null;
  payroll_available: boolean;
  payroll: { month: string; total: number; completed: number; companies_with_run: number }[];
};

const setupStages = [
  { key: "company_details", label: "Company details", steps: ["details", "tax"] },
  { key: "locations", label: "Locations", steps: ["locations"] },
  { key: "pay_cycle", label: "Pay cycle", steps: ["pay-cycle"] },
  { key: "pf_esi", label: "PF and ESI", steps: ["pf", "esi"] },
  {
    key: "go_live",
    label: "Go live",
    steps: [
      "details","tax","locations","pay-cycle","components","pf","esi","pt-lwf",
      "minimum-wages","bonus-gratuity","portal","employees","ytd-import",
    ],
  },
] as const;

const latencyBuckets = [10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, Number.MAX_SAFE_INTEGER] as const;

function requirePlatformAdmin(user: PlatformAdminUser) {
  if (user.role !== "platform_admin") {
    throw new ForbiddenException("Only the platform administrator can view platform dashboard metrics.");
  }
  if (user.tenantId) throw new UnauthorizedException("A platform administrator session is required.");
}

function monthKey(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" })
    .format(date).slice(0, 7);
}

function annualRunRate(mrrMinor: string | null | undefined) {
  try { return (BigInt(mrrMinor ?? "0") * 12n).toString(); }
  catch { return "0"; }
}

function missingTelemetryRelation(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: string; message?: string };
  return candidate.code === "42P01" &&
    /platform_(service_checks|service_incidents|api_minute_metrics)/.test(candidate.message ?? "");
}

function monthKeys(now: Date, count: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const current = new Date(Date.UTC(year, month - 1, 1));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - count + index + 1, 1));
    return date.toISOString().slice(0, 7);
  });
}

async function limitedMap<T, R>(items: T[], concurrency: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await work(items[index]!);
    }
  }));
  return results;
}

@Injectable()
export class OwnerAdminDashboardService {
  private tenantSnapshot?: { collectedAt: number; result: Awaited<ReturnType<OwnerAdminDashboardService["collectTenantMetrics"]>> };
  private tenantSnapshotPromise?: Promise<Awaited<ReturnType<OwnerAdminDashboardService["collectTenantMetrics"]>>>;

  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(TenantPoolManager) private readonly tenantPools: TenantPoolManager,
  ) {}

  async metrics(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    const now = new Date();
    const month = monthKey(now);
    const [recurring, overdue, trialConversion, companies, snapshot, health] = await Promise.all([
      this.database.query<{
        currency: string; mrr_minor: string; active_paid_companies: number; active_companies: number;
      }>(
        `WITH latest_paid AS (
           SELECT DISTINCT ON (tenant_id) tenant_id,billing_period
           FROM payments
           WHERE tenant_id IS NOT NULL AND provider<>'mock' AND status='success'
           ORDER BY tenant_id,COALESCE(paid_at,created_at) DESC,id DESC
         )
         SELECT p.currency,
                sum(CASE latest_paid.billing_period
                  WHEN 'annual' THEN round(p.annual_amount_minor::numeric/12)
                  ELSE p.monthly_amount_minor::numeric END)::text AS mrr_minor,
                count(DISTINCT s.tenant_id)::int AS active_paid_companies,
                (SELECT count(*)::int FROM subscriptions
                 WHERE status IN ('active','past_due','grace')) AS active_companies
         FROM subscriptions s
         JOIN latest_paid ON latest_paid.tenant_id=s.tenant_id
         JOIN plans p ON p.code=s.plan_code
         WHERE s.status IN ('active','past_due','grace')
           AND ((latest_paid.billing_period='annual' AND p.annual_amount_minor IS NOT NULL)
             OR (latest_paid.billing_period='monthly' AND p.monthly_amount_minor IS NOT NULL))
         GROUP BY p.currency
         ORDER BY p.currency`,
      ),
      this.database.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM subscriptions WHERE status='past_due'",
      ),
      this.database.query<{ eligible_trials: number; converted_trials: number }>(
        `SELECT count(*)::int AS eligible_trials,
                count(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM payments p
                  WHERE p.tenant_id=s.tenant_id AND p.provider<>'mock' AND p.status='success'
                    AND p.paid_at >= s.trial_started_at
                ))::int AS converted_trials
         FROM subscriptions s
         WHERE s.trial_started_at >= now()-interval '90 days'
           AND s.trial_ends_at IS NOT NULL AND s.trial_ends_at < now()`,
      ),
      this.database.query<TenantRoute>(
        `SELECT t.id,t.name,t.status,t.created_at,s.status AS subscription_status,
                s.trial_ends_at,p.name AS plan_name,
                EXISTS(SELECT 1 FROM tenant_modules tm
                       WHERE tm.tenant_id=t.id AND tm.module_code='payroll' AND tm.enabled) AS payroll_enabled
         FROM tenants t
         LEFT JOIN subscriptions s ON s.tenant_id=t.id
         LEFT JOIN plans p ON p.code=s.plan_code
         WHERE t.status NOT IN ('cancelled','suspended')
         ORDER BY t.name,t.id`,
      ),
      this.getTenantMetrics(),
      this.getHealthMetrics(now),
    ]);

    const stageCounts = Object.fromEntries(setupStages.map((stage) => [stage.key, 0])) as Record<string, number>;
    const snapshotsByTenant = new Map(snapshot.tenants.map((entry) => [entry.id, entry]));
    const trialTenants = companies.rows.filter((tenant) =>
      tenant.subscription_status === "trial" && tenant.trial_ends_at &&
      new Date(tenant.trial_ends_at).getTime() >= now.getTime())
      .map((tenant) => {
        const tenantMetrics = snapshotsByTenant.get(tenant.id);
        const end = tenant.trial_ends_at ? new Date(tenant.trial_ends_at) : null;
        return {
          id: tenant.id,
          name: tenant.name,
          plan_name: tenant.plan_name,
          trial_ends_at: tenant.trial_ends_at,
          days_remaining: end && !Number.isNaN(end.getTime())
            ? Math.ceil((end.getTime() - now.getTime()) / 86_400_000)
            : null,
          employee_count: tenantMetrics?.employee_count ?? null,
          validated_steps: tenantMetrics?.validated_steps ?? null,
          setup_step_count: 13,
        };
      })
      .sort((left, right) => (left.trial_ends_at ? new Date(left.trial_ends_at).getTime() : Infinity) -
        (right.trial_ends_at ? new Date(right.trial_ends_at).getTime() : Infinity));

    for (const tenant of snapshot.tenants) {
      const validated = tenant.validated_steps;
      if (validated === null) continue;
      const record = snapshot.validatedByTenant.get(tenant.id);
      if (!record) continue;
      for (const stage of setupStages) {
        if (stage.steps.every((step) => record.has(step))) stageCounts[stage.key] += 1;
      }
    }

    const months = monthKeys(now, 6);
    const payrollTenants = snapshot.tenants.filter((tenant) => snapshot.payrollTenantIds.has(tenant.id));
    const payroll = months.map((key) => ({
      month: key,
      total: payrollTenants.reduce((sum, tenant) =>
        sum + (tenant.payroll.find((entry) => entry.month === key)?.total ?? 0), 0),
      completed: payrollTenants.reduce((sum, tenant) =>
        sum + (tenant.payroll.find((entry) => entry.month === key)?.completed ?? 0), 0),
      companies_with_run: payrollTenants.reduce((sum, tenant) =>
        sum + (tenant.payroll.find((entry) => entry.month === key)?.companies_with_run ?? 0), 0),
    }));
    const payrollEligibleCompanies = companies.rows.filter((tenant) =>
      tenant.status === "active" && tenant.payroll_enabled && snapshot.payrollTenantIds.has(tenant.id)).length;
    const activeTrialCount = trialTenants.length;
    const trialsEndingSoon = trialTenants.filter((tenant) =>
      tenant.days_remaining !== null && tenant.days_remaining >= 0 && tenant.days_remaining <= 7).length;

    return {
      generated_at: now.toISOString(),
      revenue: {
        recurring_by_currency: recurring.rows.map((row) => ({
          currency: row.currency.trim(),
          mrr_minor: row.mrr_minor ?? "0",
          annual_run_rate_minor: annualRunRate(row.mrr_minor),
          active_paid_companies: row.active_paid_companies,
          active_companies: row.active_companies,
        })),
        overdue_subscriptions: overdue.rows[0]?.count ?? 0,
      },
      trials: {
        active: activeTrialCount,
        ending_in_7_days: trialsEndingSoon,
        new_companies_this_month: companies.rows.filter((tenant) =>
          monthKey(new Date(tenant.created_at)) === month).length,
        conversion_90d: {
          eligible_trials: trialConversion.rows[0]?.eligible_trials ?? 0,
          converted_trials: trialConversion.rows[0]?.converted_trials ?? 0,
          rate_basis_points: trialConversion.rows[0]?.eligible_trials
            ? Math.round(Number(trialConversion.rows[0].converted_trials) * 10_000 /
              Number(trialConversion.rows[0].eligible_trials))
            : null,
        },
      },
      employees: {
        active: snapshot.tenants.reduce((sum, tenant) => sum + (tenant.employee_count ?? 0), 0),
        tracked_companies: snapshot.tenants.filter((tenant) => tenant.employee_count !== null).length,
        ready_databases: snapshot.readyDatabaseCount,
        checked_databases: snapshot.checkedDatabaseCount,
        failed_databases: snapshot.failedDatabaseCount,
      },
      payroll: {
        eligible_companies: payrollEligibleCompanies,
        tracked_companies: snapshot.payrollTenantIds.size,
        runs_this_month: payroll.find((entry) => entry.month === month)?.total ?? 0,
        completed_this_month: payroll.find((entry) => entry.month === month)?.completed ?? 0,
        companies_with_run: payroll.find((entry) => entry.month === month)?.companies_with_run ?? 0,
        not_yet_run: Math.max(0, payrollEligibleCompanies -
          (payroll.find((entry) => entry.month === month)?.companies_with_run ?? 0)),
        months: payroll,
        checked_databases: snapshot.checkedDatabaseCount,
        failed_databases: snapshot.failedDatabaseCount,
      },
      setup: {
        stages: setupStages.map(({ key, label }) => ({ key, label, count: stageCounts[key] })),
        tracked_companies: snapshot.validatedByTenant.size,
        ready_databases: snapshot.readyDatabaseCount,
        checked_databases: snapshot.checkedDatabaseCount,
        failed_databases: snapshot.failedDatabaseCount,
      },
      trial_tenants: trialTenants,
      health,
    };
  }

  private async getTenantMetrics() {
    if (this.tenantSnapshot && Date.now() - this.tenantSnapshot.collectedAt < 5 * 60_000) {
      return this.tenantSnapshot.result;
    }
    if (this.tenantSnapshotPromise) return this.tenantSnapshotPromise;
    this.tenantSnapshotPromise = this.collectTenantMetrics().then((result) => {
      this.tenantSnapshot = { collectedAt: Date.now(), result };
      return result;
    }).finally(() => { this.tenantSnapshotPromise = undefined; });
    return this.tenantSnapshotPromise;
  }

  private async collectTenantMetrics() {
    const routes = await this.database.query<TenantRoute & { database_status: string | null }>(
      `SELECT t.id,t.name,t.status,t.created_at,s.status AS subscription_status,s.trial_ends_at,
              p.name AS plan_name,d.status AS database_status,
              EXISTS(SELECT 1 FROM tenant_modules tm
                     WHERE tm.tenant_id=t.id AND tm.module_code='payroll' AND tm.enabled) AS payroll_enabled
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id=t.id
       LEFT JOIN plans p ON p.code=s.plan_code
       LEFT JOIN tenant_databases d ON d.tenant_id=t.id
       WHERE t.status NOT IN ('cancelled','suspended') AND d.status='ready'
       ORDER BY t.id`,
    );
    const eligible = routes.rows;
    const now = new Date();
    const periodStart = `${monthKey(new Date(now.getTime() - 183 * 86_400_000))}-01`;
    const collected = await limitedMap(eligible, 8, async (route) => {
      try {
        const { pool } = await this.tenantPools.poolForTenant(route.id);
        return await this.readTenantSnapshot(pool, route.id, periodStart);
      } catch {
        return null;
      }
    });
    const tenants = collected.filter((item): item is TenantSnapshot => item !== null);
    const validatedByTenant = new Map<string, Set<string>>();
    for (const tenant of tenants) {
      const steps = tenant.validated_setup_steps;
      if (steps) validatedByTenant.set(tenant.id, new Set(steps));
    }
    return {
      tenants,
      validatedByTenant,
      payrollTenantIds: new Set(eligible
        .filter((route) => route.status === "active" && route.payroll_enabled &&
          tenants.some((tenant) => tenant.id === route.id && tenant.payroll_available))
        .map((route) => route.id)),
      eligibleDatabaseCount: eligible.length,
      readyDatabaseCount: tenants.length,
      checkedDatabaseCount: eligible.length,
      failedDatabaseCount: eligible.length - tenants.length,
    };
  }

  private async readTenantSnapshot(pool: Pool, tenantId: string, periodStart: string): Promise<TenantSnapshot> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const tables = await client.query<{
        employees: string | null; payroll: string | null; setup: string | null;
      }>(
        `SELECT to_regclass('public.core_employees')::text AS employees,
                to_regclass('public.payroll_runs')::text AS payroll,
                to_regclass('public.core_company_setup_settings')::text AS setup`,
      );
      const found = tables.rows[0];
      let employeeCount: number | null = null;
      let payrollRows: { month: string; total: number; completed: number; companies_with_run: number }[] = [];
      let steps: string[] | null = null;
      let payrollAvailable = false;
      if (found?.employees) {
        const result = await client.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM core_employees WHERE tenant_id=$1 AND status IN ('active','on_leave')",
          [tenantId],
        );
        employeeCount = result.rows[0]?.count ?? 0;
      }
      if (found?.payroll) {
        payrollAvailable = true;
        const result = await client.query<{
          month: string; total: number; completed: number; companies_with_run: number;
        }>(
          `SELECT to_char(date_trunc('month',period_start::timestamp),'YYYY-MM') AS month,
                  count(*)::int AS total,count(*) FILTER (WHERE status='locked')::int AS completed,
                  1::int AS companies_with_run
           FROM payroll_runs
           WHERE tenant_id=$1 AND period_start >= $2::date
           GROUP BY 1 ORDER BY 1`,
          [tenantId, periodStart],
        );
        payrollRows = result.rows;
      }
      if (found?.setup) {
        const result = await client.query<{ step_key: string }>(
          "SELECT step_key FROM core_company_setup_settings WHERE tenant_id=$1 AND validated_at IS NOT NULL",
          [tenantId],
        );
        steps = result.rows.map((row) => row.step_key);
      }
      await client.query("COMMIT");
      const snapshot: TenantSnapshot = {
        id: tenantId,
        employee_count: employeeCount,
        validated_steps: steps?.length ?? null,
        validated_setup_steps: steps,
        payroll_available: payrollAvailable,
        payroll: payrollRows,
      };
      return snapshot;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async getHealthMetrics(now: Date) {
    const [checks, incidents, serviceIncidents, queue, latency] = await Promise.all([
      this.readTelemetryRows<{
        service_code: string; ok_count: number; total_count: number; latest_status: string | null;
        latest_sample_at: Date | null; first_sample_at: Date | null; response_ms: number | null;
      }>(
        `SELECT service_code,count(*) FILTER (WHERE status='healthy')::int AS ok_count,
                count(*)::int AS total_count,
                (array_agg(status ORDER BY sampled_at DESC))[1] AS latest_status,
                max(sampled_at) AS latest_sample_at,min(sampled_at) AS first_sample_at,
                (array_agg(response_ms ORDER BY sampled_at DESC)
                  FILTER (WHERE response_ms IS NOT NULL))[1] AS response_ms
         FROM platform_service_checks
         WHERE sampled_at >= now()-interval '30 days'
         GROUP BY service_code`,
      ),
      this.readTelemetryRows<{
        service_code: string; started_at: Date; resolved_at: Date | null; error_code: string | null;
      }>(
        `SELECT service_code,started_at,resolved_at,error_code
         FROM platform_service_incidents
         ORDER BY started_at DESC LIMIT 5`,
      ),
      this.readTelemetryRows<{
        service_code: string; started_at: Date; resolved_at: Date | null;
      }>(
        `SELECT DISTINCT ON (service_code) service_code,started_at,resolved_at
         FROM platform_service_incidents
         ORDER BY service_code,started_at DESC`,
      ),
      this.database.query<{ queue_depth: number; failed_jobs_today: number }>(
        `SELECT
           ((SELECT count(*) FROM provisioning_jobs WHERE status IN ('queued','running'))+
            (SELECT count(*) FROM outbox_events WHERE status IN ('pending','processing')))::int AS queue_depth,
           (SELECT count(*)::int FROM provisioning_jobs
            WHERE status='failed' AND created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')
              AT TIME ZONE 'Asia/Kolkata') AS failed_jobs_today`,
      ),
      this.readTelemetryRows<{ bucket: number; count: number }>(
        `SELECT bucket.index::int AS bucket,
                sum(m.latency_buckets[bucket.index])::int AS count
         FROM platform_api_minute_metrics m
         CROSS JOIN generate_series(1,11) AS bucket(index)
         WHERE m.minute_start >= now()-interval '30 days'
         GROUP BY bucket.index ORDER BY bucket.index`,
      ),
    ]);
    const serviceChecks = checks.rows.map((row) => {
      const latest = row.latest_sample_at ? new Date(row.latest_sample_at) : null;
      const fresh = latest !== null && now.getTime() - latest.getTime() <= 3 * 60_000;
      const first = row.first_sample_at ? new Date(row.first_sample_at) : null;
      const trackingFrom = first
        ? Math.max(first.getTime(), now.getTime() - 30 * 86_400_000)
        : now.getTime();
      const expectedChecks = first ? Math.max(1, Math.floor((now.getTime() - trackingFrom) / 60_000) + 1) : 0;
      return {
        service: row.service_code,
        status: fresh ? row.latest_status : latest ? "unhealthy" : "starting",
        uptime_percent: expectedChecks
          ? Number((row.ok_count * 100 / expectedChecks).toFixed(2))
          : null,
        monitoring_coverage_percent: expectedChecks
          ? Number(Math.min(100,row.total_count * 100 / expectedChecks).toFixed(2))
          : null,
        response_ms: row.response_ms,
        first_sample_at: row.first_sample_at,
        latest_sample_at: row.latest_sample_at,
      };
    });
    const latestIncidentByService = new Map(serviceIncidents.rows.map((incident) => [incident.service_code, incident]));
    const apiService = serviceChecks.find((row) => row.service === "platform_api");
    const worker = serviceChecks.find((row) => row.service === "platform_worker");
    const database = serviceChecks.find((row) => row.service === "platform_database");
    const serviceSummary = (code: string, label: string) => {
      const health = serviceChecks.find((row) => row.service === code);
      return {
        service: label,
        status: health?.status ?? "starting",
        uptime_percent: health?.uptime_percent ?? null,
        response_ms: health?.response_ms ?? null,
        last_incident: latestIncidentByService.get(code) ?? null,
      };
    };
    const start = apiService?.first_sample_at ? new Date(apiService.first_sample_at) : null;
    const trackedDays = start ? Math.max(1, Math.ceil((now.getTime() - start.getTime()) / 86_400_000)) : 0;
    const totalRequests = latency.rows.reduce((sum, row) => sum + row.count, 0);
    const p95Target = totalRequests ? Math.ceil(totalRequests * 0.95) : null;
    let seenRequests = 0;
    let apiP95: number | null = null;
    if (p95Target !== null) {
      for (const bucket of latency.rows) {
        seenRequests += bucket.count;
        if (seenRequests >= p95Target) {
          apiP95 = latencyBuckets[bucket.bucket - 1] === Number.MAX_SAFE_INTEGER
            ? 10_001
            : latencyBuckets[bucket.bucket - 1] ?? null;
          break;
        }
      }
    }
    return {
      telemetry_status: [checks, incidents, serviceIncidents, latency].some((result) => result.schema_missing)
        ? "schema_required"
        : "ready",
      uptime_percent: apiService?.uptime_percent ?? null,
      monitoring_coverage_percent: apiService?.monitoring_coverage_percent ?? null,
      uptime_tracked_days: trackedDays,
      api_p95_ms: apiP95,
      failed_jobs_today: queue.rows[0]?.failed_jobs_today ?? 0,
      queue_depth: queue.rows[0]?.queue_depth ?? 0,
      services: [
        serviceSummary("platform_api", "Platform API"),
        serviceSummary("platform_worker", "Platform worker"),
        serviceSummary("platform_database", "Control-plane database"),
      ],
      incidents: incidents.rows,
    };
  }

  private async readTelemetryRows<T extends QueryResultRow>(sql: string): Promise<{ rows: T[]; schema_missing: boolean }> {
    try {
      const result = await this.database.query<T>(sql);
      return { rows: result.rows, schema_missing: false };
    } catch (error) {
      if (missingTelemetryRelation(error)) return { rows: [], schema_missing: true };
      throw error;
    }
  }
}

export { latencyBuckets };
