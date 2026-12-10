import { z } from "zod";

const uuid = z.string().uuid();
const code = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._/-]{1,39}$/);
const label = z.string().trim().min(2).max(120);
const amount = z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/);
const rate = z.string().trim().regex(/^\d{1,3}(?:\.\d{1,4})?$/)
  .refine(value => Number(value) <= 100, "Rates cannot exceed 100%.");
const nullableAmount = amount.nullable();
const nullableRate = rate.nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

function validDate(value: string | null) {
  if (value === null) return true;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const payrollPeriodSchema = z.object({
  pay_group_id: uuid,
  period_code: code,
  name: label,
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cutoff_date: date,
  status: z.enum(["active", "inactive"]),
}).strict().superRefine((value, context) => {
  if (!validDate(value.period_start) || !validDate(value.period_end) || !validDate(value.cutoff_date)) {
    context.addIssue({ code: "custom", path: ["period_start"], message: "Enter valid calendar dates." });
  }
  if (value.period_end < value.period_start) {
    context.addIssue({ code: "custom", path: ["period_end"], message: "Period end must be on or after period start." });
  }
});

export const payrollConfigurationTypes = [
  "professional_tax", "lwf", "income_tax", "gratuity", "bonus",
  "loan_advance", "payment_mode", "tax_declaration",
] as const;
export const payrollConfigurationTypeSchema = z.enum(payrollConfigurationTypes);
export type PayrollConfigurationType = typeof payrollConfigurationTypes[number];

const slabSchema = z.object({
  range_from: amount,
  range_to: nullableAmount,
  fixed_amount: nullableAmount,
  rate_percent: nullableRate,
}).strict().superRefine((slab, context) => {
  if (slab.range_to !== null && Number(slab.range_to) < Number(slab.range_from)) {
    context.addIssue({ code: "custom", path: ["range_to"], message: "The upper bound cannot be below the lower bound." });
  }
  if (slab.fixed_amount === null && slab.rate_percent === null) {
    context.addIssue({ code: "custom", path: ["fixed_amount"], message: "Enter a fixed amount or percentage for each slab." });
  }
});

export const payrollConfigurationMasterSchema = z.object({
  master_type: payrollConfigurationTypeSchema,
  code,
  name: label,
  description: z.string().trim().max(1000).nullable(),
  state_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,16}$/).nullable(),
  regime: z.enum(["old", "new"]).nullable(),
  effective_from: date,
  effective_to: date,
  status: z.enum(["draft", "active", "inactive"]),
  wage_ceiling: nullableAmount,
  employee_rate: nullableRate,
  employer_rate: nullableRate,
  epf_rate: nullableRate,
  eps_rate: nullableRate,
  standard_deduction: nullableAmount,
  minimum_service_years: z.string().trim().regex(/^\d{1,3}(?:\.\d{1,2})?$/).nullable(),
  calculation_months_divisor: z.string().trim().regex(/^\d{1,3}(?:\.\d{1,3})?$/).nullable(),
  maximum_amount: nullableAmount,
  eligibility_wage_ceiling: nullableAmount,
  minimum_bonus_rate: nullableRate,
  maximum_bonus_rate: nullableRate,
  annual_limit: nullableAmount,
  requires_bank: z.boolean().nullable(),
  contribution_months: z.array(z.number().int().min(1).max(12)).max(12).nullable(),
  slabs: z.array(slabSchema).max(100),
}).strict().superRefine((value, context) => {
  if (value.effective_from && !validDate(value.effective_from)) {
    context.addIssue({ code: "custom", path: ["effective_from"], message: "Enter a valid effective-from date." });
  }
  if (value.effective_to && !validDate(value.effective_to)) {
    context.addIssue({ code: "custom", path: ["effective_to"], message: "Enter a valid effective-to date." });
  }
  if (value.effective_from && value.effective_to && value.effective_to < value.effective_from) {
    context.addIssue({ code: "custom", path: ["effective_to"], message: "Effective-to date must be on or after effective-from." });
  }
  if (new Set(value.contribution_months ?? []).size !== (value.contribution_months ?? []).length) {
    context.addIssue({ code: "custom", path: ["contribution_months"], message: "Choose each contribution month only once." });
  }
  for (let index = 1; index < value.slabs.length; index++) {
    const previous = value.slabs[index - 1]!;
    const current = value.slabs[index]!;
    if (previous.range_to === null || Number(current.range_from) <= Number(previous.range_to)) {
      context.addIssue({
        code: "custom",
        path: ["slabs", index, "range_from"],
        message: "Slab ranges must increase without overlapping, and an open-ended range must be last.",
      });
    }
  }
  if (value.master_type === "professional_tax" && value.slabs.some(slab => slab.fixed_amount === null || slab.rate_percent !== null)) {
    context.addIssue({ code: "custom", path: ["slabs"], message: "Professional Tax slabs need a fixed amount only." });
  }
  if (value.master_type === "income_tax" && value.slabs.some(slab => slab.rate_percent === null || slab.fixed_amount !== null)) {
    context.addIssue({ code: "custom", path: ["slabs"], message: "Income-tax slabs need a percentage rate only." });
  }
  if (value.status !== "active") return;

  const requireValue = (field: keyof typeof value, message: string) => {
    if (value[field] === null || value[field] === "") {
      context.addIssue({ code: "custom", path: [field], message });
    }
  };
  if (value.master_type === "professional_tax") {
    requireValue("state_code", "Choose a state for an active Professional Tax rule.");
    requireValue("effective_from", "Enter the effective-from date.");
    if (!value.slabs.length) context.addIssue({ code: "custom", path: ["slabs"], message: "Add at least one Professional Tax slab before activating." });
  } else if (value.master_type === "lwf") {
    requireValue("state_code", "Choose a state for an active LWF rule.");
    requireValue("effective_from", "Enter the effective-from date.");
    if (value.employee_rate === null && value.employer_rate === null && !value.contribution_months?.length) {
      context.addIssue({ code: "custom", path: ["employee_rate"], message: "Enter contribution details before activating." });
    }
  } else if (value.master_type === "income_tax") {
    requireValue("regime", "Choose the old or new tax regime.");
    requireValue("effective_from", "Enter the effective-from date.");
    if (!value.slabs.length) context.addIssue({ code: "custom", path: ["slabs"], message: "Add at least one income-tax slab before activating." });
  } else if (value.master_type === "gratuity") {
    requireValue("minimum_service_years", "Enter the configured service threshold.");
    requireValue("calculation_months_divisor", "Enter the configured calculation divisor.");
  } else if (value.master_type === "bonus") {
    requireValue("eligibility_wage_ceiling", "Enter the configured eligibility wage ceiling.");
    requireValue("minimum_bonus_rate", "Enter the configured minimum rate.");
    requireValue("maximum_bonus_rate", "Enter the configured maximum rate.");
  }
});

export const payrollConfigurationListSchema = z.object({
  master_type: payrollConfigurationTypeSchema,
}).strict();

export type PayrollPeriodInput = z.infer<typeof payrollPeriodSchema>;
export type PayrollConfigurationMasterInput = z.infer<typeof payrollConfigurationMasterSchema>;
