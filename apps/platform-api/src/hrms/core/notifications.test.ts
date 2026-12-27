import test from "node:test";
import assert from "node:assert/strict";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { NotificationsService } from "./notifications.service.js";

function notificationDatabase() {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const tenantDb = {
    withTenantTransaction: async <T>(
      work: (client: {
        query: (sql: string, values?: unknown[]) => Promise<{
          rows: Record<string, unknown>[];
          rowCount?: number;
        }>;
      }) => Promise<T>,
    ) => work({
      query: async (sql, values = []) => {
        statements.push({ sql, values });
        if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
        if (sql.includes("SELECT id FROM core_employees")) return { rows: [{ id: "employee-1" }] };
        if (sql.includes("count(*)")) return { rows: [{ unread_count: "0" }] };
        return { rows: [], rowCount: 0 };
      },
    }),
  } as unknown as TenantDbService;
  return { tenantDb, statements };
}

test("notification queries include only enabled modules the user can view", async () => {
  const { tenantDb, statements } = notificationDatabase();
  const service = new NotificationsService(tenantDb);
  await service.list({
    id: "user-1",
    tenantId: "tenant-1",
    email: "employee@example.org",
    role: "employee",
    fullName: "Employee",
    enabledModules: ["hrms_core", "attendance"],
    permissionCodes: ["hrms.employee_details.view", "hrms.attendance.view", "hrms.leave.view"],
  });
  const listQuery = statements.find((item) => item.sql.includes("SELECT id,category,title"));
  const employeeQuery = statements.find((item) => item.sql.includes("SELECT id FROM core_employees"));
  assert.ok(listQuery);
  assert.ok(employeeQuery);
  assert.doesNotMatch(employeeQuery.sql, /archived_at/);
  assert.deepEqual(listQuery.values[2], ["letter", "profile", "attendance"]);
});

test("notification queries omit categories for disabled modules", async () => {
  const { tenantDb, statements } = notificationDatabase();
  const service = new NotificationsService(tenantDb);
  await service.list({
    id: "user-1",
    tenantId: "tenant-1",
    email: "employee@example.org",
    role: "employee",
    fullName: "Employee",
    enabledModules: ["hrms_core", "payroll"],
    permissionCodes: ["hrms.employee_details.view", "hrms.payroll.self_view", "hrms.leave.view"],
  });
  const listQuery = statements.find((item) => item.sql.includes("SELECT id,category,title"));
  assert.ok(listQuery);
  assert.deepEqual(listQuery.values[2], ["letter", "profile", "payroll", "tax_declaration"]);
});
