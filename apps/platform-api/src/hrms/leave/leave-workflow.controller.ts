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
import {
  leaveCalendarSchema,
  leaveCancellationSchema,
  leaveDecisionSchema,
  leaveSelfRequestSchema,
  leaveWorkflowListSchema,
} from "./leave.schema.js";
import { LeaveWorkflowService } from "./leave-workflow.service.js";

type Request = FastifyRequest & {user:CoreUser};
const invalid = () => new BadRequestException("Review the leave request details and try again.");

function mapPostgresError(error: unknown): never {
  const code = (error as {code?:string})?.code;
  if (code === "23505") throw new ConflictException("A pending or approved leave request already overlaps these dates.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A selected employee, leave type, date or status is not valid.");
  }
  if (code === "42501") throw new ConflictException("This leave request could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/leave")
@RequireModule("leave")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class LeaveWorkflowController {
  constructor(@Inject(LeaveWorkflowService) private readonly service:LeaveWorkflowService) {}

  @Get("my")
  @RequirePermission("hrms.leave.view")
  @AllowDuringReadOnly()
  myRequests(@Req() request:Request,@Query() query:unknown) {
    const parsed=leaveWorkflowListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.myRequests(request.user,parsed.data);
  }

  @Get("my/balances")
  @RequirePermission("hrms.leave.view")
  @AllowDuringReadOnly()
  myBalances(@Req() request:Request) {
    return this.service.myBalances(request.user);
  }

  @Get("my/types")
  @RequirePermission("hrms.leave.view")
  @AllowDuringReadOnly()
  availableTypes(@Req() request:Request) {
    return this.service.availableTypes(request.user);
  }

  @Post("my")
  @RequirePermission("hrms.leave.request")
  createMyRequest(@Req() request:Request,@Body() body:unknown) {
    const parsed=leaveSelfRequestSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createMyRequest(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Get("calendar")
  @RequirePermission("hrms.leave.view")
  @AllowDuringReadOnly()
  calendar(@Req() request:Request,@Query() query:unknown) {
    const parsed=leaveCalendarSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.calendar(request.user,parsed.data);
  }

  @Patch("requests/:id/review")
  @RequirePermission("hrms.leave.approve")
  review(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ) {
    const parsed=leaveDecisionSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.reviewRequest(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("requests/:id/cancel")
  @RequirePermission("hrms.leave.request")
  cancel(
    @Req() request:Request,
    @Param("id",ParseUUIDPipe) id:string,
    @Body() body:unknown,
  ) {
    const parsed=leaveCancellationSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.cancelRequest(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Get("requests/:id/history")
  @RequirePermission("hrms.leave.view")
  @AllowDuringReadOnly()
  history(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string) {
    return this.service.history(request.user,id);
  }
}
