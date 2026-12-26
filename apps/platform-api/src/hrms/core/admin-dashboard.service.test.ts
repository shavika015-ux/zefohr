import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { AdminDashboardService } from "./admin-dashboard.service.js";

const owner = { id: "owner-one", tenantId: "10000000-0000-4000-8000-000000000001", role: "owner" };

test("admin dashboard summarises only the owner's tenant records", async () => {
  const parent = {
    query: async (sql: string, params: unknown[]) => {
      assert.deepEqual(params, [owner.tenantId]);
      return sql.includes("otp_codes")
        ? { rows: [{ role: "hr_admin", sent_at: new Date(Date.now() - 6 * 86_400_000) }] }
        : { rows: [{ role: "owner", total: 1 }, { role: "employee", total: 4 }] };
    },
  } as unknown as PlatformDatabase;
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("to_regclass")) return { rows: [{ settings: true, calendars: true, salary: true, corrections: true }] };
      assert.deepEqual(params, [owner.tenantId]);
      if (sql.includes("FROM core_company_setup_settings")) return { rows: [
        { step_key: "locations", data: { by_location: { pune: { ptrc_number: "PT-1" } } } },
        { step_key: "esi", data: { by_location: { delhi: { implemented: "No" } } } },
      ] };
      if (sql.includes("FROM core_locations")) return { rows: [
        { id: "pune", name: "Pune", state: "Maharashtra", professional_tax_applicable: true, staff: 18, has_calendar: true },
        { id: "delhi", name: "Delhi", state: "Delhi", professional_tax_applicable: false, staff: 31, has_calendar: false },
      ] };
      if (sql.includes("pending")) return { rows: [{ requests: 2, staff: 1 }] };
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
});

test("admin dashboard is refused to other roles", async () => {
  const service = new AdminDashboardService({} as TenantDbService, {} as PlatformDatabase);
  await assert.rejects(() => service.summary({ ...owner, role: "hr_admin" }), ForbiddenException);
});
