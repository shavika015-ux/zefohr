import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "../core/core.service.js";
import {
  attendancePolicyInputSchema,
  overtimePolicyInputSchema,
} from "./attendance-policies.schema.js";
import { AttendancePoliciesService } from "./attendance-policies.service.js";

type Request = FastifyRequest & { user: CoreUser };
type PolicyType = "attendance" | "overtime";
const invalid = () => new BadRequestException("Review the attendance policy details and try again.");
const parseType = (value: string): PolicyType => {
  if (value === "attendance" || value === "overtime") return value;
  throw new BadRequestException("Choose an attendance or overtime policy.");
};

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("An active policy with this code or name already exists.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A policy value is outside the allowed range.");
  }
  if (code === "42501") throw new ConflictException("This policy change could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/work-schedule/policies")
@RequireModule("attendance")
@RequirePermission("hrms.attendance.manage")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class AttendancePoliciesController {
  constructor(@Inject(AttendancePoliciesService) private readonly service: AttendancePoliciesService) {}

  @Get()
  list(@Req() request: Request) {
    return this.service.list(request.user);
  }

  @Post("attendance")
  createAttendance(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendancePolicyInputSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createAttendance(request.user,parsed.data).catch(mapPostgresError);
  }

  @Post("overtime")
  createOvertime(@Req() request: Request, @Body() body: unknown) {
    const parsed = overtimePolicyInputSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createOvertime(request.user,parsed.data).catch(mapPostgresError);
  }

  @Patch(":type/:id")
  update(
    @Req() request: Request,
    @Param("type") rawType: string,
    @Param("id",ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const type = parseType(rawType);
    if (type === "attendance") {
      const parsed = attendancePolicyInputSchema.safeParse(body);
      if (!parsed.success) throw invalid();
      return this.service.updateAttendance(request.user,id,parsed.data).catch(mapPostgresError);
    }
    const parsed = overtimePolicyInputSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateOvertime(request.user,id,parsed.data).catch(mapPostgresError);
  }

  @Post(":type/:id/archive")
  archive(
    @Req() request: Request,
    @Param("type") rawType: string,
    @Param("id",ParseUUIDPipe) id: string,
  ) {
    return this.service.archive(request.user,parseType(rawType),id).catch(mapPostgresError);
  }

  @Post(":type/:id/restore")
  restore(
    @Req() request: Request,
    @Param("type") rawType: string,
    @Param("id",ParseUUIDPipe) id: string,
  ) {
    return this.service.restore(request.user,parseType(rawType),id).catch(mapPostgresError);
  }

  @Get(":type/:id/audit")
  audit(
    @Req() request: Request,
    @Param("type") rawType: string,
    @Param("id",ParseUUIDPipe) id: string,
  ) {
    return this.service.audit(request.user,parseType(rawType),id);
  }
}
