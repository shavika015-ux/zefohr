import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyRequest } from "fastify";
import { PlatformDatabase } from "../database/platform-database.js";

const REQUIRED_MODULE = "platform:required-module";
const REQUIRED_PERMISSION = "platform:required-permission";
const ALLOW_READ_ONLY = "platform:allow-read-only";

export const RequireModule = (moduleCode: string) =>
  SetMetadata(REQUIRED_MODULE, moduleCode);
export const RequirePermission = (permissionCode: string) =>
  SetMetadata(REQUIRED_PERMISSION, permissionCode);
export const AllowDuringReadOnly = () => SetMetadata(ALLOW_READ_ONLY, true);
export const requiredModulesFor = (moduleCode: string) => {
  switch (moduleCode) {
    case "attendance":
      return ["attendance", "hrms_core"];
    case "leave":
    case "recruitment":
      return [moduleCode, "hrms_core"];
    case "payroll":
      return ["payroll", "hrms_core", "attendance"];
    default:
      return [moduleCode];
  }
};

type AuthenticatedRequest = FastifyRequest & {
  user?: { id?: string; tenantId?: string; activeRoleCode?: string | null; permissionCodes?: string[] };
};

@Injectable()
export class RequireModuleGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
  ) {}

  async canActivate(context: ExecutionContext) {
    const moduleCode = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRED_MODULE,
      [context.getHandler(), context.getClass()],
    );
    if (!moduleCode) return true;
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user?.tenantId) throw new UnauthorizedException();
    const requiredModules = requiredModulesFor(moduleCode);
    const result = await this.database.query<{ enabled_count: number }>(
      `SELECT count(DISTINCT tm.module_code)::integer AS enabled_count
       FROM tenant_modules tm
       JOIN subscriptions s ON s.tenant_id=tm.tenant_id
       WHERE tm.tenant_id=$1 AND tm.module_code=ANY($2::text[]) AND tm.enabled=true
         AND s.status IN ('trial','active','past_due','grace')
       `,
      [user.tenantId, requiredModules],
    );
    if ((result.rows[0]?.enabled_count ?? 0) !== requiredModules.length) {
      throw new ForbiddenException({
        code: "MODULE_NOT_ENABLED",
        message: "This module is not enabled for the current subscription.",
      });
    }
    return true;
  }
}

@Injectable()
export class RequirePermissionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
  ) {}

  async canActivate(context: ExecutionContext) {
    const permissionCode = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRED_PERMISSION,
      [context.getHandler(), context.getClass()],
    );
    if (!permissionCode) return true;
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user?.id || !user.tenantId) throw new UnauthorizedException();
    let allowed = user.permissionCodes?.includes(permissionCode) ?? false;
    if (!user.permissionCodes && user.activeRoleCode) {
      const result = await this.database.query(
        `SELECT 1
         FROM tenant_user_roles tur
         JOIN tenant_roles role ON role.tenant_id=tur.tenant_id AND role.id=tur.role_id
         JOIN role_permissions rp ON rp.role_id=tur.role_id
         WHERE tur.tenant_id=$1 AND tur.user_id=$2 AND role.code=$3 AND rp.permission_code=$4
           AND (
             NOT EXISTS (
               SELECT 1 FROM user_access_profiles profile
               WHERE profile.tenant_id=tur.tenant_id AND profile.user_id=tur.user_id
             )
             OR EXISTS (
               SELECT 1 FROM user_access_profiles profile
               JOIN user_access_profile_permissions access
                 ON access.tenant_id=profile.tenant_id AND access.user_id=profile.user_id
               WHERE profile.tenant_id=tur.tenant_id AND profile.user_id=tur.user_id
                 AND access.permission_code=rp.permission_code
             )
           )
         LIMIT 1`,
        [user.tenantId, user.id, user.activeRoleCode, permissionCode],
      );
      allowed = Boolean(result.rowCount);
    }
    if (!allowed) {
      throw new ForbiddenException({
        code: "PERMISSION_DENIED",
        message: "You do not have permission to perform this action.",
      });
    }
    return true;
  }
}

@Injectable()
export class SubscriptionStateGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.tenantId) return true;
    const result = await this.database.query<{ status: string }>(
      "SELECT status FROM subscriptions WHERE tenant_id=$1",
      [user.tenantId],
    );
    const status = result.rows[0]?.status;
    if (!status || ["suspended", "cancelled"].includes(status)) {
      throw new ForbiddenException({
        code: "SUBSCRIPTION_UNAVAILABLE",
        message: "This subscription is not available.",
      });
    }
    const allowReadOnly = this.reflector.getAllAndOverride<boolean>(
      ALLOW_READ_ONLY,
      [context.getHandler(), context.getClass()],
    );
    const isWrite = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (status === "read_only" && isWrite && !allowReadOnly) {
      throw new ForbiddenException({
        code: "SUBSCRIPTION_READ_ONLY",
        message: "This subscription is read-only.",
      });
    }
    return true;
  }
}
