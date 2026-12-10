import test from "node:test";
import assert from "node:assert/strict";
import type { ExecutionContext } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import { AuthGuard } from "./auth.guard.js";
import { createAccessToken } from "./session-token.js";

test("the selected assigned role becomes the effective server-side identity", async () => {
  const previousSecret = process.env.JWT_SIGNING_SECRET;
  process.env.JWT_SIGNING_SECRET = "test-only-secret-with-at-least-32-bytes";
  try {
    const userId = "dc4d3415-a1b5-46f1-902d-1c4f23e518bb";
    const tenantId = "f64e1c2e-2db2-4bc5-9cf9-df96a458da31";
    const token = createAccessToken({
      userId,
      tenantId,
      role: "hr_admin",
      credentialVersion: "0",
    });
    let queryValues: unknown[] = [];
    let queryText = "";
    const database = {
      query: async (sql: string, values: unknown[]) => {
        queryText = sql;
        queryValues = values;
        return { rows: [{
          id: userId,
          tenant_id: tenantId,
          role: "hr_admin",
          email: "manager@example.com",
          full_name: "Manager Account",
          user_status: "active",
          tenant_status: "active",
          credential_version: "0",
          active_role_code: "manager",
          active_role: "manager",
          available_roles: [
            { code: "hr_admin", name: "HR Admin" },
            { code: "manager", name: "Manager" },
          ],
          permission_codes: ["hrms.leave.approve"],
          access_profile_assigned: true,
        }] };
      },
    } as unknown as PlatformDatabase;
    const request = {
      headers: {
        authorization: `Bearer ${token}`,
        "x-active-role": "manager",
      },
    } as unknown as { headers: Record<string, string>; user?: Record<string, unknown> };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    await new AuthGuard(database).canActivate(context);

    assert.equal(queryValues[0], userId);
    assert.equal(queryValues[1], "manager");
    assert.match(queryText, /active_assignment\.code=selected\.code/);
    assert.match(queryText, /user_access_profile_permissions/);
    assert.equal(request.user?.role, "manager");
    assert.equal(request.user?.activeRoleCode, "manager");
    assert.deepEqual(request.user?.permissionCodes, ["hrms.leave.approve"]);
    assert.deepEqual(request.user?.availableRoles, [
      { code: "hr_admin", name: "HR Admin" },
      { code: "manager", name: "Manager" },
    ]);
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SIGNING_SECRET;
    else process.env.JWT_SIGNING_SECRET = previousSecret;
  }
});

test("a selected custom role uses its bounded base role and custom permission set", async () => {
  const previousSecret = process.env.JWT_SIGNING_SECRET;
  process.env.JWT_SIGNING_SECRET = "test-only-secret-with-at-least-32-bytes";
  try {
    const userId = "dc4d3415-a1b5-46f1-902d-1c4f23e518bb";
    const tenantId = "f64e1c2e-2db2-4bc5-9cf9-df96a458da31";
    const customCode = "custom_manager_abc123";
    const token = createAccessToken({
      userId,
      tenantId,
      role: "manager",
      credentialVersion: "0",
    });
    const database = {
      query: async (sql: string, values: unknown[]) => {
        assert.match(sql, /r\.base_role IN/);
        assert.equal(values[1], customCode);
        return { rows: [{
          id: userId,
          tenant_id: tenantId,
          role: "manager",
          email: "manager@example.com",
          full_name: "Manager Account",
          user_status: "active",
          tenant_status: "active",
          credential_version: "0",
          active_role_code: customCode,
          active_role: "manager",
          available_roles: [{ code: customCode, name: "Team Leave Reviewer" }],
          permission_codes: ["hrms.leave.approve"],
          access_profile_assigned: false,
        }] };
      },
    } as unknown as PlatformDatabase;
    const request = {
      headers: {
        authorization: `Bearer ${token}`,
        "x-active-role": customCode,
      },
    } as unknown as { headers: Record<string, string>; user?: Record<string, unknown> };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    await new AuthGuard(database).canActivate(context);

    assert.equal(request.user?.role, "manager");
    assert.equal(request.user?.activeRoleCode, customCode);
    assert.deepEqual(request.user?.permissionCodes, ["hrms.leave.approve"]);
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SIGNING_SECRET;
    else process.env.JWT_SIGNING_SECRET = previousSecret;
  }
});
