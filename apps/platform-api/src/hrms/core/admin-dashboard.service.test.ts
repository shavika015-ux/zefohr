import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import type { PoolClient } from "pg";
import { encryptPayDetails } from "../payroll/payroll-crypto.js";
import { describeChanges, weeklyTrend, workspaceFigures } from "./admin-dashboard.figures.js";
import { AdminDashboardService } from "./admin-dashboard.service.js";

const owner = { id: "owner-one", tenantId: "10000000-0000-4000-8000-000000000001", role: "owner" };

test("admin dashboard summarises only the owner's tenant records", async () => {
  const parent = {
    query: async (sql: string, params: unknown[]) => {
      assert.deepEqual(params, [owner.tenantId]);
      if (sql.includes("refresh_tokens")) return { rows: [{ month: "2026-12", users: 3 }] };
      if (sql.includes("full_name,status")) return { rows: [{ id: "owner-one", full_name: "Meera", status: "active", created_at: new Date(Date.now() - 20 * 86_400_000) }] };
      if (sql.includes("FROM audit_log")) return { rows: [{ actor_user_id: "owner-one", created_at: new Date(), subject: "timesheet", action: "approved", name: null }] };
      return sql.includes("otp_codes")
        ? { rows: [{ role: "hr_admin", sent_at: new Date(Date.now() - 6 * 86_400_000) }] }
        : { rows: [{ role: "owner", total: 1 }, { role: "employee", total: 4 }] };
    },
  } as unknown as PlatformDatabase;
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("unnest")) return { rows: [{ name: "core_timesheets" }, { name: "core_employee_detail_sections" }] };
      if (sql.includes("to_regclass")) return { rows: [{ settings: true, options: true, calendars: true, salary: true, corrections: true }] };
      assert.deepEqual(params, [owner.tenantId]);
      assert.ok(!sql.includes("payroll_runs"), "payroll amounts need payroll access");
      if (sql.includes("FROM core_company_setup_settings")) return { rows: [
        { step_key: "locations", data: { by_location: { pune: { ptrc_number: "PT-1" } } } },
        { step_key: "esi", data: { by_location: { delhi: { implemented: "No" }, lucknow: { implemented: "No" } } } },
        { step_key: "pt-lwf", data: { by_state: { Uttar_Pradesh: { pt_deducted: "option-not-levied" } } } },
      ] };
      if (sql.includes("core_company_setup_option_masters")) return { rows: [{ id: "option-not-levied" }] };
      if (sql.includes("FROM core_locations")) return { rows: [
        { id: "lucknow", name: "Lucknow", state: "Uttar Pradesh", professional_tax_applicable: null, staff: 2, has_calendar: true, has_pf_code: true },
        { id: "pune", name: "Pune", state: "Maharashtra", professional_tax_applicable: true, staff: 18, has_calendar: true, has_pf_code: true },
        { id: "delhi", name: "Delhi", state: "Delhi", professional_tax_applicable: false, staff: 31, has_calendar: false, has_pf_code: true },
      ] };
      if (sql.includes("generate_series")) return { rows: [{ month: "2026-12", employees: 49 }] };
      if (sql.includes("WITH days")) return { rows: [{ date: "2026-12-24", present: 40, on_leave: 3, staff: 49 }] };
      if (sql.includes("AS kind")) return { rows: [{ kind: "leave", created_at: new Date() }, { kind: "timesheet", created_at: new Date(Date.now() - 4 * 86_400_000) }] };
      if (sql.includes("min(confirmation_date)")) return { rows: [{ date: null, total: 0 }] };
      if (sql.includes("AS probation")) return { rows: [{ probation: 0 }] };
      if (sql.includes("AS missing")) return { rows: [{ missing: 5 }] };
      if (sql.includes("pending")) return { rows: [{ requests: 2, staff: 1, raised: [new Date(), new Date(Date.now() - 10 * 86_400_000)] }] };
      return { rows: [{ total: 11 }] };
    },
  };
  const tenant = {
    withTenantTransaction: async (work: (value: unknown) => Promise<unknown>) => work(client),
  } as unknown as TenantDbService;

  const result = await new AdminDashboardService(tenant, parent).summary(owner);
  assert.deepEqual(result.role_counts, { super_admin: 1, hr: 0, payroll: 0, managers: 0, employees: 4 });
  assert.deepEqual(result.invites, { count: 1, roles: ["hr_admin"], oldest_days: 6 });
  assert.deepEqual(result.missing_ptrc, []);
  assert.deepEqual(result.missing_esi, [{ name: "Pune", staff: 18 }]);
  assert.deepEqual(result.missing_calendar, [{ name: "Delhi", staff: 31 }]);
  assert.deepEqual(result.no_approver, { requests: 2, staff: 1 });
  assert.equal(result.salary_pending, 11);
  const { figures } = result;
  assert.deepEqual(figures.statutory, [{ name: "Lucknow", percent: 100 }, { name: "Pune", percent: 75 }, { name: "Delhi", percent: 50 }]);
  assert.deepEqual(figures.pending, { kinds: { leave: 1, regularization: 0, on_duty: 0, overtime: 0, timesheet: 1 }, ages: [1, 0, 1, 0] });
  assert.deepEqual(figures.trends, { users: [0, 0, 0, 0, 0, 1, 1, 1], invites: [0, 0, 0, 0, 0, 0, 0, 1], stuck: [0, 0, 0, 0, 0, 0, 1, 2] });
  assert.equal(figures.payroll, null);
  assert.equal(figures.bank_missing, 5);
  assert.deepEqual(figures.activity.map(({ text, actor }) => [text, actor]), [["Timesheet approved", "Meera"]]);
});

test("admin dashboard is refused to other roles", async () => {
  const service = new AdminDashboardService({} as TenantDbService, {} as PlatformDatabase);
  await assert.rejects(() => service.summary({ ...owner, role: "hr_admin" }), ForbiddenException);
});

test("recent changes are grouped and worded plainly", () => {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  const change = (minutes: number, subject: string, action: string, name: string | null = null) => ({ actor_user_id: "u", created_at: at(minutes), subject, action, name });
  const lines = describeChanges([
    change(1, "approval-workflows", "created", "Leave approval"),
    change(60, "pay-components", "created", "Basic"), change(61, "pay-components", "created", "HRA"),
    change(200, "employee.document", "uploaded"),
  ], new Map([["u", "Meera"]]));
  assert.deepEqual(lines.map((line) => line.text), ['Approval workflow "Leave approval" created', "2 pay components created", "Employee document uploaded"]);
  assert.deepEqual(weeklyTrend([]), [0, 0, 0, 0, 0, 0, 0, 0]);
});

test("payroll cost adds up gross pay by month and says when it cannot be read", async () => {
  const saved = process.env.HRMS_DATA_ENCRYPTION_KEY;
  process.env.HRMS_DATA_ENCRYPTION_KEY = "ab".repeat(32);
  try {
    const entry = (month: string, id: string, gross: string) => ({ month, id, ...encryptPayDetails(owner.tenantId, id,
      { gross_amount: gross, deductions_amount: "0.00", net_amount: gross, currency: "INR", note: null } as unknown as Parameters<typeof encryptPayDetails>[2]) });
    const client = { query: async (sql: string) => ({ rows: sql.includes("payroll_runs")
      ? [entry("2026-11", "a", "50000.50"), entry("2026-11", "b", "25000.25"), entry("2026-12", "c", "80000.00")] : [] }) } as unknown as PoolClient;
    assert.deepEqual((await workspaceFigures(client, owner.tenantId, true)).figures.payroll,
      [{ month: "2026-11", gross: 75000.75 }, { month: "2026-12", gross: 80000 }]);
    const broken = { query: async (sql: string) => ({ rows: sql.includes("payroll_runs") ? [{ ...entry("2026-11", "a", "1.00"), id: "other" }] : [] }) } as unknown as PoolClient;
    assert.equal((await workspaceFigures(broken, owner.tenantId, true)).figures.payroll, "unreadable");
  } finally {
    if (saved === undefined) delete process.env.HRMS_DATA_ENCRYPTION_KEY; else process.env.HRMS_DATA_ENCRYPTION_KEY = saved;
  }
});
