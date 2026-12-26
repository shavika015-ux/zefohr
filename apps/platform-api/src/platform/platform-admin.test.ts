import test from "node:test";
import assert from "node:assert/strict";
import { ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from "@nestjs/common";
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

test("platform overview is tenantless platform-admin only and reads live aggregate values", async () => {
  let query = "";
  const database = {
    query: async (sql: string) => {
      query = sql;
      return { rowCount: 1, rows: [{
        companies: 7, provisioning: 1, suspended: 2, active_trials: 3,
        past_due: 1, payments_pending: 4, failed_provisioning_jobs: 2,
        jobs_in_progress: 1, failed_outbox_events: 0,
      }] };
    },
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  const result = await service.ownerOverview(admin);
  assert.equal(result.companies, 7);
  assert.equal(result.payroll_metrics, null);
  assert.match(query, /FROM tenants/);
  await assert.rejects(() => service.ownerOverview({ ...admin, role: "owner" }), ForbiddenException);
});

test("Owner Admin audit history is read-only, tenantless, and returns bounded records", async () => {
  let capturedQuery = "";
  let capturedValues: unknown[] = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      capturedQuery = sql;
      capturedValues = values;
      return { rowCount: 1, rows: [{ id: "event-1", action: "platform.system_setting.updated" }] };
    },
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  const result = await service.ownerAuditLog(admin, 900);
  assert.equal(result.items.length, 1);
  assert.equal(result.limit, 500);
  assert.deepEqual(capturedValues, [500]);
  assert.match(capturedQuery, /ORDER BY a\.created_at DESC/);
  assert.doesNotMatch(capturedQuery, /before_value|after_value/);
  await assert.rejects(() => service.ownerAuditLog({ ...admin, tenantId: "tenant-1" }), UnauthorizedException);
});

test("Owner Admin plan catalogue reads current platform data and rejects tenant-scoped access", async () => {
  let capturedQuery = "";
  const database = {
    query: async (sql: string) => {
      capturedQuery = sql;
      return { rowCount: 1, rows: [{ code: "growth", monthly_amount_minor: "199900" }] };
    },
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  const result = await service.ownerPlans(admin);
  assert.equal(result.items[0]?.code, "growth");
  assert.match(capturedQuery, /FROM plans p/);
  assert.match(capturedQuery, /LEFT JOIN subscriptions s/);
  await assert.rejects(() => service.ownerPlans({ ...admin, tenantId: "tenant-1" }), UnauthorizedException);
});

test("Owner Admin payment history returns a complete twelve-month INR series without mock revenue", async () => {
  const queries: string[] = [];
  const database = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("WITH calendar AS")) {
        return { rows: Array.from({ length: 12 }, (_, index) => ({
          month: `2026-${String(index + 1).padStart(2, "0")}`,
          total_minor: index === 0 ? "125000" : "0",
          is_current: index === 11,
        })) };
      }
      return { rows: [{ id: "payment-1", provider: "razorpay" }] };
    },
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  const result = await service.ownerPayments(admin);
  const monthQuery = queries.find((query) => query.includes("WITH calendar AS"))!;
  assert.equal(result.months.length, 12);
  assert.equal(result.months[1]?.total_minor, "0");
  assert.equal(result.collected_this_month_minor, "0");
  assert.match(monthQuery, /p\.provider<>'mock'/);
  assert.match(monthQuery, /generate_series/);
  await assert.rejects(() => service.ownerPayments({ ...admin, role: "owner" }), ForbiddenException);
});

test("system setting options only allow supported masters and write an audit record", async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const option = {
    id: "30000000-0000-4000-8000-000000000003",
    master_key: "company-setup:pay-cycle:pay_period",
    code: "monthly",
    name: "Monthly period",
    sort_order: 10,
    is_active: true,
    metadata: {},
  };
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("INSERT INTO platform_company_setup_options")) {
        return { rowCount: 1, rows: [option] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const database = {
    transaction: async <T>(work: (tx: typeof client) => Promise<T>) => work(client),
    query: async () => ({ rowCount: 0, rows: [] }),
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  const result = await service.createSystemOption(admin, {
    master_key: option.master_key,
    code: option.code,
    name: option.name,
    sort_order: 10,
    is_active: true,
  });
  assert.equal(result.id, option.id);
  assert.equal(statements.filter((entry) => entry.sql.includes("INSERT INTO audit_log")).length, 1);
  await assert.rejects(() => service.createSystemOption(admin, {
    master_key: "company-setup:esi:employee_rate",
    code: "override",
    name: "Override",
    sort_order: 1,
    is_active: true,
  }), ConflictException);
});

test("salary system masters preserve the payroll codes required by calculation logic", async () => {
  const service = new PlatformAdminService({
    transaction: async <T>(work: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rowCount: number; rows: Record<string, unknown>[] }> }) => Promise<T>) =>
      work({ query: async () => ({ rowCount: 1, rows: [{
        id: "40000000-0000-4000-8000-000000000004",
        master_key: "company-setup:payroll:component_type",
        code: "earning",
        name: "Earning",
        is_active: true,
      }] }) }),
  } as unknown as PlatformDatabase);
  await assert.rejects(() => service.createSystemOption(admin, {
    master_key: "company-setup:payroll:component_type",
    code: "new_type", name: "New type", sort_order: 90, is_active: true,
  }), ConflictException);
  await assert.rejects(() => service.updateSystemOption(admin, "40000000-0000-4000-8000-000000000004", {
    name: "Earning", description: null, metadata: {}, sort_order: 10, is_active: false,
  }), ConflictException);
});

test("statutory rule drafts get a version and an atomic platform audit entry", async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const created = {
    id: "50000000-0000-4000-8000-000000000005", rule_code: "pf", jurisdiction_type: "all_india",
    state_code: "", zone_code: "", version: 3, effective_from: "2026-04-01",
    effective_to: null, status: "draft", rule_data: { employee_rate: null },
    source_title: null, source_reference: null, source_url: null, change_note: "Draft for review",
    created_by: admin.id,
  };
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("SELECT COALESCE(max(version)")) return { rowCount: 1, rows: [{ version: 3 }] };
      if (sql.includes("INSERT INTO platform_statutory_rule_sets")) return { rowCount: 1, rows: [created] };
      return { rowCount: 1, rows: [] };
    },
  };
  const database = {
    transaction: async <T>(work: (tx: typeof client) => Promise<T>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  const result = await service.createStatutoryRuleDraft(admin, {
    rule_code: "pf", jurisdiction_type: "all_india", state_code: "", zone_code: "",
    effective_from: "2026-04-01", effective_to: null,
    rule_data: { employee_rate: null }, source_title: null, source_reference: null,
    source_url: null, change_note: "Draft for review",
  });
  assert.equal(result.version, 3);
  assert.equal(statements.find((entry) => entry.sql.includes("INSERT INTO platform_statutory_rule_sets"))?.values[4], 3);
  assert.equal(statements.filter((entry) => entry.sql.includes("INSERT INTO audit_log")).length, 1);
});

test("statutory approval requires a different administrator and complete source-backed values", async () => {
  const pending = {
    id: "60000000-0000-4000-8000-000000000006", rule_code: "pf", jurisdiction_type: "all_india",
    state_code: "", zone_code: "", version: 1, effective_from: "2026-04-01",
    effective_to: null, status: "pending_approval",
    rule_data: { employee_rate: 0, employer_rate: 0, wage_ceiling: null },
    source_title: "Official notification", source_reference: "Test citation",
    source_url: "https://example.gov.in/notification", change_note: "Verified source update",
    created_by: "creator",
  };
  let updated = false;
  const client = {
    query: async (sql: string) => {
      if (sql.includes("SELECT * FROM platform_statutory_rule_sets")) return { rowCount: 1, rows: [pending] };
      if (sql.includes("UPDATE platform_statutory_rule_sets")) {
        updated = true;
        return { rowCount: 1, rows: [{ ...pending, status: "approved", approved_by: admin.id }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const database = {
    transaction: async <T>(work: (tx: typeof client) => Promise<T>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  await assert.rejects(() => service.approveStatutoryRule(admin, pending.id, false), ConflictException);
  await assert.rejects(() => service.approveStatutoryRule({ ...admin, id: "creator" }, pending.id, true), ConflictException);
  await service.approveStatutoryRule({ ...admin, id: "another-admin" }, pending.id, true);
  assert.equal(updated, true);
});

test("statutory rule versions cannot overlap a published period", async () => {
  const approved = {
    id: "70000000-0000-4000-8000-000000000007", rule_code: "pf", jurisdiction_type: "all_india",
    state_code: "", zone_code: "", version: 2, effective_from: "2026-04-01",
    effective_to: null, status: "approved",
    rule_data: { employee_rate: 0, employer_rate: 0, wage_ceiling: null },
    source_title: "Official notification", source_reference: "Test citation",
    source_url: "https://example.gov.in/notification", change_note: "Verified source update",
    created_by: "creator", approved_by: "reviewer",
  };
  let publishUpdateCalled = false;
  const client = {
    query: async (sql: string) => {
      if (sql.includes("SELECT * FROM platform_statutory_rule_sets")) return { rowCount: 1, rows: [approved] };
      if (sql.includes("SELECT id FROM platform_statutory_rule_sets")) return { rowCount: 1, rows: [{ id: "existing-publication" }] };
      if (sql.includes("UPDATE platform_statutory_rule_sets")) publishUpdateCalled = true;
      return { rowCount: 1, rows: [] };
    },
  };
  const database = {
    transaction: async <T>(work: (tx: typeof client) => Promise<T>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new PlatformAdminService(database);
  await assert.rejects(() => service.publishStatutoryRule(admin, approved.id), ConflictException);
  assert.equal(publishUpdateCalled, false);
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
