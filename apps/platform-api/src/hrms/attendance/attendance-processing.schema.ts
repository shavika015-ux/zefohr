import { z } from "zod";

const requestTypes = ["on_duty", "work_from_home", "comp_off", "overtime"] as const;

export const attendanceEmployeeRequestSchema = z.object({
  request_type: z.enum(requestTypes),
  work_date: z.string().date(),
  hours: z.number().min(0.5).max(24).nullable().optional(),
  reason: z.string().trim().min(1).max(1000),
}).strict().superRefine((value, context) => {
  const needsHours = value.request_type === "comp_off" || value.request_type === "overtime";
  if (needsHours && value.hours == null) {
    context.addIssue({ code: "custom", path: ["hours"], message: "Enter the requested hours." });
  }
  if (!needsHours && value.hours != null) {
    context.addIssue({ code: "custom", path: ["hours"], message: "Hours are not used for this request type." });
  }
});

export const attendanceRequestListSchema = z.object({
  status: z.enum(["pending", "approved", "rejected"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const attendanceRequestDecisionSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  decision_note: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const attendanceProcessDaySchema = z.object({
  work_date: z.string().date(),
}).strict();

const dateRangeIssues = (
  value: { from_date?: string; to_date?: string; work_date?: string },
  context: z.RefinementCtx,
) => {
  const fromDate = value.from_date ?? value.work_date;
  const toDate = value.to_date ?? value.work_date;
  if (!fromDate || !toDate) {
    context.addIssue({
      code: "custom",
      path: ["from_date"],
      message: "Choose a work date or both range dates.",
    });
    return;
  }
  if (fromDate > toDate) {
    context.addIssue({
      code: "custom",
      path: ["to_date"],
      message: "From date must be on or before To date.",
    });
    return;
  }
  const days = Math.floor(
    (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000,
  ) + 1;
  if (days > 31) {
    context.addIssue({
      code: "custom",
      path: ["to_date"],
      message: "Choose a date range of 31 days or less.",
    });
  }
};

export const attendanceProcessRangeSchema = z.object({
  from_date: z.string().date(),
  to_date: z.string().date(),
}).strict().superRefine(dateRangeIssues);

export const attendanceProcessedListSchema = z.object({
  work_date: z.string().date().optional(),
  from_date: z.string().date().optional(),
  to_date: z.string().date().optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(200),
}).strict().superRefine(dateRangeIssues);

export const attendancePeriodSchema = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a valid month in YYYY-MM format."),
}).strict();

export type AttendanceEmployeeRequestInput = z.infer<typeof attendanceEmployeeRequestSchema>;
export type AttendanceRequestDecisionInput = z.infer<typeof attendanceRequestDecisionSchema>;
export type AttendanceRequestListQuery = z.infer<typeof attendanceRequestListSchema>;
export type AttendanceProcessRangeInput = z.infer<typeof attendanceProcessRangeSchema>;
export type AttendanceProcessedListQuery = z.infer<typeof attendanceProcessedListSchema>;
