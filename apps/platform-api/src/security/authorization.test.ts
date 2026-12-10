import test from "node:test";
import assert from "node:assert/strict";
import { ForbiddenException } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import type { PlatformDatabase } from "../database/platform-database.js";
import { RequirePermissionGuard } from "./authorization.js";

function contextFor(user: {
  id: string;
  tenantId: string;
  activeRoleCode?: string | null;
  permissionCodes?: string[];
} | undefined) {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

test("permission guard fallback checks only the active role in the user's own tenant", async () => {
  let query = "";
  let params: unknown[] = [];
  const database = {
    query: async (sql: string, values: unknown[]) => {
      query = sql;
      params = values;
      return { rows: [{}], rowCount: 1 };
    },
  } as unknown as PlatformDatabase;
  const reflector = {
    getAllAndOverride: () => "hrms.payroll.submit",
  } as unknown as Reflector;
  const guard = new RequirePermissionGuard(reflector, database);
  assert.equal(await guard.canActivate(contextFor({
    id: "user-1", tenantId: "tenant-1", activeRoleCode: "payroll_admin",
  })), true);
  assert.match(query, /tur\.tenant_id=\$1 AND tur\.user_id=\$2 AND role\.code=\$3 AND rp\.permission_code=\$4/);
  assert.deepEqual(params, ["tenant-1", "user-1", "payroll_admin", "hrms.payroll.submit"]);
});

test("an explicit user access profile cannot exceed the active role", async () => {
  let queries = 0;
  const database = {
    query: async () => { queries++; return { rows: [{}], rowCount: 1 }; },
  } as unknown as PlatformDatabase;
  const reflector = {
    getAllAndOverride: () => "hrms.payroll.lock",
  } as unknown as Reflector;
  const guard = new RequirePermissionGuard(reflector, database);
  await assert.rejects(
    () => guard.canActivate(contextFor({
      id: "user-1",
      tenantId: "tenant-1",
      permissionCodes: ["hrms.payroll.view"],
    })),
    ForbiddenException,
  );
  assert.equal(queries, 0);
});

test("the precomputed active-role permission authorizes without another role lookup", async () => {
  let queries = 0;
  const database = {
    query: async () => { queries++; return { rows: [], rowCount: 0 }; },
  } as unknown as PlatformDatabase;
  const reflector = {
    getAllAndOverride: () => "hrms.payroll.view",
  } as unknown as Reflector;
  const guard = new RequirePermissionGuard(reflector, database);
  assert.equal(await guard.canActivate(contextFor({
    id: "user-1",
    tenantId: "tenant-1",
    permissionCodes: ["hrms.payroll.view", "hrms.payroll.approve"],
  })), true);
  assert.equal(queries, 0);
});

test("permission guard denies a role without the requested permission", async () => {
  const database = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as PlatformDatabase;
  const reflector = {
    getAllAndOverride: () => "hrms.payroll.lock",
  } as unknown as Reflector;
  const guard = new RequirePermissionGuard(reflector, database);
  await assert.rejects(
    () => guard.canActivate(contextFor({ id: "user-1", tenantId: "tenant-1" })),
    ForbiddenException,
  );
});
