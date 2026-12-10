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
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "../core/core.service.js";
import { LeaveRequestService } from "./leave-request.service.js";
import {
  leaveDecisionSchema,
  leaveListSchema,
  leaveRequestSchema,
} from "./leave.schema.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the attendance or leave details and try again.");

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("A record already exists for this employee and date.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A selected employee, date or attendance value is not valid.");
  }
  if (code === "42501") throw new ConflictException("This record could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/leave")
@RequireModule("leave")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class LeaveController {
  constructor(@Inject(LeaveRequestService) private readonly service: LeaveRequestService) {}

  @Get("requests")
  @RequirePermission("hrms.leave.view")
  @AllowDuringReadOnly()
  requests(@Req() request: Request, @Query() query: unknown) {
    const parsed = leaveListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.leaveRequests(request.user, parsed.data);
  }

  @Post("requests")
  @RequirePermission("hrms.leave.request")
  createRequest(@Req() request: Request, @Body() body: unknown) {
    const parsed = leaveRequestSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createLeaveRequest(request.user, parsed.data, request.ip)
      .catch(mapPostgresError);
  }

  @Patch("requests/:id")
  @RequirePermission("hrms.leave.approve")
  decideRequest(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = leaveDecisionSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.decideLeaveRequest(request.user, id, parsed.data, request.ip)
      .catch(mapPostgresError);
  }
}
