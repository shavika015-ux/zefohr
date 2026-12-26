import test from "node:test";
import assert from "node:assert/strict";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import type { TenantPoolManager } from "../database/tenant-pool-manager.js";
import { OwnerAdminDashboardService } from "./owner-admin-dashboard.service.js";

const admin = { id: "platform-admin", tenantId: null, role: "platform_admin" };

function monthKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
  }).format(new Date()).slice(0, 7);
}

test("Owner Admin dashboard aggregates tenant counts using tenant-scoped read-only transactions", async () => {
  const tenantId = "c0000000-0000-4000-8000-000000000003";
  const now = new Date();
  const setupSteps = [
    "details","tax","locations","pay-cycle","components","pf","esi","pt-lwf",
    "minimum-wages","bonus-gratuity","portal","employees","ytd-import",
  ];
  const tenantQueries: string[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      tenantQueries.push(sql);
      if (sql === "SELECT set_config('app.tenant_id',$1,true)") {
        assert.deepEqual(values, [tenantId]);
        return { rows: [{ set_config: tenantId }] };
      }
      if (sql.includes("to_regclass('public.core_employees')")) {
        return { rows: [{ employees: "core_employees", payroll: "payroll_runs", setup: "core_company_setup_settings" }] };
      }
      if (sql.includes("FROM core_employees")) return { rows: [{ count: 17 }] };
      if (sql.includes("FROM payroll_runs")) {
        return { rows: [{ month: monthKey(), total: 2, completed: 1, companies_with_run: 1 }] };
      }
      if (sql.includes("FROM core_company_setup_settings")) {
        return { rows: setupSteps.map((step_key) => ({ step_key })) };
      }
      return { rows: [] };
    },
    release: () => {},
  };
  const pool = { connect: async () => client };
  const database = {
    query: async (sql: string) => {
      if (sql.includes("WITH latest_paid")) {
        return { rows: [{ currency: "INR", mrr_minor: "125000", active_paid_companies: 1, active_companies: 1 }] };
      }
      if (sql.includes("AS count FROM subscriptions WHERE status='past_due'")) return { rows: [{ count: 2 }] };
      if (sql.includes("eligible_trials")) return { rows: [{ eligible_trials: 5, converted_trials: 2 }] };
      if (sql.includes("d.status='ready'")) {
        return { rows: [{
          id: tenantId, name: "Northwind Works", status: "active", created_at: now,
          subscription_status: "trial", trial_ends_at: new Date(now.getTime() + 3 * 86_400_000),
          plan_name: "Growth", database_status: "ready", payroll_enabled: true,
        }] };
      }
      if (sql.includes("FROM tenants t")) {
        return { rows: [{
          id: tenantId, name: "Northwind Works", status: "active", created_at: now,
          subscription_status: "trial", trial_ends_at: new Date(now.getTime() + 3 * 86_400_000),
          plan_name: "Growth", payroll_enabled: true,
        }] };
      }
      if (sql.includes("FROM platform_service_checks")) return { rows: [] };
      if (sql.includes("FROM platform_service_incidents")) return { rows: [] };
      if (sql.includes("queue_depth")) return { rows: [{ queue_depth: 3, failed_jobs_today: 1 }] };
      if (sql.includes("platform_api_minute_metrics")) {
        return { rows: [{ bucket: 1, count: 94 },{ bucket: 2, count: 1 },{ bucket: 4, count: 5 }] };
      }
      throw new Error(`Unexpected platform query: ${sql}`);
    },
  } as unknown as PlatformDatabase;
  const poolManager = { poolForTenant: async () => ({ pool, mode: "dedicated" as const }) } as unknown as TenantPoolManager;
  const service = new OwnerAdminDashboardService(database, poolManager);

  const result = await service.metrics(admin);
  assert.equal(result.revenue.recurring_by_currency[0]?.annual_run_rate_minor, "1500000");
  assert.equal(result.employees.active, 17);
  assert.equal(result.payroll.runs_this_month, 2);
  assert.equal(result.payroll.completed_this_month, 1);
  assert.equal(result.payroll.eligible_companies, 1);
  assert.equal(result.payroll.companies_with_run, 1);
  assert.equal(result.payroll.not_yet_run, 0);
  assert.equal(result.setup.stages.find((stage) => stage.key === "go_live")?.count, 1);
  assert.equal(result.trials.conversion_90d.rate_basis_points, 4000);
  assert.equal(result.trial_tenants[0]?.employee_count, 17);
  assert.equal(result.trial_tenants[0]?.validated_steps, 13);
  assert.ok(tenantQueries.includes("BEGIN READ ONLY"));
  assert.ok(tenantQueries.includes("COMMIT"));
  assert.ok(tenantQueries.some((sql) => sql.includes("set_config('app.tenant_id'")));
  assert.equal(result.health.queue_depth, 3);
  assert.equal(result.health.failed_jobs_today, 1);
  assert.equal(result.health.api_p95_ms, 25);
  assert.equal(result.health.telemetry_status, "ready");
});

test("Owner Admin dashboard metrics reject non-platform and tenant-scoped sessions", async () => {
  const database = {} as PlatformDatabase;
  const pools = {} as TenantPoolManager;
  const service = new OwnerAdminDashboardService(database, pools);
  await assert.rejects(() => service.metrics({ ...admin, role: "owner" }), ForbiddenException);
  await assert.rejects(() => service.metrics({ ...admin, tenantId: "tenant-1" }), UnauthorizedException);
});

test("Owner Admin health includes each service's measured uptime and latest incident", async () => {
  const now = new Date("2026-12-26T12:00:00.000Z");
  const firstSample = new Date(now.getTime() - 60_000);
  const incidentStarted = new Date(now.getTime() - 3_600_000);
  const database = {
    query: async (sql: string) => {
      if (sql.includes("FROM platform_service_checks")) {
        return { rows: [
          { service_code: "platform_api", ok_count: 1, total_count: 2, latest_status: "healthy", latest_sample_at: now, first_sample_at: firstSample, response_ms: 42 },
          { service_code: "platform_worker", ok_count: 2, total_count: 2, latest_status: "healthy", latest_sample_at: now, first_sample_at: firstSample, response_ms: 31 },
          { service_code: "platform_database", ok_count: 1, total_count: 2, latest_status: "degraded", latest_sample_at: now, first_sample_at: firstSample, response_ms: 120 },
        ] };
      }
      if (sql.includes("FROM platform_service_incidents") && sql.includes("DISTINCT ON")) {
        return { rows: [{ service_code: "platform_api", started_at: incidentStarted, resolved_at: now }] };
      }
      if (sql.includes("FROM platform_service_incidents")) {
        return { rows: [{ service_code: "platform_api", started_at: incidentStarted, resolved_at: now, error_code: "elevated_latency" }] };
      }
      if (sql.includes("queue_depth")) return { rows: [{ queue_depth: 0, failed_jobs_today: 0 }] };
      if (sql.includes("platform_api_minute_metrics")) return { rows: [] };
      throw new Error(`Unexpected health query: ${sql}`);
    },
  } as unknown as PlatformDatabase;
  const service = new OwnerAdminDashboardService(database, {} as TenantPoolManager);
  const health = await (service as unknown as {
    getHealthMetrics(now: Date): Promise<{
      services: { service: string; uptime_percent: number | null; last_incident: { started_at: Date; resolved_at: Date | null } | null }[];
    }>;
  }).getHealthMetrics(now);
  assert.equal(health.services[0]?.uptime_percent, 50);
  assert.equal(health.services[0]?.last_incident?.started_at, incidentStarted);
  assert.equal(health.services[1]?.uptime_percent, 100);
  assert.equal(health.services[1]?.last_incident, null);
  assert.equal(health.services[2]?.uptime_percent, 50);
});

test("Owner Admin dashboard reports pending telemetry schema without hiding live platform metrics", async () => {
  const database = {
    query: async (sql: string) => {
      if (sql.includes("platform_service_checks") || sql.includes("platform_service_incidents") ||
          sql.includes("platform_api_minute_metrics")) {
        const error = Object.assign(new Error('relation "platform_service_checks" does not exist'), { code: "42P01" });
        throw error;
      }
      if (sql.includes("FROM provisioning_jobs")) return { rows: [{ queue_depth: 4, failed_jobs_today: 0 }] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as unknown as PlatformDatabase;
  const service = new OwnerAdminDashboardService(database, {} as TenantPoolManager);
  const health = await (service as unknown as {
    getHealthMetrics(now: Date): Promise<{ telemetry_status: string; uptime_percent: number | null; api_p95_ms: number | null; queue_depth: number }>;
  }).getHealthMetrics(new Date());
  assert.equal(health.telemetry_status, "schema_required");
  assert.equal(health.uptime_percent, null);
  assert.equal(health.api_p95_ms, null);
  assert.equal(health.queue_depth, 4);
});
