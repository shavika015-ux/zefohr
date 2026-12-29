import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import type { TenantDbService } from "../database/tenant-db.service.js";
import type { CoreUser } from "./core/core.service.js";
import { CompanySetupOptionsService } from "./company-setup-options.service.js";

const tenantId = "10000000-0000-4000-8000-000000000001";
const optionId = "30000000-0000-4000-8000-000000000003";
const owner: CoreUser = {
  id: "20000000-0000-4000-8000-000000000002",
  tenantId, role: "owner", email: "owner@example.com", fullName: "Workspace Owner",
};

function service(
  query: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number }>,
  platform?: PlatformDatabase,
) {
  const db = {
    withTenantTransaction: (work: (client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number }> }) => Promise<unknown>) =>
      work({ query: (sql, params = []) => query(sql, params) }),
  } as unknown as TenantDbService;
  return new CompanySetupOptionsService(db, platform);
}

test("option catalogue reads only global and current-tenant records", async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const options = service(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: sql.includes("SELECT to_regclass") ? [{ ready: true }] : [{ id: optionId, master_key: "company-setup:details:industry", code: "healthcare", name: "Healthcare" }] };
  });
  const result = await options.options(owner);
  assert.equal(result.items.filter((item) => item.id === optionId).length, 1);
  assert.equal(result.items.filter((item) => String(item.id).startsWith("generated-")).length, 70);
  assert.deepEqual(calls[1]?.params, [tenantId]);
  assert.match(calls[1]?.sql ?? "", /tenant_id IS NULL OR tenant_id=\$1/);
});

test("only company administrators can create tenant options", async () => {
  let queried = false;
  const options = service(async () => { queried = true; throw new Error("No query expected."); });
  await assert.rejects(() => options.create({ ...owner, role: "manager" }, "details", "industry", {
    code: "healthcare", name: "Healthcare",
  }), ForbiddenException);
  assert.equal(queried, false);
});

test("deactivation is blocked while saved settings still reference an option", async () => {
  const calls: string[] = [];
  const options = service(async (sql) => {
    calls.push(sql);
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    if (sql.includes("SELECT * FROM core_company_setup_option_masters")) {
      return { rows: [{ id: optionId, is_active: true, is_system: false }], rowCount: 1 };
    }
    if (sql.includes("core_company_setup_settings")) return { rows: [{ exists: true }], rowCount: 1 };
    throw new Error("Unexpected query.");
  });
  await assert.rejects(() => options.deactivate(owner, optionId), ConflictException);
  assert.equal(calls.some((sql) => sql.startsWith("UPDATE")), false);
});

test("UUID option selections must belong to the requested field master", async () => {
  const options = service(async (sql) => {
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    return { rows: [{ id: optionId }] };
  });
  await assert.rejects(() => options.validateSelections(
    { query: async () => ({ rows: [{ id: optionId }], rowCount: 1 }) } as never,
    tenantId,
    "details",
    { industry: "40000000-0000-4000-8000-000000000004" },
  ));
});

test("platform pay-cycle options replace seeded shared labels for every company", async () => {
  const sharedId = "40000000-0000-4000-8000-000000000004";
  const options = service(async (sql) => {
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    return { rows: [
      { id: optionId, master_key: "company-setup:pay-cycle:pay_period", code: "monthly", name: "1st – end of month", is_system: true, is_active: true },
      { id: tenantId, master_key: "company-setup:details:industry", code: "local", name: "Local option", is_system: false, is_active: true },
    ] };
  }, {
    isConfigured: true,
    query: async (sql: string) => ({
      rowCount: 1,
      rows: sql.includes("to_regclass")
        ? [{ ready: true }]
        : [{
            id: sharedId, master_key: "company-setup:pay-cycle:pay_period",
            code: "monthly", name: "Company-selected pay period",
            is_active: true, is_system: true,
          }],
    }),
  } as unknown as PlatformDatabase);
  const result = await options.options(owner);
  assert.equal(result.systemSettingsReady, true);
  assert.equal(result.items.filter((item) => item.code === "monthly").length, 1);
  assert.equal(result.items.find((item) => item.id === sharedId)?.name, "Company-selected pay period");
  assert.equal(result.items.some((item) => item.id === tenantId), true);
});

test("shared setting IDs validate and resolve their labels during pay-cycle saves", async () => {
  const sharedId = "40000000-0000-4000-8000-000000000004";
  const platform = {
    isConfigured: true,
    query: async (sql: string) => ({
      rowCount: 1,
      rows: sql.includes("to_regclass") ? [{ ready: true }] : [{
        id: sharedId, master_key: "company-setup:pay-cycle:pay_period",
        code: "monthly", name: "Monthly, 1st to last day", is_active: true,
      }],
    }),
  } as unknown as PlatformDatabase;
  const options = service(async () => ({ rows: [{ ready: true }] }), platform);
  const client = {
    query: async (sql: string) => sql.includes("to_regclass")
      ? ({ rows: [{ ready: true }], rowCount: 1 })
      : ({ rows: [], rowCount: 0 }),
  } as never;
  await options.validateSelections(client, tenantId, "pay-cycle", { pay_period: sharedId });
  assert.equal(await options.selectedName(client, tenantId, "pay-cycle", "pay_period", sharedId), "Monthly, 1st to last day");
});
