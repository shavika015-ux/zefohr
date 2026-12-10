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
  Res,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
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
import { AttendanceService } from "./attendance.service.js";
import { AttendanceImportService } from "./attendance-import.service.js";
import {
  attendanceListSchema,
  attendanceRecordSchema,
  attendanceSummarySchema,
  attendanceUpdateSchema,
} from "./attendance.schema.js";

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

@Controller("hrms/attendance")
@RequireModule("attendance")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class AttendanceController {
  constructor(
    @Inject(AttendanceService) private readonly service: AttendanceService,
    @Inject(AttendanceImportService) private readonly importService: AttendanceImportService,
  ) {}

  @Get("import/template")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  async importTemplate(
    @Query("format") requestedFormat: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const format=requestedFormat==="csv"?"csv":requestedFormat==="xlsx"||!requestedFormat?"xlsx":null;
    if(!format)throw new BadRequestException("Choose CSV or XLSX.");
    const file=await this.importService.template(format);
    return reply
      .type(format==="csv"?"text/csv; charset=utf-8":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition",`attachment; filename="${file.name}"`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(file.bytes);
  }

  @Post("import/preview")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  previewImport(@Req() request: Request, @Body() body: unknown) {
    const fileName=request.headers["x-file-name"];
    return this.importService.preview(request.user,body,typeof fileName==="string"?fileName:undefined);
  }

  @Post("import/commit")
  @RequirePermission("hrms.attendance.record")
  commitImport(@Req() request: Request, @Body() body: unknown) {
    const fileName=request.headers["x-file-name"];
    return this.importService.commit(request.user,body,typeof fileName==="string"?fileName:undefined,request.ip)
      .catch(mapPostgresError);
  }

  @Get("summary")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  summary(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceSummarySchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.summary(request.user, parsed.data.work_date);
  }

  @Get("records")
  @RequirePermission("hrms.attendance.view")
  @AllowDuringReadOnly()
  records(@Req() request: Request, @Query() query: unknown) {
    const parsed = attendanceListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.attendance(request.user, parsed.data);
  }

  @Post("records")
  @RequirePermission("hrms.attendance.record")
  record(@Req() request: Request, @Body() body: unknown) {
    const parsed = attendanceRecordSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.recordAttendance(request.user, parsed.data, request.ip)
      .catch(mapPostgresError);
  }

  @Patch("records/:id")
  @RequirePermission("hrms.attendance.edit")
  updateRecord(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = attendanceUpdateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateAttendance(request.user, id, parsed.data, request.ip)
      .catch(mapPostgresError);
  }
}

