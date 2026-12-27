import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../security/authorization.js";
import { TenantUsersService, type TenantUserActor } from "./tenant-users.service.js";
import {
  tenantUserInviteSchema,
  tenantUserUpdateSchema,
  tenantUserAccessSchema,
  tenantRolePermissionsSchema,
  customRoleCreateSchema,
  customRoleUpdateSchema,
  tenantUsersListSchema,
} from "./tenant-users.schema.js";

type TenantUsersRequest = FastifyRequest & { user: TenantUserActor };
const invalid = () => new BadRequestException("Review the workspace member details and try again.");
const auditQuerySchema=z.object({
  page:z.coerce.number().int().min(1).max(100000).default(1),
  page_size:z.coerce.number().int().min(1).max(100).default(25),
  search:z.string().trim().max(100).default(""),
}).strict();

function mapDatabaseError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("This email already has a workspace account.");
  if (code === "42703") {
    throw new ConflictException("This access setting is waiting for the platform database migration.");
  }
  if (code === "23503" || code === "23514") {
    throw new ConflictException("The requested member change could not be applied.");
  }
  throw error;
}

@Controller("hrms/users")
@RequireModule("hrms_core")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class TenantUsersController {
  constructor(@Inject(TenantUsersService) private readonly service: TenantUsersService) {}

  @Get()
  @RequirePermission("hrms.users.manage")
  @AllowDuringReadOnly()
  list(@Req() request: TenantUsersRequest, @Query() query: unknown) {
    const parsed = tenantUsersListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.list(request.user, parsed.data);
  }

  @Get("dashboard-summary")
  @RequirePermission("hrms.users.manage")
  @AllowDuringReadOnly()
  dashboardSummary(@Req() request: TenantUsersRequest) {
    return this.service.dashboardSummary(request.user);
  }

  @Get("roles")
  @RequirePermission("hrms.roles.manage")
  @AllowDuringReadOnly()
  roleCatalog(@Req() request: TenantUsersRequest) {
    return this.service.roleCatalog(request.user);
  }

  @Get("audit")
  @RequirePermission("hrms.users.manage")
  @AllowDuringReadOnly()
  auditEvents(@Req() request:TenantUsersRequest,@Query() query:unknown){
    const parsed=auditQuerySchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.auditEvents(request.user,parsed.data);
  }

  @Get("me/access")
  @AllowDuringReadOnly()
  myAccess(@Req() request: TenantUsersRequest) {
    return this.service.myAccess(request.user);
  }

  @Get(":id/access")
  @RequirePermission("hrms.users.manage")
  @AllowDuringReadOnly()
  access(@Req() request: TenantUsersRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.userAccess(request.user, id);
  }

  @Get(":id/access/history")
  @RequirePermission("hrms.users.manage")
  @AllowDuringReadOnly()
  accessHistory(@Req() request: TenantUsersRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.userAccessHistory(request.user, id);
  }

  @Put(":id/access")
  @RequirePermission("hrms.users.manage")
  updateAccess(
    @Req() request: TenantUsersRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = tenantUserAccessSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateUserAccess(request.user, id, parsed.data, request.ip);
  }

  @Put("roles/:code/permissions")
  @RequirePermission("hrms.roles.manage")
  async updateRolePermissions(
    @Req() request: TenantUsersRequest,
    @Param("code") code: string,
    @Body() body: unknown,
  ) {
    const parsed = tenantRolePermissionsSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateRolePermissions(request.user, code, parsed.data, request.ip).catch(mapDatabaseError);
  }

  @Post("roles")
  @RequirePermission("hrms.roles.manage")
  @AllowDuringReadOnly()
  createCustomRole(@Req() request: TenantUsersRequest, @Body() body: unknown) {
    const parsed = customRoleCreateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createCustomRole(request.user, parsed.data, request.ip).catch(mapDatabaseError);
  }

  @Put("roles/:code")
  @RequirePermission("hrms.roles.manage")
  @AllowDuringReadOnly()
  updateCustomRole(
    @Req() request: TenantUsersRequest,
    @Param("code") code: string,
    @Body() body: unknown,
  ) {
    const parsed = customRoleUpdateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateCustomRole(request.user, code, parsed.data, request.ip).catch(mapDatabaseError);
  }

  @Delete("roles/:code")
  @RequirePermission("hrms.roles.manage")
  @AllowDuringReadOnly()
  deleteCustomRole(@Req() request: TenantUsersRequest, @Param("code") code: string) {
    return this.service.deleteCustomRole(request.user, code, request.ip);
  }

  @Post()
  @RequirePermission("hrms.users.manage")
  async invite(@Req() request: TenantUsersRequest, @Body() body: unknown) {
    const parsed = tenantUserInviteSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    try {
      return await this.service.invite(request.user, parsed.data, request.ip);
    } catch (error) {
      return mapDatabaseError(error);
    }
  }

  @Post(":id/resend-invitation")
  @RequirePermission("hrms.users.manage")
  async resendInvitation(
    @Req() request: TenantUsersRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    try {
      return await this.service.resendInvitation(request.user, id, request.ip);
    } catch (error) {
      return mapDatabaseError(error);
    }
  }

  @Patch(":id")
  @RequirePermission("hrms.users.manage")
  async update(
    @Req() request: TenantUsersRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = tenantUserUpdateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    try {
      return await this.service.update(request.user, id, parsed.data, request.ip);
    } catch (error) {
      return mapDatabaseError(error);
    }
  }
}
