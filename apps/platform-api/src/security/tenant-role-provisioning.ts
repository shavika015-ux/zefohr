import type { PoolClient } from "pg";
import { ForbiddenException } from "@nestjs/common";
import { HRMS_PERMISSIONS, HRMS_ROLE_TEMPLATES, roleCodeForUserRole } from "./hrms-role-catalog.js";

export async function ensureTenantRoleCatalog(client: PoolClient, tenantId: string) {
  for (const permission of HRMS_PERMISSIONS) {
    await client.query(
      `INSERT INTO permissions(code,module_code,description)
       VALUES($1,$2,$3) ON CONFLICT(code) DO NOTHING`,
      [permission.code, permission.moduleCode, permission.label],
    );
  }

  for (const role of HRMS_ROLE_TEMPLATES) {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO tenant_roles(tenant_id,name,is_system,code,description,base_role)
       VALUES($1,$2,true,$3,$4,$5)
       ON CONFLICT(tenant_id,code) WHERE code IS NOT NULL DO NOTHING
       RETURNING id`,
      [tenantId, role.name, role.code, role.description, role.userRole],
    );
    if (!inserted.rowCount) continue;
    for (const permissionCode of role.permissions) {
      await client.query(
        `INSERT INTO role_permissions(role_id,permission_code)
         VALUES($1,$2) ON CONFLICT(role_id,permission_code) DO NOTHING`,
        [inserted.rows[0].id, permissionCode],
      );
    }
  }
}

export async function assignTenantUserRole(
  client: PoolClient,
  tenantId: string,
  userId: string,
  userRole: string,
) {
  const roleCode = roleCodeForUserRole(userRole);
  if (!roleCode) return;
  let role = await client.query<{ id: string }>(
    "SELECT id FROM tenant_roles WHERE tenant_id=$1 AND code=$2 AND is_system=true",
    [tenantId, roleCode],
  );
  if (!role.rowCount) {
    await ensureTenantRoleCatalog(client, tenantId);
    role = await client.query<{ id: string }>(
      "SELECT id FROM tenant_roles WHERE tenant_id=$1 AND code=$2 AND is_system=true",
      [tenantId, roleCode],
    );
  }
  if (!role.rowCount) {
    throw new Error("The tenant role catalog is not available. Apply the platform role migration first.");
  }
  await client.query(
    `DELETE FROM tenant_user_roles tur
     USING tenant_roles assigned_role
     WHERE tur.tenant_id=$1 AND tur.user_id=$2
       AND assigned_role.tenant_id=tur.tenant_id AND assigned_role.id=tur.role_id
       AND assigned_role.is_system=true AND assigned_role.code IS NOT NULL
       AND assigned_role.code<>$3`,
    [tenantId, userId, roleCode],
  );
  await client.query(
    `INSERT INTO tenant_user_roles(tenant_id,user_id,role_id)
     VALUES($1,$2,$3) ON CONFLICT(tenant_id,user_id,role_id) DO NOTHING`,
    [tenantId, userId, role.rows[0].id],
  );
}

export async function replaceTenantUserRoles(
  client: PoolClient,
  tenantId: string,
  userId: string,
  roleCodes: string[],
) {
  const roles = await resolveAssignableTenantRoles(client, tenantId, roleCodes);
  const uniqueCodes = roles.map((role) => role.code);
  const assignable = HRMS_ROLE_TEMPLATES.filter((role) => role.assignable).map((role) => role.code);
  await client.query(
    `DELETE FROM tenant_user_roles tur
     USING tenant_roles assigned_role
     WHERE tur.tenant_id=$1 AND tur.user_id=$2
       AND assigned_role.tenant_id=tur.tenant_id AND assigned_role.id=tur.role_id
       AND ((assigned_role.is_system=true AND assigned_role.code=ANY($3::text[]))
         OR (assigned_role.is_system=false AND assigned_role.base_role<>'owner'))`,
    [tenantId, userId, assignable],
  );
  for (const role of roles) {
    await client.query(
      `INSERT INTO tenant_user_roles(tenant_id,user_id,role_id)
       VALUES($1,$2,$3) ON CONFLICT(tenant_id,user_id,role_id) DO NOTHING`,
      [tenantId, userId, role.id],
    );
  }
}

export async function resolveAssignableTenantRoles(
  client: PoolClient,
  tenantId: string,
  roleCodes: string[],
) {
  const uniqueCodes = [...new Set(roleCodes)];
  const assignable = HRMS_ROLE_TEMPLATES.filter((role) => role.assignable).map((role) => role.code);
  if (!uniqueCodes.length || uniqueCodes.length > 20) {
    throw new ForbiddenException("Choose at least one assignable HRMS role.");
  }
  await ensureTenantRoleCatalog(client, tenantId);
  const roles = await client.query<{ id: string; code: string; base_role: string }>(
    `SELECT id,code,base_role FROM tenant_roles
     WHERE tenant_id=$1 AND code=ANY($2::text[])
       AND ((is_system=true AND code=ANY($3::text[]))
         OR (is_system=false AND base_role IN ('hr_admin','payroll_admin','manager','employee')))`,
    [tenantId, uniqueCodes, assignable],
  );
  if (roles.rowCount !== uniqueCodes.length) {
    throw new ForbiddenException("One or more selected HRMS roles are unavailable.");
  }
  return roles.rows;
}
