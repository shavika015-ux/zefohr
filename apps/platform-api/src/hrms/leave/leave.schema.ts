import { z } from "zod";

const uuid = z.string().uuid();
const date = z.string().date();
const leaveStatus = z.enum(["pending", "approved", "rejected", "cancelled"]);
const leaveType = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/);
const employmentType = z.enum(["full_time","part_time","contractor","intern"]);

export const leaveListSchema = z.object({
  status: leaveStatus.optional(),
  employee_id: uuid.optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const leaveRequestSchema = z.object({
  employee_id: uuid,
  leave_type: leaveType,
  starts_on: date,
  ends_on: date,
  reason: z.string().trim().min(1).max(1000),
}).strict().refine((value) => value.starts_on <= value.ends_on, {
  message: "The end date must be on or after the start date.",
  path: ["ends_on"],
});

export const leaveSelfRequestSchema = z.object({
  leave_type: leaveType,
  starts_on: date,
  ends_on: date,
  reason: z.string().trim().min(1).max(1000),
}).strict().refine((value) => value.starts_on <= value.ends_on, {
  message: "The end date must be on or after the start date.",
  path: ["ends_on"],
});

export const leaveWorkflowListSchema = z.object({
  status: leaveStatus.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const leaveCalendarSchema = z.object({
  from: date,
  to: date,
}).strict().refine((value) => {
  const from = Date.parse(`${value.from}T00:00:00Z`);
  const to = Date.parse(`${value.to}T00:00:00Z`);
  return from <= to && to - from <= 62 * 24 * 60 * 60 * 1000;
}, { message: "Choose a date range of up to 63 days.", path: ["to"] });

export const leaveCancellationSchema = z.object({
  reason: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const leaveDecisionSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  decision_note: z.string().trim().max(1000).nullable().optional(),
}).strict();

const leavePolicyFields = {
  code: leaveType,
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  accrual_mode: z.enum(["none", "manual", "monthly", "annual"]),
  accrual_amount: z.coerce.number().finite().min(0).max(500),
  prorate_partial_periods: z.boolean(),
  carry_forward_limit: z.number().finite().min(0).max(3650).nullable().optional(),
  carry_forward_expiry_months: z.number().int().min(1).max(60).nullable().optional(),
  encashment_timing: z.enum(["never", "year_end", "exit", "both"]).default("never"),
  encashment_limit: z.number().finite().min(0.01).max(3650).nullable().optional(),
  encashment_basis: z.enum(["basic", "basic_plus_da", "gross"]).nullable().optional(),
  employee_types: z.array(employmentType).max(4).default([]).transform(values=>[...new Set(values)]),
  grade_ids: z.array(uuid).max(500).default([]).transform(values=>[...new Set(values)]),
  location_ids: z.array(uuid).max(500).default([]).transform(values=>[...new Set(values)]),
};

export const leaveTypeCreateSchema = z.object(leavePolicyFields).strict().superRefine((value, context) => {
  const nonAccruing = value.accrual_mode === "none" || value.accrual_mode === "manual";
  if (nonAccruing && value.accrual_amount !== 0) {
    context.addIssue({
      code: "custom",
      message: "Set the accrual amount to 0 for manual or non-accruing leave.",
      path: ["accrual_amount"],
    });
  }
  if (!nonAccruing && value.accrual_amount <= 0) {
    context.addIssue({
      code: "custom",
      message: "Enter a positive amount for monthly or annual accrual.",
      path: ["accrual_amount"],
    });
  }
});

export const leaveTypeUpdateSchema = z.object({
  name: leavePolicyFields.name.optional(),
  description: leavePolicyFields.description,
  accrual_mode: leavePolicyFields.accrual_mode.optional(),
  accrual_amount: leavePolicyFields.accrual_amount.optional(),
  prorate_partial_periods: leavePolicyFields.prorate_partial_periods.optional(),
  carry_forward_limit: leavePolicyFields.carry_forward_limit,
  carry_forward_expiry_months: leavePolicyFields.carry_forward_expiry_months,
  encashment_timing: leavePolicyFields.encashment_timing.optional(),
  encashment_limit: leavePolicyFields.encashment_limit,
  encashment_basis: leavePolicyFields.encashment_basis,
  employee_types: leavePolicyFields.employee_types.optional(),
  grade_ids: leavePolicyFields.grade_ids.optional(),
  location_ids: leavePolicyFields.location_ids.optional(),
}).strict().superRefine((value, context) => {
  if (Object.keys(value).length === 0) {
    context.addIssue({ code: "custom", message: "Provide a leave policy change." });
  }
  if (value.accrual_mode === "none" || value.accrual_mode === "manual") {
    if (value.accrual_amount !== undefined && value.accrual_amount !== 0) {
      context.addIssue({
        code: "custom",
        message: "Set the accrual amount to 0 for manual or non-accruing leave.",
        path: ["accrual_amount"],
      });
    }
  } else if (value.accrual_mode && value.accrual_amount === undefined) {
    context.addIssue({
      code: "custom",
      message: "Provide an accrual amount when choosing monthly or annual accrual.",
      path: ["accrual_amount"],
    });
  } else if (value.accrual_amount !== undefined && value.accrual_amount <= 0) {
    context.addIssue({
      code: "custom",
      message: "Enter a positive amount for monthly or annual accrual.",
      path: ["accrual_amount"],
    });
  }
});

export const leaveTypesQuerySchema=z.object({
  employee_id:uuid.optional(),
}).strict();

export const leaveBalanceListSchema = z.object({ leave_type_id: uuid }).strict();
export const leaveBalanceSetupSchema = z.object({
  accrual_start_on: date,
  opening_balance: z.coerce.number().finite().min(-3650).max(3650),
}).strict();
export const leaveBalanceAdjustmentSchema = z.object({
  effective_on: date,
  amount: z.coerce.number().finite().min(-365).max(365).refine((value) => value !== 0),
  reason: z.string().trim().min(1).max(1000),
}).strict();

export type LeaveListQuery = z.infer<typeof leaveListSchema>;
export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;
export type LeaveDecisionInput = z.infer<typeof leaveDecisionSchema>;
export type LeaveSelfRequestInput = z.infer<typeof leaveSelfRequestSchema>;
export type LeaveWorkflowListQuery = z.infer<typeof leaveWorkflowListSchema>;
export type LeaveCalendarQuery = z.infer<typeof leaveCalendarSchema>;
export type LeaveCancellationInput = z.infer<typeof leaveCancellationSchema>;
export type LeaveTypeCreateInput = z.infer<typeof leaveTypeCreateSchema>;
export type LeaveTypeUpdateInput = z.infer<typeof leaveTypeUpdateSchema>;
export type LeaveTypesQuery = z.infer<typeof leaveTypesQuerySchema>;
export type LeaveBalanceListQuery = z.infer<typeof leaveBalanceListSchema>;
export type LeaveBalanceSetupInput = z.infer<typeof leaveBalanceSetupSchema>;
export type LeaveBalanceAdjustmentInput = z.infer<typeof leaveBalanceAdjustmentSchema>;
