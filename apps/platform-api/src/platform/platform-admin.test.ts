import test from "node:test";
import assert from "node:assert/strict";
import { ForbiddenException, NotFoundException, UnauthorizedException } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import { PlatformAdminService } from "./platform-admin.service.js";

const admin = { id: "platform-admin", tenantId: null, role: "platform_admin" };
const modules = [
  { code: "hrms_core", name: "HRMS Core", depends_on: [], is_enabled: true },
  { code: "attendance", name: "Attendance", depends_on: ["hrms_core"], is_enabled: true },
  { code: "leave", name: "Leave", depends_on: ["hrms_core"], is_enabled: true },
  { code: "payroll", name: "Payroll", depends_on: ["hrms_core", "attendance"], is_enabled: true },
  { code: "recruitment", name: "Recruitment", depends_on: ["hrms_core"], is_enabled: true },
];

function mockDatabase(options: {
  tenantExists?: boolean;
  enabled?: string[];
  tenantStatus?: string;
  subscriptionExists?: boolean;
  planCode?: string;
  subscriptionStatus?: string;
  planExists?: boolean;
} = {}) {
  const enabled = new Set(options.enabled ?? []);
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  let tenantStatus = options.tenantStatus ?? "active";
  let planCode = options.planCode ?? "trial";
  const subscriptionStatus = options.subscriptionStatus ?? "trial";
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("FROM tenants WHERE")) return {
        rowCount: options.tenantExists === false ? 0 : 1,
        rows: [{ id: values[0], status: tenantStatus }],
      };
      if (sql.includes("FROM modules WHERE")) return { rowCount: modules.length, rows: modules };
      if (sql.includes("FROM subscriptions WHERE")) return {
        rowCount: options.subscriptionExists === false ? 0 : 1,
        rows: [{ plan_code: planCode, status: subscriptionStatus }],
      };
      if (sql.includes("FROM plans WHERE")) return {
        rowCount: options.planExists === false ? 0 : 1,
        rows: options.planExists === false ? [] : [{ code: values[0], name: "Growth" }],
      };
      if (sql.includes("FROM tenant_modules WHERE")) {
        return { rowCount: enabled.size, rows: [...enabled].map((module_code) => ({ module_code, enabled: true })) };
      }
      if (sql.startsWith("UPDATE tenants SET status=")) {
        tenantStatus = String(values[0]);
        return { rowCount: 1, rows: [] };
      }
      if (sql.startsWith("UPDATE subscriptions SET plan_code=")) {
        planCode = String(values[0]);
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("INSERT INTO tenant_modules")) {
        if (values[2] === true) enabled.add(String(values[1]));
        else enabled.delete(String(values[1]));
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const database = {
    transaction: async <T>(work: (tx: typeof client) => Promise<T>) => work(client),
    query: async () => ({ rowCount: 0, rows: [] }),
  } as unknown as PlatformDatabase;
  return { database, statements };
}

test("only the tenantless platform administrator can manage organisation features", async () => {
  const service = new PlatformAdminService({} as PlatformDatabase);
  await assert.rejects(() => service.organisations({ ...admin, role: "owner" }), ForbiddenException);
  await assert.rejects(() => service.organisations({ ...admin, tenantId: "tenant-1" }), UnauthorizedException);
});

test("enabling a feature enables required dependencies and audits the changes", async () => {
  const { database, statements } = mockDatabase();
  const service = new PlatformAdminService(database);
  const result = await service.setModule(admin, "tenant-1", "payroll", true);
  assert.deepEqual(result.changed.map((item) => item.code), ["hrms_core", "attendance", "payroll"]);
  assert.equal(statements.filter((statement) => statement.sql.includes("INSERT INTO audit_log")).length, 3);
});

test("disabling Attendance also disables Payroll while preserving HRMS Core", async () => {
  const { database } = mockDatabase({ enabled: ["hrms_core", "attendance", "payroll"] });
  const service = new PlatformAdminService(database);
  const result = await service.setModule(admin, "tenant-1", "attendance", false);
  assert.deepEqual(result.changed.map((item) => [item.code, item.enabled]), [
    ["payroll", false],
    ["attendance", false],
  ]);
});

test("disabling HRMS Core also disables all enabled dependent modules", async () => {
  const { database } = mockDatabase({ enabled: ["hrms_core", "attendance", "leave", "payroll", "recruitment"] });
  const service = new PlatformAdminService(database);
  const result = await service.setModule(admin, "tenant-1", "hrms_core", false);
  assert.deepEqual(result.changed.map((item) => [item.code, item.enabled]), [
    ["payroll", false],
    ["attendance", false],
    ["leave", false],
    ["recruitment", false],
    ["hrms_core", false],
  ]);
});

test("Leave and Recruitment can be disabled independently of Attendance", async () => {
  const { database } = mockDatabase({ enabled: ["hrms_core", "attendance", "leave", "recruitment"] });
  const service = new PlatformAdminService(database);
  const leave = await service.setModule(admin, "tenant-1", "leave", false);
  assert.deepEqual(leave.changed.map((item) => [item.code, item.enabled]), [["leave", false]]);
  const recruitment = await service.setModule(admin, "tenant-1", "recruitment", false);
  assert.deepEqual(recruitment.changed.map((item) => [item.code, item.enabled]), [["recruitment", false]]);
});

test("website-admin feature changes retain the website administrator identity in the platform audit", async () => {
  const { database, statements } = mockDatabase();
  const service = new PlatformAdminService(database);
  await service.setModuleFromWebsite("admin@example.org", "tenant-1", "hrms_core", true);
  const audit = statements.find((statement) => statement.sql.includes("INSERT INTO audit_log"));
  assert.ok(audit);
  assert.equal(audit.values[0], null);
  const after = JSON.parse(String(audit.values[5]));
  assert.equal(after.source, "website_super_admin");
  assert.equal(after.actor_email, "admin@example.org");
});

test("website Super Admin can change the HRMS plan without changing trial status", async () => {
  const { database, statements } = mockDatabase({ planCode: "trial", subscriptionStatus: "trial" });
  const service = new PlatformAdminService(database);
  const result = await service.setPlanFromWebsite("admin@example.org", "tenant-1", "growth");
  assert.equal(result.plan_code, "growth");
  const update = statements.find((statement) => statement.sql.startsWith("UPDATE subscriptions SET plan_code="));
  assert.ok(update);
  const audit = statements.find((statement) => statement.sql.includes("INSERT INTO audit_log"));
  assert.ok(audit);
  assert.deepEqual(JSON.parse(String(audit.values[4])), {
    plan_code: "trial",
    status: "trial",
    source: "website_super_admin",
  });
  assert.equal(JSON.parse(String(audit.values[5])).status, "trial");
});

test("website Super Admin can suspend and restore HRMS workspace access", async () => {
  const { database, statements } = mockDatabase({ tenantStatus: "active" });
  const service = new PlatformAdminService(database);
  const suspended = await service.setAccessFromWebsite("admin@example.org", "tenant-1", false);
  assert.equal(suspended.status, "suspended");
  const restored = await service.setAccessFromWebsite("admin@example.org", "tenant-1", true);
  assert.equal(restored.status, "active");
  assert.equal(statements.filter((statement) => statement.sql.includes("INSERT INTO audit_log")).length, 2);
});

test("unknown organisations and features are rejected without applying changes", async () => {
  const { database } = mockDatabase({ tenantExists: false });
  const service = new PlatformAdminService(database);
  await assert.rejects(() => service.setModule(admin, "missing", "payroll", true), NotFoundException);
});
