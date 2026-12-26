import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Get,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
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
  workHolidaySchema,
  workHolidayCalendarSchema,
  workSettingsSchema,
  workShiftSchema,
  weeklyOffPolicySchema,
  shiftRosterSchema,
} from "./attendance.schema.js";
import { WorkScheduleService } from "./work-schedule.service.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the work schedule details and try again.");
const holidayTemplateCopySchema=z.object({
  name:z.string().trim().min(1).max(160),
  location_ids:z.array(z.string().uuid()).min(1).max(200),
}).strict();
const workSettingLabels: Record<string, string> = {
  timezone: "Time zone",
  working_days: "Working days",
  starts_at: "Standard start time",
  ends_at: "Standard end time",
  break_minutes: "Break length",
  grace_minutes: "Late-arrival grace",
  half_day_hours: "Half-day minimum hours",
  full_day_hours: "Full-day minimum hours",
  late_marks_to_half_day: "Late-mark threshold",
  late_mark_period_days: "Late-mark period",
  early_exit_grace_minutes: "Early-exit grace",
  early_exit_marks_to_half_day: "Early-exit threshold",
  absent_below_hours: "Absence threshold",
  missed_punch_action: "Missed-punch handling",
  overtime_enabled: "Overtime rules",
  overtime_weekday_multiplier: "Weekday overtime multiplier",
  overtime_weekend_multiplier: "Weekend overtime multiplier",
  overtime_holiday_multiplier: "Holiday overtime multiplier",
  overtime_max_hours_month: "Monthly overtime cap",
  overtime_eligible_employee_types: "Overtime employee eligibility",
  comp_off_enabled: "Comp-off rules",
  comp_off_minimum_hours: "Comp-off minimum hours",
  comp_off_expiry_days: "Comp-off expiry",
};

function invalidWorkSettings(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
  const details = error.issues.slice(0, 4).map((issue) => {
    const key = String(issue.path[0] ?? "");
    const label = workSettingLabels[key] ?? (key || "Work schedule");
    return `${label}: ${issue.message}`;
  });
  return new BadRequestException(
    details.length
      ? `Could not save work schedule. ${details.join(" ")}`
      : "Review the work schedule details and try again.",
  );
}

function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === "23505") throw new ConflictException("An active holiday or shift with these details already exists.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("A work schedule value is outside the allowed range.");
  }
  if (code === "42501") throw new ConflictException("This work schedule change could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/work-schedule")
@RequireModule("attendance")
@RequirePermission("hrms.attendance.manage")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class WorkScheduleController {
  constructor(@Inject(WorkScheduleService) private readonly service: WorkScheduleService) {}

  @Get()
  @AllowDuringReadOnly()
  get(@Req() request: Request) {
    return this.service.get(request.user);
  }

  @Patch("settings")
  saveSettings(@Req() request: Request, @Body() body: unknown) {
    const parsed = workSettingsSchema.safeParse(body);
    if (!parsed.success) throw invalidWorkSettings(parsed.error);
    return this.service.saveSettings(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Post("holidays")
  createHoliday(@Req() request: Request, @Body() body: unknown) {
    const parsed = workHolidaySchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createHoliday(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Patch("holidays/:id")
  updateHoliday(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=workHolidaySchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateHoliday(request.user,id,parsed.data).catch(mapPostgresError);
  }

  @Post("calendars")
  createCalendar(@Req() request:Request,@Body() body:unknown){
    const parsed=workHolidayCalendarSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.createCalendar(request.user,parsed.data).catch(mapPostgresError);
  }

  @Get("calendars/templates")
  @AllowDuringReadOnly()
  listPublishedHolidayTemplates(@Req() request:Request){
    return this.service.listPublishedHolidayTemplates(request.user).catch(mapPostgresError);
  }

  @Post("calendars/templates/:id/copy")
  copyPublishedHolidayTemplate(
    @Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown,
  ){
    const parsed=holidayTemplateCopySchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.copyPublishedHolidayTemplate(request.user,id,parsed.data).catch(mapPostgresError);
  }

  @Patch("calendars/:id")
  updateCalendar(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=workHolidayCalendarSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateCalendar(request.user,id,parsed.data).catch(mapPostgresError);
  }

  @Post("holidays/:id/archive")
  archiveHoliday(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.archiveHoliday(request.user, id, request.ip).catch(mapPostgresError);
  }

  @Post("holidays/:id/restore")
  restoreHoliday(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.restoreHoliday(request.user, id, request.ip).catch(mapPostgresError);
  }

  @Post("shifts")
  createShift(@Req() request: Request, @Body() body: unknown) {
    const parsed = workShiftSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createShift(request.user, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Patch("shifts/:id")
  updateShift(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = workShiftSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateShift(request.user, id, parsed.data, request.ip).catch(mapPostgresError);
  }

  @Post("shifts/:id/archive")
  archiveShift(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.archiveShift(request.user, id, request.ip).catch(mapPostgresError);
  }

  @Post("shifts/:id/restore")
  restoreShift(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.service.restoreShift(request.user, id, request.ip).catch(mapPostgresError);
  }

  @Post("weekly-off-policies")
  createWeeklyOffPolicy(@Req() request:Request,@Body() body:unknown){
    const parsed=weeklyOffPolicySchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.createWeeklyOffPolicy(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Patch("weekly-off-policies/:id")
  updateWeeklyOffPolicy(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=weeklyOffPolicySchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateWeeklyOffPolicy(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("weekly-off-policies/:id/archive")
  archiveWeeklyOffPolicy(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.archiveWeeklyOffPolicy(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("weekly-off-policies/:id/restore")
  restoreWeeklyOffPolicy(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.restoreWeeklyOffPolicy(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("shift-rosters")
  createShiftRoster(@Req() request:Request,@Body() body:unknown){
    const parsed=shiftRosterSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.createShiftRoster(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Patch("shift-rosters/:id")
  updateShiftRoster(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=shiftRosterSchema.safeParse(body);
    if(!parsed.success)throw invalid();
    return this.service.updateShiftRoster(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("shift-rosters/:id/archive")
  archiveShiftRoster(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.archiveShiftRoster(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("shift-rosters/:id/restore")
  restoreShiftRoster(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){
    return this.service.restoreShiftRoster(request.user,id,request.ip).catch(mapPostgresError);
  }
}
