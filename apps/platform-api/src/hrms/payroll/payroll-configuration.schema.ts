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
  gender: z.enum(["male", "female"]).nullable().optional(),
  special_amount: nullableAmount.optional(),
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
  employee_amount: nullableAmount.optional(),
  employer_amount: nullableAmount.optional(),
  employee_maximum: nullableAmount.optional(),
  employer_maximum: nullableAmount.optional(),
  wage_period: z.enum(["monthly", "half_yearly"]).nullable().optional(),
  special_month: z.number().int().min(1).max(12).nullable().optional(),
  locality: z.string().trim().min(1).max(80).nullable().optional(),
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
  // A slab without a gender applies to everyone, so it is checked against both lists.
  const overlapping = new Set<number>();
  for (const gender of ["male", "female"]) {
    let previous: (typeof value.slabs)[number] | null = null;
    value.slabs.forEach((current, index) => {
      if (current.gender && current.gender !== gender) return;
      if (previous && (previous.range_to === null || Number(current.range_from) <= Number(previous.range_to))) overlapping.add(index);
      previous = current;
    });
  }
  for (const index of overlapping) {
    context.addIssue({
      code: "custom",
      path: ["slabs", index, "range_from"],
      message: "Slab ranges must increase without overlapping, and an open-ended range must be last.",
    });
  }
  if (value.master_type !== "professional_tax" && value.slabs.some(slab => slab.gender || slab.special_amount != null)) {
    context.addIssue({ code: "custom", path: ["slabs"], message: "Only Professional Tax slabs can differ by gender or month." });
  }
  if (value.slabs.some(slab => slab.special_amount != null) && !value.special_month) {
    context.addIssue({ code: "custom", path: ["special_month"], message: "Choose the month that has a different amount." });
  }
  for (const side of ["employee", "employer"] as const) {
    if (value[`${side}_amount`] != null && value[`${side}_rate`] != null) {
      context.addIssue({ code: "custom", path: [`${side}_amount`], message: `Enter either an amount or a percentage for the ${side}, not both.` });
    }
  }
  if (value.master_type === "professional_tax" && value.slabs.some(slab => slab.fixed_amount === null || slab.rate_percent !== null)) {
    context.addIssue({ code: "custom", path: ["slabs"], message: "Professional Tax slabs need a fixed amount only." });
  }
  if (value.master_type === "income_tax" && value.slabs.some(slab => slab.rate_percent === null || slab.fixed_amount !== null)) {
    context.addIssue({ code: "custom", path: ["slabs"], message: "Income-tax slabs need a percentage rate only." });
  }
  if (value.minimum_bonus_rate !== null && value.maximum_bonus_rate !== null && Number(value.maximum_bonus_rate) < Number(value.minimum_bonus_rate)) {
    context.addIssue({ code: "custom", path: ["maximum_bonus_rate"], message: "The maximum bonus rate cannot be below the minimum." });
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
    if (value.employee_rate === null && value.employer_rate === null && value.employee_amount == null && value.employer_amount == null) {
      context.addIssue({ code: "custom", path: ["employee_amount"], message: "Enter the employee and employer contribution before activating." });
    }
    if (!value.contribution_months?.length) {
      context.addIssue({ code: "custom", path: ["contribution_months"], message: "Choose the months in which the contribution is deducted." });
    }
  } else if (value.master_type === "income_tax") {
    requireValue("regime", "Choose the old or new tax regime.");
    requireValue("effective_from", "Enter the effective-from date.");
    if (!value.slabs.length) context.addIssue({ code: "custom", path: ["slabs"], message: "Add at least one income-tax slab before activating." });
  } else if (value.master_type === "gratuity") {
    requireValue("effective_from", "Enter the effective-from date.");
    requireValue("minimum_service_years", "Enter the configured service threshold.");
    requireValue("calculation_months_divisor", "Enter the configured calculation divisor.");
    if (value.calculation_months_divisor !== null && !(Number(value.calculation_months_divisor) > 0)) {
      context.addIssue({ code: "custom", path: ["calculation_months_divisor"], message: "The days counted in a month must be above zero." });
    }
  } else if (value.master_type === "bonus") {
    requireValue("effective_from", "Enter the effective-from date.");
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
