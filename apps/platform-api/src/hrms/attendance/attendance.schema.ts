import { z } from "zod";

const uuid = z.string().uuid();
const date = z.string().date();
const status = z.enum(["present", "absent", "half_day", "work_from_home", "on_leave"]);
const datetime = z.string().datetime({ offset: true });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a valid 24-hour time.");
const workingDays = z.array(z.boolean()).length(7).refine((days) => days.some(Boolean), {
  message: "Select at least one working day.",
});
const timeZone = z.string().trim().min(1).max(80).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Choose a valid time zone.");
const employmentType = z.enum(["full_time","part_time","contractor","intern"]);

export const attendanceListSchema = z.object({
  work_date: date.optional(),
  from_date: date.optional(),
  to_date: date.optional(),
  employee_id: uuid.optional(),
  status: status.optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(50),
}).strict().refine(
  (value) => !value.from_date || !value.to_date || value.from_date <= value.to_date,
  { message: "From date must be on or before To date.", path: ["to_date"] },
);

export const attendanceSummarySchema = z.object({
  work_date: date.optional(),
}).strict();

export const attendanceHistorySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const attendanceMyHolidaysSchema = z.object({
  from: date,
  to: date,
}).strict().refine((value) => {
  const from = Date.parse(`${value.from}T00:00:00Z`);
  const to = Date.parse(`${value.to}T00:00:00Z`);
  return from <= to && to - from <= 180 * 24 * 60 * 60 * 1000;
}, { message: "Choose a date range of up to 181 days.", path: ["to"] });

const punchLocationMetaSchema = z.object({
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  accuracy_meters: z.number().min(0).max(100000).optional(),
  label: z.string().trim().min(1).max(200).optional(),
}).strict();

const punchSelfieMetaSchema = z.object({
  object_key: z.string().trim().min(1).max(300).optional(),
  media_type: z.enum(["image/jpeg", "image/png", "image/webp"]).optional(),
}).strict();

export const attendancePunchSchema = z.object({
  action: z.enum(["in", "out"]),
  location: punchLocationMetaSchema.nullable().optional(),
  selfie: punchSelfieMetaSchema.nullable().optional(),
}).strict();

export const attendanceSubmissionsListSchema = z.object({
  status: z.enum(["submitted", "approved", "rejected", "missing_punch_out"]).default("submitted"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const attendanceSubmissionDecisionSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  comment: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const teamAttendanceSchema = z.object({
  work_date: date.optional(),
}).strict();

const attendanceFields = {
  employee_id: uuid,
  work_date: date,
  status,
  check_in_at: datetime.nullable().optional(),
  check_out_at: datetime.nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
};

const validAttendanceTimes = <T extends {
  check_in_at?: string | null;
  check_out_at?: string | null;
  status?: z.infer<typeof status>;
}>(value: T) =>
  !(value.check_out_at && !value.check_in_at) &&
  !(value.status && ["absent", "on_leave"].includes(value.status) &&
    (value.check_in_at || value.check_out_at));

export const attendanceRecordSchema = z.object(attendanceFields)
  .strict()
  .refine(validAttendanceTimes, "Check-out needs a check-in; absent and on-leave days cannot have punch times.");

export const attendanceUpdateSchema = z.object({
  employee_id: uuid.optional(),
  work_date: date.optional(),
  status: status.optional(),
  check_in_at: attendanceFields.check_in_at,
  check_out_at: attendanceFields.check_out_at,
  note: attendanceFields.note,
}).strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one attendance field to update.")
  .refine(validAttendanceTimes, "Check-out needs a check-in; absent and on-leave days cannot have punch times.");

export const attendanceCorrectionsListSchema = z.object({
  status: z.enum(["pending", "approved", "rejected"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const attendanceCorrectionSchema = z.object({
  work_date: date,
  status,
  check_in_at: datetime.nullable().optional(),
  check_out_at: datetime.nullable().optional(),
  reason: z.string().trim().min(1).max(1000),
}).strict().refine(validAttendanceTimes, {
  message: "Check-out needs a check-in; absent and on-leave days cannot have punch times.",
});

export const attendanceCorrectionDecisionSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  decision_note: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const workSettingsSchema = z.object({
  timezone: timeZone,
  working_days: workingDays,
  starts_at: time,
  ends_at: time,
  break_minutes: z.number().int().min(0).max(240),
  grace_minutes: z.number().int().min(0).max(120),
  half_day_hours: z.number().min(0.5).max(12),
  full_day_hours: z.number().min(1).max(24),
  late_marks_to_half_day: z.number().int().min(0).max(31).default(0),
  late_mark_period_days: z.number().int().min(1).max(366).default(30),
  early_exit_grace_minutes: z.number().int().min(0).max(240).default(0),
  early_exit_marks_to_half_day: z.number().int().min(0).max(31).default(0),
  absent_below_hours: z.number().min(0).max(24).nullable().default(null),
  missed_punch_action: z.enum(["review","absent"]).default("review"),
  overtime_enabled: z.boolean().default(false),
  overtime_weekday_multiplier: z.number().min(0.5).max(10).nullable().default(null),
  overtime_weekend_multiplier: z.number().min(0.5).max(10).nullable().default(null),
  overtime_holiday_multiplier: z.number().min(0.5).max(10).nullable().default(null),
  overtime_max_hours_month: z.number().min(0.5).max(744).nullable().default(null),
  overtime_approval_required: z.boolean().default(true),
  overtime_eligible_employee_types: z.array(employmentType).max(4).default([]),
  comp_off_enabled: z.boolean().default(false),
  comp_off_minimum_hours: z.number().min(0.5).max(24).nullable().default(null),
  comp_off_expiry_days: z.number().int().min(1).max(730).nullable().default(null),
  comp_off_approval_required: z.boolean().default(true),
}).strict().superRefine((value, context) => {
  if (value.starts_at >= value.ends_at) {
    context.addIssue({ code: "custom", message: "End time must be after start time.", path: ["ends_at"] });
  }
  if (value.half_day_hours >= value.full_day_hours) {
    context.addIssue({ code: "custom", message: "Full-day hours must exceed half-day hours.", path: ["full_day_hours"] });
  }
  if(value.overtime_enabled&&(
    value.overtime_weekday_multiplier==null||
    value.overtime_weekend_multiplier==null||
    value.overtime_holiday_multiplier==null
  )){
    context.addIssue({code:"custom",message:"Set all three overtime multipliers before enabling overtime.",path:["overtime_enabled"]});
  }
  if(value.comp_off_enabled&&(value.comp_off_minimum_hours==null||value.comp_off_expiry_days==null)){
    context.addIssue({code:"custom",message:"Set the minimum hours and expiry before enabling comp-off.",path:["comp_off_enabled"]});
  }
});

export const workHolidaySchema = z.object({
  holiday_date: date,
  name: z.string().trim().min(1).max(160),
  kind: z.enum(["public", "company", "optional"]).default("company"),
  location_id: uuid.nullable().default(null),
  calendar_id:uuid.nullable().default(null),
}).strict();

export const workHolidayCalendarSchema=z.object({
  code:z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,39}$/),
  name:z.string().trim().min(1).max(160).transform(value=>value.replace(/\s+/g," ")),
  calendar_year:z.number().int().min(2000).max(2200),
  optional_holiday_limit:z.number().int().min(0).max(30).default(0),
  location_ids:z.array(uuid).min(1).max(500).refine(values=>new Set(values).size===values.length,"Choose each location only once."),
  status:z.enum(["active","inactive"]).default("active"),
}).strict();

export const workShiftSchema = z.object({
  name: z.string().trim().min(1).max(100),
  starts_at: time,
  ends_at: time,
  shift_type: z.enum(["general","night","rotational"]).default("general"),
  rotation_cycle_weeks: z.number().int().min(2).max(12).nullable().default(null),
  working_days: workingDays,
  break_minutes: z.number().int().min(0).max(240),
  grace_minutes: z.number().int().min(0).max(120),
  half_day_hours: z.number().min(0.5).max(12).default(4),
  is_default: z.boolean().default(false),
}).strict().superRefine((value, context) => {
  if (value.starts_at === value.ends_at) {
    context.addIssue({ code: "custom", message: "Start and end times cannot be the same.", path: ["ends_at"] });
  }
  if (value.ends_at < value.starts_at && value.shift_type === "general") {
    context.addIssue({ code: "custom", message: "Choose Night or Rotational for a shift that ends the next day.", path: ["shift_type"] });
  }
  if (value.shift_type === "rotational" && value.rotation_cycle_weeks == null) {
    context.addIssue({ code: "custom", message: "Choose a rotation cycle of 2–12 weeks.", path: ["rotation_cycle_weeks"] });
  }
  if (value.shift_type !== "rotational" && value.rotation_cycle_weeks != null) {
    context.addIssue({ code: "custom", message: "Rotation cycle applies only to rotational shifts.", path: ["rotation_cycle_weeks"] });
  }
});

export const weeklyOffPolicySchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,39}$/),
  name: z.string().trim().min(1).max(120).transform(value=>value.replace(/\s+/g," ")),
  working_days: workingDays,
  location_ids: z.array(uuid).min(1).max(500).refine(values=>new Set(values).size===values.length,"Choose each location once."),
}).strict();

export const shiftRosterSchema = z.object({
  employee_id: uuid,
  shift_ids: z.array(uuid).min(1).max(12),
  starts_on: date,
  ends_on: date.nullable().default(null),
}).strict().refine(value=>!value.ends_on||value.ends_on>=value.starts_on,{
  message:"The roster end date must be on or after its start date.",path:["ends_on"],
});

export type AttendanceListQuery = z.infer<typeof attendanceListSchema>;
export type AttendanceHistoryQuery = z.infer<typeof attendanceHistorySchema>;
export type TeamAttendanceQuery = z.infer<typeof teamAttendanceSchema>;
export type AttendanceRecordInput = z.infer<typeof attendanceRecordSchema>;
export type AttendanceUpdateInput = z.infer<typeof attendanceUpdateSchema>;
export type AttendanceCorrectionsListQuery = z.infer<typeof attendanceCorrectionsListSchema>;
export type AttendanceCorrectionInput = z.infer<typeof attendanceCorrectionSchema>;
export type AttendanceCorrectionDecisionInput = z.infer<typeof attendanceCorrectionDecisionSchema>;
export type AttendancePunchInput = z.infer<typeof attendancePunchSchema>;
export type AttendanceSubmissionsListQuery = z.infer<typeof attendanceSubmissionsListSchema>;
export type AttendanceSubmissionDecisionInput = z.infer<typeof attendanceSubmissionDecisionSchema>;
export type AttendanceMyHolidaysQuery = z.infer<typeof attendanceMyHolidaysSchema>;
export type WorkSettingsInput = z.infer<typeof workSettingsSchema>;
export type WorkHolidayInput = z.infer<typeof workHolidaySchema>;
export type WorkHolidayCalendarInput=z.infer<typeof workHolidayCalendarSchema>;
export type WorkShiftInput = z.infer<typeof workShiftSchema>;
export type WeeklyOffPolicyInput = z.infer<typeof weeklyOffPolicySchema>;
export type ShiftRosterInput = z.infer<typeof shiftRosterSchema>;
