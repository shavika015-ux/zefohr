import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { ZodType, ZodTypeDef } from "zod";
import { AuthGuard } from "../auth/auth.guard.js";
import { AllowDuringReadOnly, RequireModule, RequireModuleGuard, RequirePermission, RequirePermissionGuard, SubscriptionStateGuard } from "../security/authorization.js";
import type { CoreUser } from "./core/core.service.js";
import { profileChangeDecisionSchema, profileChangeListSchema, profileChangeSchema, ProfileChangesService } from "./profile-changes.service.js";

type Request = FastifyRequest & { user: CoreUser };
function read<T>(schema: ZodType<T, ZodTypeDef, unknown>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues.find((item) => item.code === "invalid_string");
  throw new BadRequestException(issue?.message ?? "Review the details and try again.");
}

/** Bank, PAN and address changes that wait for HR. */
@Controller("hrms/profile-changes")
@RequireModule("hrms_core")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class ProfileChangesController {
  constructor(@Inject(ProfileChangesService) private readonly service: ProfileChangesService) {}

  @Get("my")
  @AllowDuringReadOnly()
  my(@Req() request: Request, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header("Cache-Control", "private, no-store");
    return this.service.my(request.user);
  }

  @Post("my")
  create(@Req() request: Request, @Body() body: unknown) {
    return this.service.create(request.user, read(profileChangeSchema, body), request.ip);
  }

  @Delete("my/:id")
  withdraw(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.withdraw(request.user, id, request.ip);
  }

  @Get()
  @RequirePermission("hrms.employees.edit")
  @AllowDuringReadOnly()
  list(@Req() request: Request, @Query() query: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header("Cache-Control", "private, no-store");
    return this.service.list(request.user, read(profileChangeListSchema, query).status);
  }

  @Patch(":id")
  @RequirePermission("hrms.employees.edit")
  decide(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.service.decide(request.user, id, read(profileChangeDecisionSchema, body), request.ip);
  }
}
