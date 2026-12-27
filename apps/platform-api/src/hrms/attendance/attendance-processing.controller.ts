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
  attendanceEmployeeRequestSchema,
  attendancePeriodSchema,
  attendanceProcessDaySchema,
  attendanceProcessRangeSchema,
  attendanceProcessedListSchema,
  attendanceRequestDecisionSchema,
  attendanceRequestListSchema,
} from "./attendance-processing.schema.js";
import { AttendanceProcessingService } from "./attendance-processing.service.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the attendance request or processing details and try again.");

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("A matching pending request or monthly close already exists.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A selected employee, date, or request value is not valid.");
  }
  if (code === "55000") throw new ConflictException("This attendance period is locked.");
  if (code === "42501") throw new ConflictException("This request could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/attendance")
@RequireModule("attendance")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class AttendanceProcessingController {
  constructor(
    @Inject(AttendanceProcessingService) private readonly service: AttendanceProcessingService,
  ) {}

  @Get("requests/my")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  myRequests(@Req() request: Request) {
    return this.service.myRequests(request.user);
  }

  @Get("my/schedule")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  mySchedule(@Req() request: Request) {
    return this.service.mySchedule(request.user);
  }

  @Post("requests")
  @RequirePermission("hrms.attendance.correct")
  createRequest(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendanceEmployeeRequestSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createRequest(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Get("requests")
  @RequirePermission("hrms.attendance.approve")
  @AllowDuringReadOnly()
  requests(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceRequestListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.requests(request.user, parsed.data);
  }

  @Patch("requests/:id/review")
  @RequirePermission("hrms.attendance.approve")
  decideRequest(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = attendanceRequestDecisionSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.decideRequest(request.user, id, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Post("process-day")
  @RequirePermission("hrms.attendance.manage")
  processDay(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendanceProcessDaySchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.processDay(request.user, parsed.data.work_date, request.ip).catch(mapPostgresError);
  }

  @Post("process-range")
  @RequirePermission("hrms.attendance.manage")
  processRange(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendanceProcessRangeSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.processRange(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Get("processed-day")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  processedDay(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceProcessedListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.processedDay(request.user, parsed.data);
  }

  @Get("month-close")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  monthClose(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendancePeriodSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.monthClose(request.user, parsed.data.period);
  }

  @Post("month-close")
  @RequirePermission("hrms.attendance.manage")
  closeMonth(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendancePeriodSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.closeMonth(request.user, parsed.data.period, request.ip).catch(mapPostgresError);
  }

  @Get("payroll-month")
  @RequirePermission("hrms.payroll.view")
  @AllowDuringReadOnly()
  payrollMonth(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendancePeriodSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.payrollAttendance(request.user, parsed.data.period);
  }
}
