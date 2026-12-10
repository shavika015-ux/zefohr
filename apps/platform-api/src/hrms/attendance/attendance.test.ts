import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { AttendanceService } from "./attendance.service.js";
import {
  attendanceListSchema,
  attendanceRecordSchema,
} from "./attendance.schema.js";

const owner = {
  id: "owner-one",
  tenantId: "10000000-0000-4000-8000-000000000001",
  role: "owner",
  fullName: "Workspace Owner",
};

test("attendance contracts reject unsafe or inconsistent values", () => {
  assert.equal(attendanceRecordSchema.safeParse({
    employee_id: "20000000-0000-4000-8000-000000000001",
    work_date: "2026-11-17",
    status: "absent",
    check_in_at: "2026-11-17T09:00:00Z",
    tenant_id: owner.tenantId,
  }).success, false);
  assert.equal(attendanceRecordSchema.safeParse({
    employee_id: "20000000-0000-4000-8000-000000000001",
    work_date: "2026-11-17",
    status: "present",
    check_out_at: "2026-11-17T18:00:00Z",
  }).success, false);
  assert.equal(attendanceListSchema.safeParse({
    from_date: "2026-12-31",
    to_date: "2026-12-01",
  }).success, false);
  assert.equal(attendanceListSchema.safeParse({
    from_date: "2026-12-01",
    to_date: "2026-12-31",
    limit: "1000",
  }).success, true);
});

test("attendance summary and lists are scoped to the verified tenant", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string, params: unknown[] = []) => {
          queries.push({ sql, params });
          return { rows: [{}], rowCount: 0 };
        },
      }),
  } as unknown as TenantDbService;
  const service = new AttendanceService(tenantDb, {} as PlatformDatabase);
  await service.summary(owner, "2026-11-17");
  await service.attendance(owner, { work_date: "2026-11-17", limit: 50 });
  assert.equal(queries.length, 2);
  assert.ok(queries.every(({ sql, params }) =>
    sql.includes("tenant_id=$1") && params[0] === owner.tenantId,
  ));
});

test("attendance lists query and return records across the requested date range", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string, params: unknown[] = []) => {
          queries.push({ sql, params });
          return { rows: [{ id: "record-one" }, { id: "record-two" }], rowCount: 2 };
        },
      }),
  } as unknown as TenantDbService;
  const service = new AttendanceService(tenantDb, {} as PlatformDatabase);
  const result = await service.attendance(owner, {
    from_date: "2026-12-01",
    to_date: "2026-12-31",
    limit: 1,
  });
  assert.equal(queries.length, 1);
  assert.match(queries[0]!.sql, /a\.work_date >= \$2 AND a\.work_date <= \$3/);
  assert.deepEqual(queries[0]!.params.slice(0, 3), [
    owner.tenantId,
    "2026-12-01",
    "2026-12-31",
  ]);
  assert.deepEqual(result, {
    work_date: "2026-12-31",
    from_date: "2026-12-01",
    to_date: "2026-12-31",
    items: [{ id: "record-one" }],
    has_more: true,
  });
});

test("attendance writes verify employee membership in the current tenant", async () => {
  const queries: string[] = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string) => {
          queries.push(sql);
          return { rows: [], rowCount: 0 };
        },
      }),
  } as unknown as TenantDbService;
  const service = new AttendanceService(tenantDb, {} as PlatformDatabase);
  await assert.rejects(() => service.recordAttendance(owner, {
    employee_id: "20000000-0000-4000-8000-000000000001",
    work_date: "2026-11-17",
    status: "present",
  }, ""), NotFoundException);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /core_employees WHERE tenant_id=\$1 AND id=\$2/);
});

test("non-admins and unlinked users cannot manage tenant attendance", async () => {
  const tenantDb = {
    withTenantTransaction: async () => {
      throw new Error("DB should not be reached");
    },
  } as unknown as TenantDbService;
  const service = new AttendanceService(tenantDb, {} as PlatformDatabase);
  assert.throws(() => service.summary({ ...owner, role: "employee" }, "2026-11-17"), ForbiddenException);
  assert.throws(() => service.summary({ ...owner, tenantId: null }), ForbiddenException);
});
