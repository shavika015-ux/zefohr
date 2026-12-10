import test from "node:test";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { assignTenantUserRole, replaceTenantUserRoles, resolveAssignableTenantRoles } from "./tenant-role-provisioning.js";

test("role assignment uses a non-reserved alias when removing an old system role", async () => {
  const statements: string[] = [];
  const client = {
    query: async (sql: string) => {
      statements.push(sql);
      return sql.startsWith("SELECT id FROM tenant_roles")
        ? { rows: [{ id: "employee-role-id" }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    },
  } as unknown as PoolClient;

  await assignTenantUserRole(client, "tenant-id", "user-id", "employee");

  assert.equal(statements.length, 3);
  assert.match(statements[1], /USING tenant_roles assigned_role/);
  assert.doesNotMatch(statements[1], /\bcurrent_role\b/i);
});

test("role replacement preserves every selected assignable role", async () => {
  const statements: string[] = [];
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      statements.push(sql);
      if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
        const codes = values?.[1] as string[];
        return {
          rows: codes.map((code) => ({ id: `${code}-id`, code, base_role: code })),
          rowCount: codes.length,
        };
      }
      if (sql.includes("INSERT INTO tenant_roles")) {
        const roleCode = values?.[2] as string;
        return { rows: [{ id: `${roleCode}-id` }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as PoolClient;

  await replaceTenantUserRoles(client, "tenant-id", "user-id", ["hr_admin", "manager"]);

  const roleRemoval = statements.find((sql) => sql.includes("DELETE FROM tenant_user_roles"));
  assert.ok(roleRemoval);
  assert.match(roleRemoval, /code=ANY\(\$3::text\[\]\)/);
  assert.equal(statements.filter((sql) => sql.includes("INSERT INTO tenant_user_roles")).length, 2);
});

test("role replacement rejects Super Admin and an empty role set", async () => {
  const client = { query: async () => { throw new Error("No database operation expected."); } } as unknown as PoolClient;
  await assert.rejects(() => replaceTenantUserRoles(client, "tenant-id", "user-id", ["super_admin"]));
  await assert.rejects(() => replaceTenantUserRoles(client, "tenant-id", "user-id", []));
});

test("custom role assignment resolves only tenant-owned roles with a non-owner boundary", async () => {
  let selection = "";
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
        selection = sql;
        const codes = values?.[1] as string[];
        return {
          rows: codes.map((code) => ({ id: "custom-id", code, base_role: "manager" })),
          rowCount: codes.length,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as PoolClient;

  const roles = await resolveAssignableTenantRoles(client, "tenant-id", ["custom_manager_abc123"]);

  assert.equal(roles[0].base_role, "manager");
  assert.match(selection, /tenant_id=\$1/);
  assert.match(selection, /is_system=false AND base_role IN/);
  assert.doesNotMatch(selection, /base_role='owner'/);
});
