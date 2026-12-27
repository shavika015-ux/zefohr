import test from "node:test";
import assert from "node:assert/strict";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { AuthService } from "../auth/auth.service.js";
import type { PlatformDatabase } from "../database/platform-database.js";
import type { SeatService } from "../security/seat.service.js";
import {
  tenantUserInviteSchema,
  tenantUserAccessSchema,
  tenantRolePermissionsSchema,
  customRoleCreateSchema,
  tenantUsersListSchema,
} from "./tenant-users.schema.js";
import { TenantUsersService } from "./tenant-users.service.js";

const owner = {
  id: "8acb7696-c914-46a3-a351-123456789abc",
  tenantId: "c04d663b-a4b6-480d-ae1a-32d7db1b593d",
  role: "owner",
};

test("workspace user lists are tenant-filtered and expose no password hashes", async () => {
  let sql = "";
  const db = {
    query: async (query: string) => {
      sql = query;
      return { rows: [] };
    },
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);
  await service.list(owner, tenantUsersListSchema.parse({}));
  assert.match(sql, /u\.tenant_id=\$1/);
  assert.doesNotMatch(sql, /password_hash\s*,/);
});

test("workspace user dashboard summary returns tenant-scoped role and pending-account counts", async () => {
  let sql = "";
  let values: unknown[] = [];
  const db = {
    query: async (query: string, parameters: unknown[] = []) => {
      sql = query;
      values = parameters;
      return { rows: [
        { role: "employee", total: 12, pending: 2 },
        { role: "hr_admin", total: 1, pending: 0 },
      ] };
    },
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);
  const result = await service.dashboardSummary(owner);
  assert.match(sql, /u\.tenant_id=\$1/);
  assert.deepEqual(values, [owner.tenantId]);
  assert.deepEqual(result, {
    total_accounts: 13,
    pending_accounts: 2,
    by_role: [
      { role: "employee", total: 12, pending: 2 },
      { role: "hr_admin", total: 1, pending: 0 },
    ],
  });
});

test("only the workspace owner can manage user records", async () => {
  let queries = 0;
  const db = {
    query: async () => { queries++; return { rows: [] }; },
    transaction: async () => { queries++; return undefined; },
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);
  const hrAdmin = { ...owner, role: "hr_admin" };
  await assert.rejects(
    () => service.list(hrAdmin, tenantUsersListSchema.parse({})),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.invite(hrAdmin, {
      full_name: "New HR",
      email: "new@example.com",
      role: "hr_admin",
    }, "127.0.0.1"),
    ForbiddenException,
  );
  assert.equal(queries, 0);
});

test("user invitations cannot assign owner or platform administrator roles", () => {
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "New Owner",
    email: "owner2@example.com",
    role: "owner",
  }).success, false);
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "New Admin",
    email: "admin@example.com",
    role: "platform_admin",
  }).success, false);
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "Payroll Admin",
    email: "payroll@example.com",
    role: "payroll_admin",
  }).success, true);
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "Employee",
    email: "employee@example.com",
    role: "employee",
    permission_codes: ["hrms.employees.view", "hrms.recruitment.view"],
  }).success, true);
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "HR Manager",
    email: "manager@example.com",
    role: "hr_admin",
    role_codes: ["hr_admin", "manager"],
  }).success, true);
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "Leave Reviewer",
    email: "leave-reviewer@example.com",
    role_codes: ["custom_manager_abc123"],
  }).success, true);
  assert.equal(tenantUserInviteSchema.safeParse({
    full_name: "Duplicate Role",
    email: "duplicate@example.com",
    role: "employee",
    role_codes: ["employee", "employee"],
  }).success, false);
});

test("custom roles must use a non-owner access boundary", () => {
  assert.equal(customRoleCreateSchema.safeParse({
    name: "Leave Reviewer",
    description: "Reviews team leave.",
    base_role: "manager",
    permission_codes: ["hrms.leave.approve"],
  }).success, true);
  assert.equal(customRoleCreateSchema.safeParse({
    name: "Unsafe Owner",
    base_role: "owner",
    permission_codes: ["hrms.users.manage"],
  }).success, false);
});

test("user access assignments cannot grant system user or role administration", () => {
  assert.equal(tenantUserAccessSchema.safeParse({
    permission_codes: ["hrms.employees.view"],
  }).success, true);
  assert.equal(tenantUserAccessSchema.safeParse({
    permission_codes: ["hrms.users.manage"],
  }).success, false);
  assert.equal(tenantUserAccessSchema.safeParse({
    permission_codes: ["hrms.roles.manage"],
  }).success, false);
});

test("role permission updates cannot promote a role beyond its approved boundary", async () => {
  const service = new TenantUsersService({} as PlatformDatabase, {} as SeatService, {} as AuthService);
  await assert.rejects(
    () => service.updateRolePermissions(owner, "payroll_admin",
      tenantRolePermissionsSchema.parse({ permission_codes: ["hrms.payroll.lock"] }), "127.0.0.1"),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.updateRolePermissions(owner, "super_admin",
      tenantRolePermissionsSchema.parse({ permission_codes: [] }), "127.0.0.1"),
    ForbiddenException,
  );
});

test("custom role permission edits stay inside their selected built-in boundary", async () => {
  let queries = 0;
  const db = {
    query: async () => {
      queries++;
      return { rows: [{ base_role: "employee" }], rowCount: 1 };
    },
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);

  await assert.rejects(
    () => service.updateRolePermissions(owner, "custom_employee_abc123",
      tenantRolePermissionsSchema.parse({ permission_codes: ["hrms.payroll.lock"] }), "127.0.0.1"),
    ForbiddenException,
  );
  assert.equal(queries, 1);
});

test("a legacy administrator role cannot be assigned to a different account", async () => {
  const client = {
    query: async () => ({ rows: [{
      id: "6ddae4e0-813f-4b6d-8c21-06b32cc9fbcc",
      role: "hr_admin",
      status: "active",
      password_hash: "hash",
      full_name: "HR Partner",
      email: "hr@example.com",
      created_at: new Date("2026-11-18T00:00:00Z"),
    }] }),
  };
  const db = {
    transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);
  await assert.rejects(
    () => service.update(owner, "6ddae4e0-813f-4b6d-8c21-06b32cc9fbcc", { role: "admin" }, "127.0.0.1"),
    ForbiddenException,
  );
});

test("inviting a member reserves a seat, creates a pending account, and sends setup without returning a token", async () => {
  const statements: string[] = [];
  let reserved = 0;
  let sent: Record<string, unknown> | null = null;
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      statements.push(sql);
      if (sql.includes("SELECT account_id,name FROM tenants")) {
        return { rows: [{ account_id: "22e6d8c9-1c14-4ed5-b0ad-33a01bf42245", name: "Acme" }] };
      }
      if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
        const codes = values?.[1] as string[];
        return { rows: codes.map((code) => ({ id: `${code}-id`, code, base_role: code })), rowCount: codes.length };
      }
      if (sql.includes("INSERT INTO tenant_roles")) {
        return { rows: [{ id: `${String(values?.[2])}-id` }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM tenant_roles WHERE tenant_id=$1 AND code=$2")) {
        return { rows: [{ id: "8c09d026-3317-4e5a-9893-5bf401c52bee" }], rowCount: 1 };
      }
      if (sql.includes("FROM users WHERE email_normalized")) return { rows: [] };
      if (sql.includes("INSERT INTO users")) {
        return { rows: [{
          id: "8a271d76-58f7-44bd-bc21-506c85c77ebd",
          full_name: "New Employee",
          email: "new@example.com",
          role: "employee",
          status: "pending",
          created_at: new Date("2026-11-18T00:00:00Z"),
          has_password: false,
        }] };
      }
      return { rows: [] };
    },
  };
  const db = {
    transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const seats = { assertCanAdd: async () => { reserved++; } } as unknown as SeatService;
  const auth = {
    sendPasswordSetupInvitation: async (value: Record<string, unknown>) => {
      sent = value;
      return true;
    },
  } as unknown as AuthService;
  const service = new TenantUsersService(db, seats, auth);
  const result = await service.invite(owner, {
    full_name: "New Employee",
    email: "new@example.com",
    role: "employee",
    permission_codes: ["hrms.employees.view", "hrms.recruitment.view"],
  }, "127.0.0.1");

  assert.equal(reserved, 1);
  assert.equal(result.status, "pending");
  assert.equal(result.has_password, false);
  assert.equal(result.invitation_email_sent, true);
  assert.equal("password_hash" in result, false);
  assert.equal("token" in result, false);
  assert.equal((sent as Record<string, unknown> | null)?.id, result.id);
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO audit_log")));
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO user_access_profiles")));
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO user_access_profile_permissions")));
});

test("the owner can replace a member's roles with multiple roles atomically", async () => {
  const insertedRoleIds: string[] = [];
  let primaryRole = "";
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("SELECT id,role,status,password_hash,full_name,email,created_at")) {
        return { rows: [{
          id: "member-id",
          role: "employee",
          status: "active",
          password_hash: "hashed",
          full_name: "Team Member",
          email: "member@example.com",
          created_at: new Date("2026-11-18T00:00:00Z"),
        }] };
      }
      if (sql.includes("SELECT r.code")) return { rows: [{ code: "employee" }] };
      if (sql.includes("INSERT INTO tenant_roles")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
        const codes = values?.[1] as string[];
        return { rows: codes.map((code) => ({ id: `${code}-id`, code, base_role: code })), rowCount: codes.length };
      }
      if (sql.includes("UPDATE users SET role=")) primaryRole = String(values?.[2]);
      if (sql.includes("DELETE FROM tenant_user_roles")) return { rows: [], rowCount: 1 };
      if (sql.includes("INSERT INTO tenant_user_roles")) insertedRoleIds.push(String(values?.[2]));
      return { rows: [], rowCount: 1 };
    },
  };
  const db = {
    transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);

  const result = await service.update(owner, "member-id", {
    role_codes: ["hr_admin", "manager"],
  }, "127.0.0.1");

  assert.equal(primaryRole, "hr_admin");
  assert.deepEqual(insertedRoleIds, ["hr_admin-id", "manager-id"]);
  assert.deepEqual(result.role_codes, ["hr_admin", "manager"]);
  assert.equal(result.role, "hr_admin");
});

test("custom role assignment stores the role's base security class", async () => {
  let primaryRole = "";
  const inserted: string[] = [];
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("SELECT id,role,status,password_hash,full_name,email,created_at")) {
        return { rows: [{
          id: "member-id",
          role: "employee",
          status: "active",
          password_hash: "hashed",
          full_name: "Team Member",
          email: "member@example.com",
          created_at: new Date("2026-11-18T00:00:00Z"),
        }] };
      }
      if (sql.includes("SELECT r.code")) return { rows: [{ code: "employee" }] };
      if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
        return { rows: [{ id: "custom-role-id", code: "custom_manager_abc123", base_role: "manager" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO tenant_roles")) return { rows: [], rowCount: 0 };
      if (sql.includes("UPDATE users SET role=")) primaryRole = String(values?.[2]);
      if (sql.includes("INSERT INTO tenant_user_roles")) inserted.push(String(values?.[2]));
      return { rows: [], rowCount: 1 };
    },
  };
  const db = {
    transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);

  const result = await service.update(owner, "member-id", {
    role_codes: ["custom_manager_abc123"],
  }, "127.0.0.1");

  assert.equal(primaryRole, "manager");
  assert.deepEqual(inserted, ["custom-role-id"]);
  assert.deepEqual(result.role_codes, ["custom_manager_abc123"]);
  assert.equal(result.role, "manager");
});

test("owners cannot change their own access or edit the protected owner account", async () => {
  let queries = 0;
  const db = {
    transaction: async () => { queries++; return undefined; },
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);
  await assert.rejects(
    () => service.update(owner, owner.id, { status: "disabled" }, "127.0.0.1"),
    ConflictException,
  );
  await assert.rejects(
    () => service.updateUserAccess(owner, owner.id, { permission_codes: [] }, "127.0.0.1"),
    ConflictException,
  );
  assert.equal(queries, 0);
});

test("an owner can save a tenant-scoped user access profile and audit the selected grants", async () => {
  const statements: string[] = [];
  const auditParameters: unknown[][] = [];
  const targetId = "6ddae4e0-813f-4b6d-8c21-06b32cc9fbcc";
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push(sql);
      if (sql.includes("SELECT DISTINCT permission_code FROM effective")) {
        return { rows: [{ permission_code: "hrms.employees.view" }], rowCount: 1 };
      }
      if (sql.includes("SELECT role FROM users")) {
        return { rows: [{ role: "employee" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO audit_log")) auditParameters.push(values);
      return { rows: [], rowCount: 1 };
    },
  };
  const db = {
    transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client),
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);
  await service.updateUserAccess(owner, targetId, {
    permission_codes: ["hrms.employees.view", "hrms.attendance.manage"],
  }, "127.0.0.1");

  assert.ok(statements.some((sql) => sql.includes("INSERT INTO user_access_profiles")));
  assert.ok(statements.some((sql) => sql.includes("DELETE FROM user_access_profile_permissions")));
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO user_access_profile_permissions")));
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO audit_log") && sql.includes("before_value")));
  assert.deepEqual(JSON.parse(auditParameters[0][5] as string), {
    permission_codes: ["hrms.employees.view"],
  });
  assert.deepEqual(JSON.parse(auditParameters[0][6] as string), {
    permission_codes: ["hrms.employees.view", "hrms.attendance.manage"],
  });
});

test("access history is owner-only, tenant-scoped, and returns only permission deltas", async () => {
  const targetId = "6ddae4e0-813f-4b6d-8c21-06b32cc9fbcc";
  const statements: string[] = [];
  let auditValues: unknown[] = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push(sql);
      if (sql.includes("SELECT id FROM users")) {
        return { rows: [{ id: targetId }], rowCount: 1 };
      }
      auditValues = values;
      return {
        rows: [{
          actor_name: "Workspace Owner",
          action: "hrms.user.access_updated",
          changed_at: new Date("2026-11-19T10:00:00.000Z"),
          before_permission_codes: ["hrms.employees.view", "hrms.attendance.view"],
          after_permission_codes: ["hrms.employees.view", "hrms.payroll.view", "hrms.users.manage"],
        }],
        rowCount: 1,
      };
    },
  } as unknown as PlatformDatabase;
  const service = new TenantUsersService(db, {} as SeatService, {} as AuthService);

  await assert.rejects(
    () => service.userAccessHistory({ ...owner, role: "hr_admin" }, targetId),
    ForbiddenException,
  );
  assert.equal(statements.length, 0);

  const history = await service.userAccessHistory(owner, targetId);
  assert.deepEqual(auditValues, [owner.tenantId, targetId, ["hrms.user.access_updated", "hrms.user.invited"]]);
  assert.match(statements[1], /audit\.tenant_id=\$1/);
  assert.match(statements[1], /audit\.entity_id=\$2/);
  assert.doesNotMatch(statements[1], /password_hash|token|ip_address/);
  assert.deepEqual(history.items, [{
    actor_name: "Workspace Owner",
    action: "Module access updated",
    changed_at: new Date("2026-11-19T10:00:00.000Z"),
    changes_recorded: true,
    added_permission_codes: ["hrms.payroll.view"],
    removed_permission_codes: ["hrms.attendance.view"],
  }]);
});

const inviteWithLocations = async (role: string, locationIds?: string[], pendingLocationIds?: string[]) => {
  const saved: unknown[] = [];
  let audited = "";
  const member = { id: "8a271d76-58f7-44bd-bc21-506c85c77ebd", full_name: "New Person", email: "new@example.com",
    role, status: "pending", created_at: new Date(), has_password: false };
  const client = { query: async (sql: string, values?: unknown[]) => {
    if (sql.includes("SELECT account_id,name FROM tenants")) return { rows: [{ account_id: "a", name: "Acme" }] };
    if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
      const codes = values?.[1] as string[];
      return { rows: codes.map((code) => ({ id: `${code}-id`, code, base_role: code })), rowCount: codes.length };
    }
    if (sql.includes("INSERT INTO tenant_roles")) return { rows: [{ id: "role-id" }], rowCount: 1 };
    if (sql.includes("FROM users WHERE email_normalized")) return { rows: pendingLocationIds
      ? [{ ...member, tenant_id: owner.tenantId, password_hash: null, access_location_ids: pendingLocationIds }] : [] };
    if (sql.includes("SET access_location_ids")) saved.push(values?.[2]);
    if (sql.includes("INSERT INTO audit_log")) audited += JSON.stringify(values);
    if (sql.includes("INSERT INTO users") || sql.includes("UPDATE users SET full_name")) return { rows: [member] };
    return { rows: [], rowCount: 0 };
  } };
  const service = new TenantUsersService(
    { transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client) } as unknown as PlatformDatabase,
    { assertCanAdd: async () => {} } as unknown as SeatService,
    { sendPasswordSetupInvitation: async () => true } as unknown as AuthService,
  );
  await service.invite(owner, { full_name: "New Person", email: "new@example.com", role: role as "hr_admin",
    ...(locationIds ? { location_ids: locationIds } : {}) }, "127.0.0.1");
  return { saved, audited };
};

test("an invitation can limit a member to chosen locations", async () => {
  const location = "0d1b5d0a-6f0c-4c43-9d8b-0a7a5a1f0001";
  const limited = await inviteWithLocations("hr_admin", [location]);
  assert.deepEqual(limited.saved, [[location]]);
  assert.ok(limited.audited.includes(location));
  assert.deepEqual((await inviteWithLocations("hr_admin")).saved, []);
  assert.deepEqual((await inviteWithLocations("hr_admin", undefined, [location])).saved, [null], "inviting again can restore all locations");
  await assert.rejects(() => inviteWithLocations("payroll_admin", [location]), /Payroll roles need access to all locations/);
});

test("whose records a role sees can be changed for manager roles only", async () => {
  const saved: unknown[][] = [];
  const client = { query: async (sql: string, values?: unknown[]) => {
    if (sql.includes("SET record_scope")) saved.push(values ?? []);
    return { rows: [{ id: "role-id" }], rowCount: 1 };
  } };
  const service = new TenantUsersService(
    { transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client) } as unknown as PlatformDatabase,
    {} as SeatService, {} as AuthService);
  await service.updateRolePermissions(owner, "manager", { permission_codes: ["hrms.leave.view"], record_scope: "all" }, "");
  assert.deepEqual(saved, [["role-id", "all"]]);
  await service.updateRolePermissions(owner, "manager", { permission_codes: ["hrms.leave.view"] }, "");
  assert.equal(saved.length, 1);
  for (const code of ["employee", "hr_admin", "payroll_admin"]) {
    await assert.rejects(() => service.updateRolePermissions(owner, code, { permission_codes: [], record_scope: "all" }, ""), ForbiddenException);
  }
});

test("custom roles can hold any assignable permission and take a type that honours it", async () => {
  const inserts: unknown[][] = [];
  const client = { query: async (sql: string, values?: unknown[]) => {
    if (sql.includes("INSERT INTO tenant_roles") && sql.includes("false")) inserts.push(values ?? []);
    return { rows: [{ id: "role-id" }], rowCount: 1 };
  } };
  const service = new TenantUsersService(
    { transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client) } as unknown as PlatformDatabase,
    {} as SeatService, {} as AuthService);
  const create = (base_role: "hr_admin" | "payroll_admin" | "manager" | "employee", permission_codes: string[], record_scope?: "own" | "team" | "all") =>
    service.createCustomRole(owner, { name: "Mixed", description: "", base_role, permission_codes, record_scope }, "");

  assert.equal((await create("employee", ["hrms.leave.request"])).base_role, "employee");
  assert.equal((await create("employee", ["hrms.employees.view", "hrms.payroll.view"])).base_role, "manager");
  assert.equal((await create("payroll_admin", ["hrms.payroll.view", "hrms.leave.approve"])).base_role, "hr_admin");
  assert.equal((await create("manager", ["hrms.payroll.create", "hrms.payroll.approve"])).base_role, "manager");
  assert.equal((await create("manager", ["hrms.attendance.manage"], "all")).base_role, "manager");
  assert.equal(inserts.length, 5);
  await assert.rejects(() => create("manager", ["hrms.attendance.manage"], "team"), /covers everyone/);
  await assert.rejects(() => create("employee", ["hrms.leave.manage"]), /covers everyone/);
  await assert.rejects(() => create("hr_admin", ["hrms.users.manage"]), ForbiddenException);
  await assert.rejects(() => create("hr_admin", ["hrms.roles.manage"]), ForbiddenException);
  await assert.rejects(() => create("hr_admin", ["hrms.made.up"]), ForbiddenException);
});

test("a role with company payroll access cannot be limited to locations", async () => {
  const invite = (permission_code: string) => {
    const client = { query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("SELECT account_id,name FROM tenants")) return { rows: [{ account_id: "a", name: "Acme" }] };
      if (sql.includes("SELECT id,code,base_role FROM tenant_roles")) {
        return { rows: (values?.[1] as string[]).map((code) => ({ id: "role-id", code, base_role: "manager" })), rowCount: 1 };
      }
      if (sql.includes("SELECT permission_code FROM role_permissions")) return { rows: [{ permission_code }], rowCount: 1 };
      if (sql.includes("INSERT INTO users")) return { rows: [{ id: "new-user", role: "manager", email: "a@example.com", full_name: "A" }] };
      return { rows: [], rowCount: 0 };
    } };
    return new TenantUsersService(
      { transaction: async (work: (tx: typeof client) => Promise<unknown>) => work(client) } as unknown as PlatformDatabase,
      { assertCanAdd: async () => {} } as unknown as SeatService,
      { sendPasswordSetupInvitation: async () => true } as unknown as AuthService,
    ).invite(owner, { full_name: "A", email: "a@example.com", role_codes: ["custom_manager_1"],
      location_ids: ["0d1b5d0a-6f0c-4c43-9d8b-0a7a5a1f0001"] }, "127.0.0.1");
  };
  await assert.rejects(() => invite("hrms.payroll.view"), /access to all locations/);
  assert.equal((await invite("hrms.payroll.self_view")).id, "new-user");
});
