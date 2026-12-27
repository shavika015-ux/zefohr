import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { ZodType, ZodTypeDef } from "zod";
import { AuthGuard } from "../auth/auth.guard.js";
import {
  AllowDuringReadOnly, RequireModule, RequireModuleGuard, RequirePermission, RequirePermissionGuard, SubscriptionStateGuard,
} from "../security/authorization.js";
import type { CoreUser } from "./core/core.service.js";
import {
  openingCreateSchema, openingSavedSchema, postCreateSchema, postListSchema, profileExtrasSchema, projectCreateSchema,
  referralSchema, timeEntrySchema, timesheetDecisionSchema, timesheetListSchema, timesheetSubmitSchema,
} from "./employee-workspace.schema.js";
import { EmployeeWorkspaceService } from "./employee-workspace.service.js";

type Request = FastifyRequest & { user: CoreUser };

function read<T>(schema: ZodType<T, ZodTypeDef, unknown>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException("Review the details and try again.");
  return parsed.data;
}
const duplicate = (message: string) => (error: unknown): never => {
  if ((error as { code?: string })?.code === "23505") throw new ConflictException(message);
  throw error;
};

/**
 * Personal routes act only on the employee record linked to the login; the
 * service checks HR and approver rights for everything else.
 */
@Controller("hrms/workspace")
@RequireModule("hrms_core")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class EmployeeWorkspaceController {
  constructor(@Inject(EmployeeWorkspaceService) private readonly service: EmployeeWorkspaceService) {}

  @Get("my/profile")
  @AllowDuringReadOnly()
  myExtras(@Req() request: Request) { return this.service.myExtras(request.user); }

  @Patch("my/profile")
  saveMyExtras(@Req() request: Request, @Body() body: unknown) {
    return this.service.saveMyExtras(request.user, read(profileExtrasSchema, body), request.ip);
  }

  @Get("posts")
  @AllowDuringReadOnly()
  posts(@Req() request: Request, @Query() query: unknown) {
    return this.service.posts(request.user, read(postListSchema, query).kind);
  }

  @Post("posts")
  @RequirePermission("hrms.employees.edit")
  createPost(@Req() request: Request, @Body() body: unknown) {
    return this.service.createPost(request.user, read(postCreateSchema, body), request.ip);
  }

  @Delete("posts/:id")
  @RequirePermission("hrms.employees.edit")
  archivePost(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.archivePost(request.user, id, request.ip);
  }

  @Get("my/time")
  @AllowDuringReadOnly()
  myTime(@Req() request: Request) { return this.service.myTime(request.user); }

  @Post("my/time")
  addTimeEntry(@Req() request: Request, @Body() body: unknown) {
    return this.service.addTimeEntry(request.user, read(timeEntrySchema, body));
  }

  @Delete("my/time/:id")
  removeTimeEntry(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.removeTimeEntry(request.user, id);
  }

  @Post("projects")
  @RequirePermission("hrms.employees.edit")
  createProject(@Req() request: Request, @Body() body: unknown) {
    return this.service.createProject(request.user, read(projectCreateSchema, body), request.ip)
      .catch(duplicate("A project with this name already exists."));
  }

  @Post("my/timesheets")
  submitTimesheet(@Req() request: Request, @Body() body: unknown) {
    return this.service.submitTimesheet(request.user, read(timesheetSubmitSchema, body).week_start, request.ip);
  }

  @Get("timesheets")
  @AllowDuringReadOnly()
  timesheets(@Req() request: Request, @Query() query: unknown) {
    return this.service.timesheets(request.user, read(timesheetListSchema, query).status);
  }

  @Patch("timesheets/:id")
  decideTimesheet(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.service.decideTimesheet(request.user, id, read(timesheetDecisionSchema, body), request.ip);
  }

  @Get("jobs")
  @RequireModule("recruitment")
  @AllowDuringReadOnly()
  jobs(@Req() request: Request) { return this.service.jobs(request.user); }

  @Post("jobs")
  @RequireModule("recruitment")
  @RequirePermission("hrms.recruitment.create")
  createOpening(@Req() request: Request, @Body() body: unknown) {
    return this.service.createOpening(request.user, read(openingCreateSchema, body), request.ip);
  }

  @Delete("jobs/:id")
  @RequireModule("recruitment")
  @RequirePermission("hrms.recruitment.create")
  closeOpening(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.closeOpening(request.user, id, request.ip);
  }

  @Put("jobs/:id/saved")
  @RequireModule("recruitment")
  saveOpening(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.service.saveOpening(request.user, id, read(openingSavedSchema, body).saved);
  }

  @Post("jobs/:id/referrals")
  @RequireModule("recruitment")
  refer(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.service.refer(request.user, id, read(referralSchema, body), request.ip)
      .catch(duplicate("This person has already been referred for this job."));
  }
}
