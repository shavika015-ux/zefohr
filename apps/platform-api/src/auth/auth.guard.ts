import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantPoolManager } from "../database/tenant-pool-manager.js";
import { isCompanyPayrollPermission } from "../security/hrms-role-catalog.js";
import { allowedWhenClosed, applyPortalRules, followsPortalSwitches, portalRulesFor, PORTAL_CLOSED_MESSAGE, type PortalAccess } from "../security/portal-access.js";
import { recordScopeForRole, type RecordScope } from "../security/user-permissions.js";
import { matchesCredentialVersion, verifyAccessToken } from "./session-token.js";

type AuthenticatedRequest = FastifyRequest & {
  user?: {
    id: string;
    tenantId: string | null;
    workspaceName?: string | null;
    role: string;
    email: string;
    fullName: string;
    permissionCodes?: string[];
    accessProfileAssigned?: boolean;
    activeRoleCode?: string | null;
    availableRoles?: Array<{ code: string; name: string }>;
    enabledModules?: string[];
    /** Null means every location. */
    accessLocationIds?: string[] | null;
    recordScope?: RecordScope;
    /** Company setup step 11, for employee and manager logins only. */
    portal?: PortalAccess;
  };
};

const cookieValue = (header: string | undefined, name: string) => {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Optional() @Inject(TenantPoolManager) private readonly pools?: TenantPoolManager,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const bearer = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
    const token = bearer ?? cookieValue(request.headers.cookie, "ph_access");
    const claims = token ? verifyAccessToken(token) : null;
    if (!claims) throw new UnauthorizedException("Authentication required.");
    const activeRoleHeader = request.headers["x-active-role"];
    const requestedRoleCode = typeof activeRoleHeader === "string" &&
      /^[a-z][a-z0-9_-]{1,119}$/.test(activeRoleHeader)
      ? activeRoleHeader
      : undefined;
    const result = await this.database.query<{
      id: string;
      tenant_id: string | null;
    workspace_name: string | null;
      role: string;
      email: string;
      full_name: string;
      user_status: string;
      tenant_status: string | null;
      credential_version: string;
      active_role_code: string | null;
      active_role: string | null;
      available_roles: Array<{ code: string; name: string }>;
      permission_codes: string[];
      access_profile_assigned: boolean;
      enabled_modules: string[];
      access_location_ids: string[] | null;
      record_scope: string | null;
    }>(
      `WITH assigned_roles AS (
         SELECT r.code,r.name,r.id,to_jsonb(r)->>'record_scope' AS record_scope,
                CASE
                  WHEN r.code='super_admin' AND u.role='owner' THEN 'owner'
                  WHEN r.code='super_admin' THEN 'admin'
                   WHEN r.is_system THEN r.code
                   ELSE r.base_role
                END AS app_role
         FROM tenant_user_roles tur
         JOIN tenant_roles r ON r.tenant_id=tur.tenant_id AND r.id=tur.role_id
         JOIN users u ON u.id=tur.user_id AND u.tenant_id=tur.tenant_id
          WHERE tur.user_id=$1 AND r.code IS NOT NULL
            AND ((r.is_system=true AND
                  (r.code='super_admin' OR r.code IN ('hr_admin','payroll_admin','manager','employee')))
              OR (r.is_system=false AND r.base_role IN ('hr_admin','payroll_admin','manager','employee')))
       )
        SELECT u.id,u.tenant_id,t.name AS workspace_name,u.role,u.email,u.full_name,u.status AS user_status,
              t.status AS tenant_status,
              COALESCE(((extract(epoch FROM u.password_changed_at)*1000000)::bigint)::text,'0')
                AS credential_version,
              selected.code AS active_role_code,
              active.app_role AS active_role,
              active.record_scope,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object('code',available.code,'name',available.name)
                                 ORDER BY available.name)
                FROM assigned_roles available
                WHERE (u.role NOT IN ('owner','admin') OR available.code='super_admin')
              ),'[]'::jsonb) AS available_roles,
              COALESCE((
                SELECT array_agg(DISTINCT rp.permission_code ORDER BY rp.permission_code)
                FROM assigned_roles active_assignment
                JOIN role_permissions rp ON rp.role_id=active_assignment.id
                WHERE active_assignment.code=selected.code
                  AND (
                    NOT EXISTS (
                      SELECT 1 FROM user_access_profiles profile
                      WHERE profile.tenant_id=u.tenant_id AND profile.user_id=u.id
                    )
                    OR EXISTS (
                      SELECT 1 FROM user_access_profiles profile
                      JOIN user_access_profile_permissions access
                        ON access.tenant_id=profile.tenant_id AND access.user_id=profile.user_id
                      WHERE profile.tenant_id=u.tenant_id AND profile.user_id=u.id
                        AND access.permission_code=rp.permission_code
                    )
                  )
              ),ARRAY[]::text[]) AS permission_codes,
              EXISTS (
                SELECT 1 FROM user_access_profiles profile
                WHERE profile.tenant_id=u.tenant_id AND profile.user_id=u.id
              ) AS access_profile_assigned,
              COALESCE((
                SELECT array_agg(tm.module_code ORDER BY tm.module_code)
                FROM tenant_modules tm
                JOIN subscriptions sub ON sub.tenant_id=tm.tenant_id
                WHERE tm.tenant_id=u.tenant_id AND tm.enabled=true
                  AND sub.status IN ('trial','active','past_due','grace')
              ),ARRAY[]::text[]) AS enabled_modules,
              to_jsonb(u)->'access_location_ids' AS access_location_ids
       FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
       LEFT JOIN LATERAL (
         SELECT COALESCE(
           (SELECT code FROM assigned_roles WHERE code=$2),
           (SELECT code FROM assigned_roles
            WHERE code=CASE WHEN u.role IN ('owner','admin') THEN 'super_admin' ELSE u.role END)
         ) AS code
       ) selected ON true
       LEFT JOIN assigned_roles active ON active.code=selected.code
       WHERE u.id=$1`,
       [claims.sub, requestedRoleCode ?? null],
    );
    const user = result.rows[0];
    if (
      !user ||
      user.user_status !== "active" ||
      user.tenant_id !== claims.tenant_id ||
      user.role !== claims.role ||
      !matchesCredentialVersion(claims, user.credential_version) ||
      (user.tenant_id && !["active", "read_only"].includes(user.tenant_status ?? ""))
    ) {
      throw new UnauthorizedException("Authentication required.");
    }
    if (user.tenant_id && !user.active_role_code) {
      throw new ForbiddenException("No assigned workspace role is available for this account.");
    }
    if (claims.sid) {
      const activeSession = await this.database.query<{ active: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM refresh_tokens
           WHERE user_id=$1 AND family_id=$2 AND used_at IS NULL
             AND revoked_at IS NULL AND expires_at>now()
         ) AS active`,
        [user.id,claims.sid],
      );
      if (!activeSession.rows[0]?.active) throw new UnauthorizedException("Session expired. Sign in again.");
      await this.database.query(
        `UPDATE refresh_tokens SET last_seen_at=now()
         WHERE user_id=$1 AND family_id=$2 AND used_at IS NULL AND revoked_at IS NULL`,
        [user.id,claims.sid],
      );
    }
    const assignedRole = user.active_role ?? user.role;
    const recordScope = recordScopeForRole(assignedRole, user.record_scope);
    // A manager role limited to its own records works exactly like self-service.
    const ownOnlyManager = assignedRole === "manager" && recordScope === "own";
    request.user = {
      id: user.id,
      tenantId: user.tenant_id,
      workspaceName: user.workspace_name,
      role: ownOnlyManager ? "employee" : assignedRole,
      email: user.email,
      fullName: user.full_name,
      permissionCodes: (user.permission_codes ?? []).filter((code) =>
        (!ownOnlyManager || !["hrms.attendance.approve", "hrms.leave.approve"].includes(code)) &&
        // Payroll covers the whole company, so it never works from a location-limited view.
        (!user.access_location_ids || !isCompanyPayrollPermission(code))),
      recordScope,
      // The owner chose every permission of a custom role, so those count as explicit.
      accessProfileAssigned: user.access_profile_assigned || Boolean(user.active_role_code?.startsWith("custom_")),
      activeRoleCode: user.active_role_code,
      availableRoles: user.available_roles ?? [],
      enabledModules: user.enabled_modules ?? [],
      accessLocationIds: user.access_location_ids ?? null,
    };
    if (this.pools && user.tenant_id && followsPortalSwitches(request.user.role)) {
      const applied = applyPortalRules(await portalRulesFor(this.pools, user.tenant_id), {
        role: request.user.role, activeRoleCode: user.active_role_code, permissionCodes: request.user.permissionCodes ?? [],
      });
      request.user.permissionCodes = applied.permissionCodes;
      request.user.portal = applied.portal;
      if (applied.portal.closed && !allowedWhenClosed(request.url)) {
        throw new ForbiddenException({ code: "PORTAL_CLOSED", message: PORTAL_CLOSED_MESSAGE });
      }
    }
    return true;
  }
}

export { cookieValue };
