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
  attendanceCorrectionDecisionSchema,
  attendanceCorrectionSchema,
  attendanceCorrectionsListSchema,
  attendanceHistorySchema,
  attendanceMyHolidaysSchema,
  attendancePunchSchema,
  attendanceSubmissionDecisionSchema,
  attendanceSubmissionsListSchema,
  teamAttendanceSchema,
} from "./attendance.schema.js";
import { AttendanceReviewService } from "./attendance-review.service.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the attendance correction details and try again.");

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("A pending correction already exists for this employee and date.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A selected employee, date or attendance value is not valid.");
  }
  if (code === "42501") throw new ConflictException("This correction could not pass workspace security checks.");
  if (code === "55000") throw new ConflictException("Attendance for this month is locked and cannot be changed.");
  throw error;
}

@Controller("hrms/attendance")
@RequireModule("attendance")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class AttendanceReviewController {
  constructor(@Inject(AttendanceReviewService) private readonly service: AttendanceReviewService) {}

  @Get("my")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  myAttendance(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceHistorySchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.myAttendance(request.user,parsed.data.limit);
  }

  @Get("my/holidays")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  myHolidays(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceMyHolidaysSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.myHolidays(request.user,parsed.data);
  }

  @Post("my/punch")
  @RequirePermission("hrms.attendance.punch")
  punch(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendancePunchSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.punch(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Get("submissions")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  submissions(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceSubmissionsListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.submissions(request.user, parsed.data);
  }

  @Patch("submissions/:id")
  @RequirePermission("hrms.attendance.approve")
  decideSubmission(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = attendanceSubmissionDecisionSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.decideSubmission(request.user, id, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Get("team")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  teamAttendance(@Req() request: Request, @Query() query: unknown) {
    const parsed = teamAttendanceSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.teamAttendance(request.user,parsed.data);
  }

  @Get("corrections")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  corrections(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceCorrectionsListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.corrections(request.user,parsed.data);
  }

  @Post("corrections")
  @RequirePermission("hrms.attendance.correct")
  createCorrection(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendanceCorrectionSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createCorrection(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Patch("corrections/:id")
  @RequirePermission("hrms.attendance.approve")
  decideCorrection(
    @Req() request: Request,
    @Param("id",ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = attendanceCorrectionDecisionSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.decideCorrection(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }
}
