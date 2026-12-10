import { z } from "zod";

const uuid = z.string().uuid();
const employmentType = z.enum(["full_time","part_time","contractor","intern"]);
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,39}$/);
const name = z.string().trim().min(1).max(120).transform((value) => value.replace(/\s+/g, " "));
const scopes = {
  employee_types: z.array(employmentType).max(4).default([]),
  grade_ids: z.array(uuid).max(500).refine((values) => new Set(values).size === values.length,
    "Choose each grade only once.").default([]),
  location_ids: z.array(uuid).max(500).refine((values) => new Set(values).size === values.length,
    "Choose each location only once.").default([]),
};

export const attendancePolicyInputSchema = z.object({
  code,
  name,
  ...scopes,
  half_day_hours: z.number().min(0.5).max(12),
  full_day_hours: z.number().min(1).max(24),
  late_marks_to_half_day: z.number().int().min(0).max(31),
  late_mark_period_days: z.number().int().min(1).max(366),
  early_exit_grace_minutes: z.number().int().min(0).max(240),
  early_exit_marks_to_half_day: z.number().int().min(0).max(31),
  absent_below_hours: z.number().min(0).max(24).nullable(),
  missed_punch_action: z.enum(["review","absent"]),
  status: z.enum(["active","inactive"]).default("active"),
}).strict().refine((value) => value.half_day_hours < value.full_day_hours,
  { message: "Full-day hours must exceed half-day hours.", path: ["full_day_hours"] });

export const overtimePolicyInputSchema = z.object({
  code,
  name,
  ...scopes,
  enabled: z.boolean(),
  weekday_multiplier: z.number().min(0.5).max(10).nullable(),
  weekend_multiplier: z.number().min(0.5).max(10).nullable(),
  holiday_multiplier: z.number().min(0.5).max(10).nullable(),
  maximum_hours_per_month: z.number().min(0.5).max(744).nullable(),
  approval_required: z.boolean().default(true),
  status: z.enum(["active","inactive"]).default("active"),
}).strict().superRefine((value, context) => {
  if (value.enabled && (
    value.weekday_multiplier == null ||
    value.weekend_multiplier == null ||
    value.holiday_multiplier == null
  )) {
    context.addIssue({
      code: "custom",
      message: "Set weekday, weekend, and holiday multipliers before enabling overtime.",
      path: ["enabled"],
    });
  }
});

export type AttendancePolicyInput = z.infer<typeof attendancePolicyInputSchema>;
export type OvertimePolicyInput = z.infer<typeof overtimePolicyInputSchema>;

