import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import {
  leaveDecisionSchema,
  leaveRequestSchema,
} from "./leave.schema.js";
import { LeaveRequestService } from "./leave-request.service.js";

const owner = {
  id: "owner-one",
  tenantId: "10000000-0000-4000-8000-000000000001",
  role: "owner",
  fullName: "Workspace Owner",
};

test("leave request contracts reject reversed dates and invalid decisions", () => {
  assert.equal(leaveRequestSchema.safeParse({
    employee_id: "20000000-0000-4000-8000-000000000001",
    leave_type: "annual",
    starts_on: "2026-11-20",
    ends_on: "2026-11-19",
    reason: "Personal time",
  }).success, false);
  assert.equal(leaveDecisionSchema.safeParse({ status: "pending" }).success, false);
});

test("overlapping leave requests are rejected before insertion", async () => {
  const queries: string[] = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string) => {
          queries.push(sql);
          if (sql.includes("SELECT status FROM core_employees")) {
            return { rows: [{ status: "active" }], rowCount: 1 };
          }
          if (sql.includes("SELECT 1 FROM core_leave_types")) {
            return { rows: [{ exists: true }], rowCount: 1 };
          }
          if (sql.includes("SELECT 1 FROM leave_requests")) {
            return { rows: [{ exists: true }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
  } as unknown as TenantDbService;
  const service = new LeaveRequestService(tenantDb, {} as PlatformDatabase);
  await assert.rejects(() => service.createLeaveRequest(owner, {
    employee_id: "20000000-0000-4000-8000-000000000001",
    leave_type: "annual",
    starts_on: "2026-11-20",
    ends_on: "2026-11-21",
    reason: "Personal time",
  }, ""), ConflictException);
  assert.equal(queries.some((sql) => sql.includes("INSERT INTO leave_requests")), false);
});

test("only workspace managers can list tenant leave requests", () => {
  const tenantDb = {
    withTenantTransaction: async () => {
      throw new Error("DB should not be reached");
    },
  } as unknown as TenantDbService;
  const service = new LeaveRequestService(tenantDb, {} as PlatformDatabase);
  assert.throws(() => service.leaveRequests(
    { ...owner, role: "employee" },
    { limit: 50 },
  ), ForbiddenException);
});
