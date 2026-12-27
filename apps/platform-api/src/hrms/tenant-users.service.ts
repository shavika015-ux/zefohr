import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { AuthService } from "../auth/auth.service.js";
import { PlatformDatabase } from "../database/platform-database.js";
import { SeatService } from "../security/seat.service.js";
import { recordScopeForRole, type RecordScope } from "../security/user-permissions.js";
import {
  customRoleType,
  EVERYONE_RECORD_PERMISSIONS,
  HRMS_PERMISSIONS,
  HRMS_ROLE_TEMPLATES,
  isCompanyPayrollPermission,
  roleCodeForUserRole,
} from "../security/hrms-role-catalog.js";
import {
  assignTenantUserRole,
  ensureTenantRoleCatalog,
  replaceTenantUserRoles,
  resolveAssignableTenantRoles,
} from "../security/tenant-role-provisioning.js";
import type {
  TenantUserAccess,
  TenantRolePermissions,
  CustomRoleCreate,
  CustomRoleUpdate,
  TenantUserInvite,
  TenantUserUpdate,
  TenantUsersListQuery,
} from "./tenant-users.schema.js";

export type TenantUserActor = {
  id: string;
  tenantId: string | null;
  role: string;
};

type TenantUserRecord = {
  id: string;
  full_name: string;
  email: string;
  role: string;
  role_codes?: string[];
  status: string;
  created_at: Date | string;
  has_password: boolean;
};

const roleLabels: Record<string, string> = {
  owner: "Super Admin",
  admin: "Legacy administrator",
  hr_admin: "HR Admin",
  payroll_admin: "Payroll Admin",
  manager: "Manager",
  employee: "Employee",
};
const systemOnlyPermissions = new Set(["hrms.users.manage", "hrms.roles.manage"]);
const assignablePermissionCodes = new Set(
  HRMS_PERMISSIONS.map((permission) => permission.code).filter((code) => !systemOnlyPermissions.has(code)),
);
const accessHistoryActions = ["hrms.user.access_updated", "hrms.user.invited"];

const encodeCursor = (createdAt: Date | string, id: string) =>
  Buffer.from(JSON.stringify([new Date(createdAt).toISOString(), id])).toString("base64url");

const decodeCursor = (cursor?: string) => {
  if (!cursor) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(value) || value.length !== 2 ||
        typeof value[0] !== "string" || !Number.isFinite(Date.parse(value[0])) ||
        typeof value[1] !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value[1])) {
      throw new Error();
    }
    return [new Date(value[0]).toISOString(), value[1]] as const;
  } catch {
    throw new ConflictException("This team-list cursor is invalid. Refresh the list to continue.");
  }
};

@Injectable()
export class TenantUsersService {
  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(SeatService) private readonly seats: SeatService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async list(actor: TenantUserActor, query: TenantUsersListQuery) {
    const tenantId = this.requireOwner(actor);
    const cursor = decodeCursor(query.cursor);
    const result = await this.database.query<TenantUserRecord>(
      `SELECT u.id,u.full_name,u.email,u.role,u.status,u.created_at,
              (u.password_hash IS NOT NULL) AS has_password,
              COALESCE((
                SELECT array_agg(r.code ORDER BY
                  (r.code=CASE WHEN u.role IN ('owner','admin') THEN 'super_admin' ELSE u.role END) DESC,
                  r.name)
                FROM tenant_user_roles tur
                JOIN tenant_roles r ON r.tenant_id=tur.tenant_id AND r.id=tur.role_id
                WHERE tur.tenant_id=u.tenant_id AND tur.user_id=u.id
                  AND ((r.is_system=true AND r.code=ANY($6::text[]))
                    OR (r.is_system=false AND r.code IS NOT NULL))
              ),ARRAY[]::text[]) AS role_codes
       FROM users u
       WHERE u.tenant_id=$1 AND u.role <> 'platform_admin'
         AND ($2::text IS NULL OR u.full_name ILIKE '%'||$2||'%'
              OR u.email ILIKE '%'||$2||'%' OR u.role ILIKE '%'||$2||'%')
         AND ($3::timestamptz IS NULL OR (u.created_at,u.id)<($3,$4::uuid))
       ORDER BY u.created_at DESC,u.id DESC
       LIMIT $5`,
      [tenantId, query.search || null, cursor?.[0] ?? null, cursor?.[1] ?? null, query.limit + 1,
        HRMS_ROLE_TEMPLATES.filter((role) => role.assignable).map((role) => role.code)],
    );
    const rows = result.rows.slice(0, query.limit);
    return {
      items: rows,
      next_cursor: result.rows.length > query.limit
        ? encodeCursor(rows.at(-1)!.created_at, rows.at(-1)!.id)
        : null,
    };
  }

  async dashboardSummary(actor: TenantUserActor) {
    const tenantId = this.requireOwner(actor);
    const result = await this.database.query<{
      role: string;
      total: number;
      pending: number;
    }>(
      `SELECT u.role,
              count(*)::int AS total,
              count(*) FILTER (WHERE u.status='pending')::int AS pending
       FROM users u
       WHERE u.tenant_id=$1 AND u.role <> 'platform_admin'
       GROUP BY u.role
       ORDER BY u.role`,
      [tenantId],
    );
    const byRole = result.rows.map((row) => ({
      role: row.role,
      total: Number(row.total),
      pending: Number(row.pending),
    }));
    return {
      total_accounts: byRole.reduce((total, row) => total + row.total, 0),
      pending_accounts: byRole.reduce((total, row) => total + row.pending, 0),
      by_role: byRole,
    };
  }

  async roleCatalog(actor: TenantUserActor) {
    const tenantId = this.requireOwner(actor);
    const result = await this.database.query<{
      code: string;
      name: string;
      description: string;
      base_role: string;
      is_system: boolean;
      record_scope: string | null;
      permission_code: string | null;
    }>(
      `SELECT r.code,r.name,r.description,r.base_role,r.is_system,
              to_jsonb(r)->>'record_scope' AS record_scope,rp.permission_code
       FROM tenant_roles r
       LEFT JOIN role_permissions rp ON rp.role_id=r.id
       WHERE r.tenant_id=$1
         AND ((r.is_system=true AND r.code=ANY($2::text[]))
           OR (r.is_system=false AND r.code IS NOT NULL))
         AND (rp.permission_code IS NULL OR rp.permission_code=ANY($3::text[]))
       ORDER BY r.name,rp.permission_code`,
      [tenantId, HRMS_ROLE_TEMPLATES.map((role) => role.code), HRMS_PERMISSIONS.map((permission) => permission.code)],
    );
    const saved = new Map<string, string[]>();
    for (const row of result.rows) {
      if (!row.code) continue;
      const current = saved.get(row.code) ?? [];
      if (row.permission_code) current.push(row.permission_code);
      saved.set(row.code, current);
    }
    const roles: Array<{
      code: string;
      name: string;
      description: string;
      assignable: boolean;
      is_custom: boolean;
      base_role: string;
      maximum_permission_codes: string[];
      permissions: string[];
      record_scope: RecordScope;
    }> = HRMS_ROLE_TEMPLATES.map((role) => ({
      code: role.code,
      name: role.name,
      description: role.description,
      assignable: role.assignable,
      is_custom: false,
      base_role: role.userRole,
      maximum_permission_codes: [...role.permissions],
      permissions: saved.get(role.code) ?? [],
      record_scope: recordScopeForRole(role.userRole, result.rows.find((row) => row.code === role.code)?.record_scope),
    }));
    for (const row of result.rows) {
      if (row.is_system || !row.code || roles.some((role) => role.code === row.code)) continue;
      const template = HRMS_ROLE_TEMPLATES.find((role) => role.userRole === row.base_role && role.assignable);
      if (!template) continue;
      roles.push({
        code: row.code,
        name: row.name,
        description: row.description,
        assignable: true,
        is_custom: true,
        base_role: row.base_role as typeof template.userRole,
        maximum_permission_codes: [...assignablePermissionCodes],
        permissions: saved.get(row.code) ?? [],
        record_scope: recordScopeForRole(row.base_role, row.record_scope),
      });
    }
    return {
      roles,
      permissions: HRMS_PERMISSIONS,
      assignable_user_permissions: HRMS_PERMISSIONS.filter((permission) =>
        !systemOnlyPermissions.has(permission.code),
      ),
    };
  }

  async myAccess(actor: TenantUserActor) {
    if (!actor.tenantId) throw new ForbiddenException("A workspace account is required.");
    return this.accessForUser(actor.tenantId, actor.id);
  }

  async userAccess(actor: TenantUserActor, userId: string) {
    const tenantId = this.requireOwner(actor);
    const target = await this.database.query<{ role: string }>(
      "SELECT role FROM users WHERE id=$1 AND tenant_id=$2",
      [userId, tenantId],
    );
    if (!target.rowCount) throw new NotFoundException("Workspace member not found.");
    if (["owner", "platform_admin"].includes(target.rows[0].role)) {
      throw new ConflictException("Super Admin access is fixed and cannot be edited here.");
    }
    return this.accessForUser(tenantId, userId);
  }

  async userAccessHistory(actor: TenantUserActor, userId: string) {
    const tenantId = this.requireOwner(actor);
    const target = await this.database.query<{ id: string }>(
      "SELECT id FROM users WHERE id=$1 AND tenant_id=$2",
      [userId, tenantId],
    );
    if (!target.rowCount) throw new NotFoundException("Workspace member not found.");

    const result = await this.database.query<{
      actor_name: string | null;
      action: string;
      changed_at: Date | string;
      before_permission_codes: unknown;
      after_permission_codes: unknown;
    }>(
      `SELECT COALESCE(actor.full_name,'Former Super Admin') AS actor_name,
              audit.action,audit.created_at AS changed_at,
              audit.before_value->'permission_codes' AS before_permission_codes,
              audit.after_value->'permission_codes' AS after_permission_codes
       FROM audit_log audit
       LEFT JOIN users actor ON actor.id=audit.actor_user_id
       WHERE audit.tenant_id=$1 AND audit.entity='user' AND audit.entity_id=$2
         AND audit.action=ANY($3::text[])
         AND audit.after_value ? 'permission_codes'
       ORDER BY audit.created_at DESC,audit.id DESC`,
      [tenantId, userId, accessHistoryActions],
    );

    return {
      items: result.rows.map((row, index) => {
        const after = this.historyPermissionCodes(row.after_permission_codes);
        const previousSnapshot = row.before_permission_codes;
        const priorEvent = result.rows[index + 1];
        const changesRecorded = previousSnapshot !== null && previousSnapshot !== undefined || Boolean(priorEvent);
        const before = previousSnapshot !== null && previousSnapshot !== undefined
          ? this.historyPermissionCodes(previousSnapshot)
          : priorEvent
            ? this.historyPermissionCodes(priorEvent.after_permission_codes)
            : [];
        const beforeSet = new Set(before);
        const afterSet = new Set(after);
        return {
          actor_name: row.actor_name ?? "Former Super Admin",
          action: row.action === "hrms.user.invited" ? "Initial module access assigned" : "Module access updated",
          changed_at: row.changed_at,
          changes_recorded: changesRecorded,
          added_permission_codes: after.filter((code) => !beforeSet.has(code)),
          removed_permission_codes: before.filter((code) => !afterSet.has(code)),
        };
      }),
    };
  }

  async auditEvents(actor: TenantUserActor, query: { page: number; page_size: number; search: string }) {
    const tenantId = this.requireOwner(actor);
    const values: unknown[] = [tenantId];
    const filters = [
      "audit.tenant_id=$1",
      "(audit.action LIKE 'hrms.user.%' OR audit.action LIKE 'hrms.role.%')",
    ];
    if (query.search) {
      values.push(`%${query.search.replace(/[\\%_]/g, "\\$&")}%`);
      filters.push(`(audit.action ILIKE $${values.length} OR audit.entity ILIKE $${values.length}
        OR COALESCE(actor.full_name,'') ILIKE $${values.length})`);
    }
    const where = filters.join(" AND ");
    const total = await this.database.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM audit_log audit
       LEFT JOIN users actor ON actor.id=audit.actor_user_id WHERE ${where}`,
      values,
    );
    values.push(query.page_size, (query.page - 1) * query.page_size);
    const rows = await this.database.query<{
      id: string;
      action: string;
      entity: string;
      entity_id: string | null;
      actor_name: string;
      created_at: Date | string;
      before_permission_codes: string[] | null;
      after_permission_codes: string[] | null;
    }>(
      `SELECT audit.id,audit.action,audit.entity,audit.entity_id,
              COALESCE(actor.full_name,'Former Super Admin') AS actor_name,audit.created_at,
              CASE WHEN jsonb_typeof(audit.before_value->'permission_codes')='array'
                THEN ARRAY(SELECT jsonb_array_elements_text(audit.before_value->'permission_codes')) ELSE NULL END
                AS before_permission_codes,
              CASE WHEN jsonb_typeof(audit.after_value->'permission_codes')='array'
                THEN ARRAY(SELECT jsonb_array_elements_text(audit.after_value->'permission_codes')) ELSE NULL END
                AS after_permission_codes
       FROM audit_log audit
       LEFT JOIN users actor ON actor.id=audit.actor_user_id
       WHERE ${where}
       ORDER BY audit.created_at DESC,audit.id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return {
      items: rows.rows,
      total: total.rows[0]?.total ?? 0,
      page: query.page,
      page_size: query.page_size,
    };
  }

  async updateUserAccess(
    actor: TenantUserActor,
    userId: string,
    input: TenantUserAccess,
    ip: string,
  ) {
    const tenantId = this.requireOwner(actor);
    if (userId === actor.id) {
      throw new ConflictException("Super Admin access is fixed to prevent accidental lockout.");
    }
    const permissionCodes = [...new Set(input.permission_codes)];
    if (permissionCodes.some((code) => !assignablePermissionCodes.has(code))) {
      throw new ForbiddenException("Only the Super Admin can grant system user or role administration.");
    }
    return this.database.transaction(async (client) => {
      const target = await client.query<{ role: string }>(
        "SELECT role FROM users WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
        [userId, tenantId],
      );
      if (!target.rowCount) throw new NotFoundException("Workspace member not found.");
      if (["owner", "platform_admin"].includes(target.rows[0].role)) {
        throw new ConflictException("Super Admin access is fixed and cannot be edited here.");
      }
      const previousPermissionCodes = await this.permissionCodesForUser(client, tenantId, userId);
      await this.saveUserPermissions(client, actor, tenantId, userId, permissionCodes);
      await this.audit(client, actor, tenantId, "hrms.user.access_updated", userId,
        { permission_codes: permissionCodes }, ip, { permission_codes: previousPermissionCodes });
      return { user_id: userId, explicitly_assigned: true, permission_codes: permissionCodes };
    });
  }

  private async accessForUser(tenantId: string, userId: string) {
    const result = await this.database.query<{
      role: string;
      explicitly_assigned: boolean;
      permission_codes: string[];
    }>(
      `WITH target AS (
         SELECT id,role FROM users WHERE id=$2 AND tenant_id=$1
       ), profile AS (
         SELECT EXISTS(
           SELECT 1 FROM user_access_profiles p
           WHERE p.tenant_id=$1 AND p.user_id=$2
         ) AS explicitly_assigned
       ), effective AS (
         SELECT p.permission_code
         FROM user_access_profile_permissions p
         CROSS JOIN profile access
         WHERE p.tenant_id=$1 AND p.user_id=$2 AND access.explicitly_assigned
         UNION
         SELECT rp.permission_code
         FROM target t
         JOIN tenant_user_roles tur ON tur.tenant_id=$1 AND tur.user_id=t.id
         JOIN role_permissions rp ON rp.role_id=tur.role_id
         CROSS JOIN profile access
         WHERE NOT access.explicitly_assigned
       )
       SELECT t.role,profile.explicitly_assigned,
              COALESCE(array_agg(DISTINCT effective.permission_code)
                FILTER (WHERE effective.permission_code IS NOT NULL),ARRAY[]::text[]) AS permission_codes
       FROM target t CROSS JOIN profile
       LEFT JOIN effective ON true
       GROUP BY t.role,profile.explicitly_assigned`,
      [tenantId, userId],
    );
    if (!result.rowCount) throw new NotFoundException("Workspace member not found.");
    return {
      user_id: userId,
      explicitly_assigned: result.rows[0].explicitly_assigned,
      permission_codes: result.rows[0].permission_codes,
    };
  }

  private async saveUserPermissions(
    client: PoolClient,
    actor: TenantUserActor,
    tenantId: string,
    userId: string,
    permissionCodes: string[],
  ) {
    await client.query(
      `INSERT INTO user_access_profiles(tenant_id,user_id,assigned_by)
       VALUES($1,$2,$3)
       ON CONFLICT(tenant_id,user_id) DO UPDATE SET assigned_by=EXCLUDED.assigned_by,updated_at=now()`,
      [tenantId, userId, actor.id],
    );
    await client.query(
      "DELETE FROM user_access_profile_permissions WHERE tenant_id=$1 AND user_id=$2",
      [tenantId, userId],
    );
    if (permissionCodes.length) {
      await client.query(
        `INSERT INTO user_access_profile_permissions(tenant_id,user_id,permission_code)
         SELECT $1,$2,permission_code FROM unnest($3::text[]) AS codes(permission_code)`,
        [tenantId, userId, permissionCodes],
      );
    }
  }

  private async permissionCodesForUser(client: PoolClient, tenantId: string, userId: string) {
    const result = await client.query<{ permission_code: string }>(
      `WITH target AS (
         SELECT id,role FROM users WHERE id=$2 AND tenant_id=$1
       ), profile AS (
         SELECT EXISTS(
           SELECT 1 FROM user_access_profiles p
           WHERE p.tenant_id=$1 AND p.user_id=$2
         ) AS explicitly_assigned
       ), effective AS (
         SELECT p.permission_code
         FROM user_access_profile_permissions p
         CROSS JOIN profile access
         WHERE p.tenant_id=$1 AND p.user_id=$2 AND access.explicitly_assigned
         UNION
         SELECT rp.permission_code
         FROM target t
         JOIN tenant_user_roles tur ON tur.tenant_id=$1 AND tur.user_id=t.id
         JOIN role_permissions rp ON rp.role_id=tur.role_id
         CROSS JOIN profile access
         WHERE NOT access.explicitly_assigned
       )
       SELECT DISTINCT permission_code FROM effective ORDER BY permission_code`,
      [tenantId, userId],
    );
    return result.rows
      .map((row) => row.permission_code)
      .filter((code) => assignablePermissionCodes.has(code));
  }

  private historyPermissionCodes(value: unknown) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter(
      (code): code is string => typeof code === "string" && assignablePermissionCodes.has(code),
    ))];
  }

  async updateRolePermissions(
    actor: TenantUserActor,
    code: string,
    input: TenantRolePermissions,
    ip: string,
  ) {
    const tenantId = this.requireOwner(actor);
    const template = HRMS_ROLE_TEMPLATES.find((role) => role.code === code);
    let baseRole = template?.userRole;
    if (!template) {
      const custom = await this.database.query<{ base_role: string }>(
        "SELECT base_role FROM tenant_roles WHERE tenant_id=$1 AND code=$2 AND is_system=false",
        [tenantId, code],
      );
      baseRole = custom.rows[0]?.base_role as typeof baseRole;
    }
    const permissionBoundary = template?.assignable
      ? template.permissions
      : HRMS_ROLE_TEMPLATES.find((role) => role.userRole === baseRole && role.assignable)?.permissions;
    if (!permissionBoundary || (template && !template.assignable)) {
      throw new ForbiddenException("The Super Admin role is fixed to protect organization ownership.");
    }
    this.assertRecordScope(baseRole, input.record_scope);
    const permissionCodes = [...new Set(input.permission_codes)];
    const allowed = new Set(permissionBoundary);
    if (permissionCodes.some((permissionCode) => !allowed.has(permissionCode))) {
      throw new ForbiddenException("A role cannot be granted permissions outside its approved access boundary.");
    }
    return this.database.transaction(async (client) => {
      const role = await client.query<{ id: string }>(
        `SELECT id FROM tenant_roles
         WHERE tenant_id=$1 AND code=$2
           AND ((is_system=true AND code=ANY($3::text[])) OR is_system=false)
         FOR UPDATE`,
        [tenantId, code, HRMS_ROLE_TEMPLATES.filter((item) => item.assignable).map((item) => item.code)],
      );
      if (!role.rowCount) {
        throw new NotFoundException("The role catalog is not ready. Apply the platform role migration first.");
      }
      await client.query(
        `DELETE FROM role_permissions
         WHERE role_id=$1 AND permission_code=ANY($2::text[])
           AND NOT (permission_code=ANY($3::text[]))`,
        [role.rows[0].id, HRMS_PERMISSIONS.map((permission) => permission.code), permissionCodes],
      );
      if (permissionCodes.length) {
        await client.query(
          `INSERT INTO role_permissions(role_id,permission_code)
           SELECT $1,permission_code FROM unnest($2::text[]) AS codes(permission_code)
           ON CONFLICT(role_id,permission_code) DO NOTHING`,
          [role.rows[0].id, permissionCodes],
        );
      }
      if (input.record_scope) await this.saveRecordScope(client, role.rows[0].id, input.record_scope);
      await this.audit(client, actor, tenantId, "hrms.role.permissions_updated", role.rows[0].id,
        { role: code, permission_codes: permissionCodes, ...(input.record_scope ? { record_scope: input.record_scope } : {}) },
        ip, undefined, "role");
      return { code, permission_codes: permissionCodes };
    });
  }

  async createCustomRole(actor: TenantUserActor, input: CustomRoleCreate, ip: string) {
    const tenantId = this.requireOwner(actor);
    this.assertRolePermissions(input.permission_codes, [...assignablePermissionCodes]);
    const baseRole = customRoleType(input.base_role, input.permission_codes);
    this.assertRecordScope(baseRole, input.record_scope);
    return this.database.transaction(async (client) => {
      await ensureTenantRoleCatalog(client, tenantId);
      this.assertScopeFitsPermissions(baseRole, input.record_scope, input.permission_codes);
      const code = `custom_${baseRole}_${randomUUID().replaceAll("-", "")}`;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO tenant_roles(tenant_id,name,is_system,code,description,base_role)
         VALUES($1,$2,false,$3,$4,$5)
         RETURNING id`,
        [tenantId, input.name, code, input.description, baseRole],
      ).catch((error: unknown) => {
        if ((error as { code?: string })?.code === "23505") {
          throw new ConflictException("A role with this name already exists.");
        }
        throw error;
      });
      const roleId = inserted.rows[0].id;
      if (input.record_scope) await this.saveRecordScope(client, roleId, input.record_scope);
      await this.insertRolePermissions(client, roleId, input.permission_codes);
      await this.audit(client, actor, tenantId, "hrms.role.created", roleId,
        { code, name: input.name, base_role: baseRole, permission_codes: input.permission_codes,
          ...(input.record_scope ? { record_scope: input.record_scope } : {}) }, ip, undefined, "role");
      return {
        code,
        name: input.name,
        description: input.description,
        base_role: baseRole,
        assignable: true,
        is_custom: true,
        maximum_permission_codes: [...assignablePermissionCodes],
        permissions: [...new Set(input.permission_codes)],
      };
    });
  }

  async updateCustomRole(actor: TenantUserActor, code: string, input: CustomRoleUpdate, ip: string) {
    const tenantId = this.requireOwner(actor);
    this.assertRolePermissions(input.permission_codes, [...assignablePermissionCodes]);
    const baseRole = customRoleType(input.base_role, input.permission_codes);
    this.assertRecordScope(baseRole, input.record_scope);
    return this.database.transaction(async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM tenant_roles
         WHERE tenant_id=$1 AND code=$2 AND is_system=false
         FOR UPDATE`,
        [tenantId, code],
      );
      if (!existing.rowCount) throw new NotFoundException("Custom role not found.");
      const roleId = existing.rows[0].id;
      // A saved scope belongs to manager-type roles only, so clear it before the type changes.
      const previous = await client.query<{ record_scope: string | null }>(
        "SELECT to_jsonb(tenant_roles)->>'record_scope' AS record_scope FROM tenant_roles WHERE id=$1", [roleId]);
      this.assertScopeFitsPermissions(baseRole, input.record_scope ?? previous.rows[0]?.record_scope, input.permission_codes);
      if (previous.rows[0]?.record_scope && baseRole !== "manager") {
        await this.saveRecordScope(client, roleId, null);
      }
      try {
        await client.query(
          `UPDATE tenant_roles SET name=$3,description=$4,base_role=$5
           WHERE tenant_id=$1 AND id=$2`,
          [tenantId, roleId, input.name, input.description, baseRole],
        );
      } catch (error) {
        if ((error as { code?: string })?.code === "23505") {
          throw new ConflictException("A role with this name already exists.");
        }
        throw error;
      }
      if (input.record_scope) await this.saveRecordScope(client, roleId, input.record_scope);
      await client.query(
        "DELETE FROM role_permissions WHERE role_id=$1 AND permission_code=ANY($2::text[])",
        [roleId, HRMS_PERMISSIONS.map((permission) => permission.code)],
      );
      await this.insertRolePermissions(client, roleId, input.permission_codes);
      await this.audit(client, actor, tenantId, "hrms.role.updated", roleId,
        { code, name: input.name, base_role: baseRole, permission_codes: input.permission_codes,
          ...(input.record_scope ? { record_scope: input.record_scope } : {}) }, ip, undefined, "role");
      return {
        code,
        name: input.name,
        description: input.description,
        base_role: baseRole,
        assignable: true,
        is_custom: true,
        maximum_permission_codes: [...assignablePermissionCodes],
        permissions: [...new Set(input.permission_codes)],
      };
    });
  }

  async deleteCustomRole(actor: TenantUserActor, code: string, ip: string) {
    const tenantId = this.requireOwner(actor);
    return this.database.transaction(async (client) => {
      const existing = await client.query<{ id: string; name: string }>(
        `SELECT id,name FROM tenant_roles
         WHERE tenant_id=$1 AND code=$2 AND is_system=false
         FOR UPDATE`,
        [tenantId, code],
      );
      if (!existing.rowCount) throw new NotFoundException("Custom role not found.");
      const role = existing.rows[0];
      const assignment = await client.query<{ assigned: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM tenant_user_roles WHERE tenant_id=$1 AND role_id=$2) AS assigned",
        [tenantId, role.id],
      );
      if (assignment.rows[0]?.assigned) {
        throw new ConflictException("Reassign all members before deleting this role.");
      }
      await this.audit(client, actor, tenantId, "hrms.role.deleted", role.id,
        { code, name: role.name }, ip, undefined, "role");
      await client.query("DELETE FROM role_permissions WHERE role_id=$1", [role.id]);
      await client.query("DELETE FROM tenant_roles WHERE tenant_id=$1 AND id=$2", [tenantId, role.id]);
      return { code, deleted: true };
    });
  }

  async invite(actor: TenantUserActor, input: TenantUserInvite, ip: string) {
    const tenantId = this.requireOwner(actor);
    const email = input.email.trim();
    const emailNormalized = email.toLowerCase();
    const roleCodes = input.role_codes ?? [roleCodeForUserRole(input.role!) ?? input.role!];
    const invitation = await this.database.transaction(async (client) => {
      const tenantResult = await client.query<{ account_id: string; name: string }>(
        "SELECT account_id,name FROM tenants WHERE id=$1 FOR SHARE",
        [tenantId],
      );
      const tenant = tenantResult.rows[0];
      if (!tenant) throw new NotFoundException("Workspace not found.");
      const selectedRoles = await resolveAssignableTenantRoles(client, tenantId, roleCodes);
      const primaryRole = selectedRoles[0].base_role;
      if (input.location_ids) await this.assertRolesAllowLocationLimit(client, selectedRoles);

      const existingResult = await client.query<{
        id: string;
        tenant_id: string | null;
        status: string;
        password_hash: string | null;
        role: string;
        full_name: string;
        access_location_ids: string[] | null;
      }>(
        `SELECT id,tenant_id,status,password_hash,role,full_name,
                to_jsonb(users)->'access_location_ids' AS access_location_ids
         FROM users WHERE email_normalized=$1 FOR UPDATE`,
        [emailNormalized],
      );
      const existing = existingResult.rows[0];
      if (existing) {
        if (existing.tenant_id !== tenantId || existing.status !== "pending" || existing.password_hash) {
          throw new ConflictException("This email already has an account. Manage the existing workspace member instead.");
        }
        const previousPermissionCodes = input.permission_codes !== undefined
          ? await this.permissionCodesForUser(client, tenantId, existing.id)
          : undefined;
        const updated = await client.query<TenantUserRecord>(
          `UPDATE users SET full_name=$3,role=$4,updated_at=now()
           WHERE id=$1 AND tenant_id=$2
           RETURNING id,full_name,email,role,status,created_at,(password_hash IS NOT NULL) AS has_password`,
         [existing.id, tenantId, input.full_name, primaryRole],
        );
        await replaceTenantUserRoles(client, tenantId, existing.id, roleCodes);
        const nextLocationIds = input.location_ids ?? null;
        const locationsChanged = [...(existing.access_location_ids ?? [])].sort().join() !==
          [...(nextLocationIds ?? [])].sort().join();
        if (locationsChanged) await this.saveUserLocations(client, tenantId, existing.id, nextLocationIds);
        if (input.permission_codes !== undefined) {
          await this.saveUserPermissions(client, actor, tenantId, existing.id, input.permission_codes);
          await this.audit(client, actor, tenantId, "hrms.user.access_updated", existing.id,
            { permission_codes: input.permission_codes }, ip,
            { permission_codes: previousPermissionCodes ?? [] });
        }
        if (existing.role !== primaryRole || existing.full_name !== input.full_name || locationsChanged) {
          await this.audit(client, actor, tenantId, "hrms.user.invitation_updated", existing.id,
            { role: primaryRole, role_codes: roleCodes, status: "pending", location_ids: nextLocationIds }, ip);
        }
        return { user: updated.rows[0], workspaceName: tenant.name };
      }

      await this.seats.assertCanAdd(client, tenantId);
      const created = await client.query<TenantUserRecord>(
        `INSERT INTO users(account_id,tenant_id,full_name,email,email_normalized,role,status)
         VALUES($1,$2,$3,$4,$5,$6,'pending')
         RETURNING id,full_name,email,role,status,created_at,(password_hash IS NOT NULL) AS has_password`,
        [tenant.account_id, tenantId, input.full_name, email, emailNormalized, primaryRole],
      );
      const user = created.rows[0];
      await replaceTenantUserRoles(client, tenantId, user.id, roleCodes);
      if (input.location_ids) await this.saveUserLocations(client, tenantId, user.id, input.location_ids);
      if (input.permission_codes !== undefined) {
        await this.saveUserPermissions(client, actor, tenantId, user.id, input.permission_codes);
      }
      const permissionCodes = await this.permissionCodesForUser(client, tenantId, user.id);
      await this.audit(client, actor, tenantId, "hrms.user.invited", user.id,
        {
          role: primaryRole,
          role_codes: roleCodes,
          status: "pending",
          module_permission_count: input.permission_codes?.length ?? null,
          permission_codes: permissionCodes,
          location_ids: input.location_ids ?? null,
        }, ip, { permission_codes: [] });
      return { user, workspaceName: tenant.name };
    });

    const emailSent = await this.auth.sendPasswordSetupInvitation({
      id: invitation.user.id,
      email: invitation.user.email,
      fullName: invitation.user.full_name,
      workspaceName: invitation.workspaceName,
      roleLabel: roleLabels[invitation.user.role] ?? "workspace member",
    });
    return { ...invitation.user, invitation_email_sent: emailSent };
  }

  async resendInvitation(actor: TenantUserActor, id: string, ip: string) {
    const tenantId = this.requireOwner(actor);
    const invitation = await this.database.transaction(async (client) => {
      const result = await client.query<{
        id: string;
        full_name: string;
        email: string;
        role: string;
        status: string;
        password_hash: string | null;
        workspace_name: string;
      }>(
        `SELECT u.id,u.full_name,u.email,u.role,u.status,u.password_hash,t.name AS workspace_name
         FROM users u JOIN tenants t ON t.id=u.tenant_id
         WHERE u.id=$1 AND u.tenant_id=$2
         FOR UPDATE OF u`,
        [id, tenantId],
      );
      const user = result.rows[0];
      if (!user) throw new NotFoundException("Workspace member not found.");
      if (user.role === "owner" || user.role === "platform_admin" || user.password_hash) {
        throw new ConflictException("Password setup is only available for an invited member.");
      }
      if (!["pending", "disabled"].includes(user.status)) {
        throw new ConflictException("This member does not have a pending invitation.");
      }
      if (user.status === "disabled") {
        await this.seats.assertCanAdd(client, tenantId);
        await client.query(
          "UPDATE users SET status='pending',updated_at=now() WHERE id=$1 AND tenant_id=$2",
          [id, tenantId],
        );
        await this.audit(client, actor, tenantId, "hrms.user.invitation_resent", id,
          { status: "pending" }, ip);
      }
      return user;
    });
    const emailSent = await this.auth.sendPasswordSetupInvitation({
      id: invitation.id,
      email: invitation.email,
      fullName: invitation.full_name,
      workspaceName: invitation.workspace_name,
      roleLabel: roleLabels[invitation.role] ?? "workspace member",
    });
    return { accepted: true, invitation_email_sent: emailSent };
  }

  async update(actor: TenantUserActor, id: string, input: TenantUserUpdate, ip: string) {
    const tenantId = this.requireOwner(actor);
    if (id === actor.id) {
      throw new ConflictException("Manage another workspace member to avoid locking yourself out.");
    }
    return this.database.transaction(async (client) => {
      const result = await client.query<{
        id: string;
        role: string;
        status: string;
        password_hash: string | null;
        full_name: string;
        email: string;
        created_at: Date | string;
        access_location_ids: string[] | null;
      }>(
        `SELECT id,role,status,password_hash,full_name,email,created_at,
                to_jsonb(users)->'access_location_ids' AS access_location_ids
         FROM users WHERE id=$1 AND tenant_id=$2 FOR UPDATE`,
        [id, tenantId],
      );
      const current = result.rows[0];
      if (!current) throw new NotFoundException("Workspace member not found.");
      if (["owner", "platform_admin"].includes(current.role)) {
        throw new ConflictException("Owner and platform accounts cannot be changed here.");
      }

      const existingRoleResult = await client.query<{ code: string }>(
        `SELECT r.code
         FROM tenant_user_roles tur
         JOIN tenant_roles r ON r.tenant_id=tur.tenant_id AND r.id=tur.role_id
         WHERE tur.tenant_id=$1 AND tur.user_id=$2
           AND ((r.is_system=true AND r.code=ANY($3::text[]))
             OR (r.is_system=false AND r.code IS NOT NULL))
         ORDER BY r.name`,
        [tenantId, id, HRMS_ROLE_TEMPLATES.filter((role) => role.assignable).map((role) => role.code)],
      );
      const existingRoleCodes = existingRoleResult.rows.map((row) => row.code);
      const legacyRoleCode = input.role ? roleCodeForUserRole(input.role) : null;
      const nextRoleCodes: string[] = input.role_codes ??
        (legacyRoleCode ? [legacyRoleCode] : existingRoleCodes);
      const selectedRoles = input.role_codes
        ? await resolveAssignableTenantRoles(client, tenantId, input.role_codes)
        : null;
      if (current.access_location_ids) {
        await this.assertRolesAllowLocationLimit(client, selectedRoles ?? (input.role ? [{ base_role: input.role }] : []));
      }
      const nextRole = selectedRoles
        ? selectedRoles[0].base_role
        : input.role ?? current.role;
      const nextStatus = input.status ?? current.status;
      if (input.role === "admin" && current.role !== "admin") {
        throw new ForbiddenException("The legacy administrator role cannot be newly assigned. Use HR administrator.");
      }
      const roleCodesChanged = nextRoleCodes.length !== existingRoleCodes.length ||
        nextRoleCodes.some((code) => !existingRoleCodes.includes(code));
      const roleChanged = input.role_codes ? roleCodesChanged : nextRole !== current.role;
      if (!roleChanged && nextStatus === current.status) {
        throw new ConflictException("No changes were made.");
      }
      if (nextStatus === "active" && !current.password_hash) {
        throw new ConflictException("The member must finish password setup before activation.");
      }
      if (nextStatus === "active" && current.status !== "active") {
        await this.seats.assertCanAdd(client, tenantId);
      }

      await client.query(
        `UPDATE users SET role=$3,status=$4,password_changed_at=now(),updated_at=now()
         WHERE id=$1 AND tenant_id=$2`,
        [id, tenantId, nextRole, nextStatus],
      );
      if (input.role_codes) {
        await replaceTenantUserRoles(client, tenantId, id, input.role_codes);
      } else if (nextRole !== current.role) {
        await assignTenantUserRole(client, tenantId, id, nextRole);
      }
      await client.query(
        `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE user_id=$1`,
        [id],
      );
      if (nextStatus === "disabled") {
        await client.query(
          `UPDATE otp_codes SET consumed_at=now()
           WHERE user_id=$1 AND purpose='password_setup' AND consumed_at IS NULL`,
          [id],
        );
      }
      await this.audit(client, actor, tenantId, "hrms.user.updated", id,
        { role: nextRole, role_codes: input.role_codes ?? nextRoleCodes, status: nextStatus }, ip);
      return {
        id,
        full_name: current.full_name,
        email: current.email,
        role: nextRole,
        role_codes: input.role_codes ?? nextRoleCodes,
        status: nextStatus,
        created_at: current.created_at,
        has_password: Boolean(current.password_hash),
      };
    });
  }

  private requireOwner(actor: TenantUserActor) {
    if (!actor.tenantId || actor.role !== "owner") {
      throw new ForbiddenException("Only the workspace owner can manage workspace users.");
    }
    return actor.tenantId;
  }

  private assertRecordScope(baseRole: string | undefined, scope?: RecordScope) {
    if (scope && baseRole !== "manager") {
      throw new ForbiddenException("Only manager roles can change whose attendance and leave they see.");
    }
  }

  private assertScopeFitsPermissions(baseRole: string, scope: string | null | undefined, permissionCodes: string[]) {
    if (baseRole === "manager" && scope !== "all" &&
        permissionCodes.some((code) => EVERYONE_RECORD_PERMISSIONS.includes(code))) {
      throw new ConflictException(
        "Recording or managing attendance and leave covers everyone. Set whose records they see to everyone at their allowed locations.");
    }
  }

  private async saveRecordScope(client: PoolClient, roleId: string, scope: RecordScope | null) {
    await client.query("UPDATE tenant_roles SET record_scope=$2 WHERE id=$1", [roleId, scope]);
  }

  /** Payroll runs cover the whole company, so a partial view would leave people unpaid. */
  private async assertRolesAllowLocationLimit(client: PoolClient, roles: ReadonlyArray<{ id?: string; base_role: string }>) {
    const saved = await client.query<{ permission_code: string }>(
      "SELECT permission_code FROM role_permissions WHERE role_id::text=ANY($1::text[])",
      [roles.flatMap((role) => role.id ?? [])],
    );
    if (roles.some((role) => role.base_role === "payroll_admin") ||
        saved.rows.some((row) => isCompanyPayrollPermission(row.permission_code ?? ""))) {
      throw new ConflictException("Payroll roles need access to all locations because payroll covers the whole company.");
    }
  }

  private async saveUserLocations(client: PoolClient, tenantId: string, userId: string, locationIds: string[] | null) {
    await client.query(
      "UPDATE users SET access_location_ids=$3::uuid[],updated_at=now() WHERE id=$1 AND tenant_id=$2",
      [userId, tenantId, locationIds],
    );
  }

  private assertRolePermissions(permissionCodes: string[], boundary: readonly string[]) {
    const allowed = new Set(boundary);
    if (permissionCodes.some((code) => !assignablePermissionCodes.has(code) || !allowed.has(code))) {
      throw new ForbiddenException("A role cannot be granted permissions outside its approved access boundary.");
    }
  }

  private async insertRolePermissions(client: PoolClient, roleId: string, permissionCodes: string[]) {
    const uniqueCodes = [...new Set(permissionCodes)];
    if (!uniqueCodes.length) return;
    await client.query(
      `INSERT INTO role_permissions(role_id,permission_code)
       SELECT $1,permission_code FROM unnest($2::text[]) AS codes(permission_code)
       ON CONFLICT(role_id,permission_code) DO NOTHING`,
      [roleId, uniqueCodes],
    );
  }

  private async audit(
    client: PoolClient,
    actor: TenantUserActor,
    tenantId: string,
    action: string,
    userId: string,
    afterValue: Record<string, unknown>,
    ip: string,
    beforeValue?: Record<string, unknown>,
    entity = "user",
  ) {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,NULLIF($8,'')::inet)`,
      [
        actor.id,
        tenantId,
        action,
        entity,
        userId,
        beforeValue ? JSON.stringify(beforeValue) : null,
        JSON.stringify(afterValue),
        ip,
      ],
    );
  }
}
