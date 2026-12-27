import { z } from "zod";

const uuid = z.string().uuid();
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const money = z.string().trim().regex(/^\d{1,9}(?:\.\d{1,2})?$/);
const runStatus = z.enum(["draft", "pending_review", "changes_requested", "approved", "locked", "reversed"]);
const code = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/);
const name = z.string().trim().min(2).max(100);
const description = z.string().trim().max(500).nullable().optional();
const salaryAmount=z.string().trim().regex(/^\d{1,12}(?:\.\d{1,2})?$/);
const salaryPercent=z.string().trim().regex(/^\d{1,4}(?:\.\d{1,4})?$/);
const componentPercentage=z.string().trim().regex(/^\d{1,3}(?:\.\d{1,4})?$/,"Enter a percentage with up to 4 decimal places.")
  .refine(value=>Number(value)>0&&Number(value)<=100,"Enter a percentage above 0 and up to 100.");
const employmentType=z.enum(["full_time","part_time","contractor","intern"]);
const dateValue=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const effectiveDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value)=>{
  const parsed=new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
},"Enter a valid calendar date.");
const contributionRate=z.string().trim().regex(/^\d{1,3}(?:\.\d{1,4})?$/)
  .refine(value=>Number(value)<=100,"Contribution rates cannot exceed 100%.");
const taxExemptionSection=z.enum(["none","80c","80d","hra_rent","home_loan","nps","other"]);

const toPaise = (value: string) => {
  const [rupees, fraction = ""] = value.split(".");
  return BigInt(rupees) * 100n + BigInt(fraction.padEnd(2, "0"));
};

export const payrollRunListSchema = z.object({
  status: runStatus.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const payrollRunCreateSchema = z.object({ period }).strict();

export const payrollEntrySchema = z.object({
  employee_id: uuid,
  gross_amount: money,
  deductions_amount: money,
  note: z.string().trim().max(500).nullable().optional(),
}).strict().refine(
  (value) => toPaise(value.gross_amount) > 0n &&
    toPaise(value.deductions_amount) <= toPaise(value.gross_amount),
  {
    message: "Gross pay must be positive and deductions cannot exceed gross pay.",
    path: ["deductions_amount"],
  },
);
export const payrollEntryPreviewQuerySchema = z.object({
  employee_id: uuid,
}).strict();
export const payrollBatchProcessSchema = z.object({
  employee_ids:z.array(uuid).min(1).max(5000).refine(
    ids=>new Set(ids).size===ids.length,
    "Select each employee only once.",
  ),
}).strict();
export const employeePayrollAdjustmentSchema = z.object({
  employee_id:uuid,
  adjustment_type:z.enum(["advance_recovery","deduction"]),
  amount:money.refine(value=>toPaise(value)>0n,"Adjustment amount must be greater than zero."),
  description:z.string().trim().min(2).max(240),
}).strict();

export const payrollReviewSchema = z.object({
  decision: z.enum(["approve", "request_changes"]),
  note: z.string().trim().max(500).nullable().optional(),
}).strict().refine(
  (value) => value.decision !== "request_changes" || Boolean(value.note?.trim()),
  { message: "Add a note when requesting changes.", path: ["note"] },
);

export const payrollRunReversalSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  payment_not_sent_confirmed: z.literal(true),
}).strict();

export const payGroupCreateSchema = z.object({
  code,
  name,
  description,
  currency_code:z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  pay_frequency:z.enum(["monthly","weekly","biweekly","semi_monthly"]),
}).strict();
export const payGroupUpdateSchema = z.object({
  name:name.optional(),
  description,
  currency_code:z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  pay_frequency:z.enum(["monthly","weekly","biweekly","semi_monthly"]).optional(),
}).strict().refine((value)=>Object.keys(value).length>0,"Provide a pay group change.");
export const payComponentCreateSchema = z.object({
  code,
  name,
  name_on_payslip:z.string().trim().min(1).max(100).nullable().optional(),
  description,
  component_type:z.enum(["earning","deduction","employer_contribution","reimbursement"]),
  calculation_basis:z.enum(["manual","fixed_amount","percent_of_gross","formula"]),
  pay_frequency:z.enum(["monthly","weekly","biweekly","semi_monthly"]).nullable().optional(),
  amount_per_month:salaryAmount.nullable().optional(),
  percentage:componentPercentage.nullable().optional(),
  max_amount_per_month:salaryAmount.nullable().optional(),
  rounding_rule:z.enum(["nearest_rupee","round_up_rupee","round_down_rupee","exact_paise"]).nullable().optional(),
  effective_from:effectiveDate.nullable().optional(),
  taxable:z.boolean().nullable().optional(),
  pf_wage:z.boolean().nullable().optional(),
  esi_wage:z.boolean().nullable().optional(),
  prorate_by_paid_days:z.boolean().nullable().optional(),
  counts_for_overtime_rate:z.boolean().nullable().optional(),
  bonus_wage:z.boolean().nullable().optional(),
  gratuity_wage:z.boolean().nullable().optional(),
  counts_as_wages:z.boolean().nullable().optional(),
  tax_exemption_section:taxExemptionSection.nullable().optional(),
  show_on_payslip:z.boolean().optional(),
  is_active:z.boolean().optional(),
}).strict().superRefine((value,context)=>{
  const percent=value.calculation_basis==="percent_of_gross";
  if(percent&&!value.percentage)
    context.addIssue({code:"custom",message:"Enter the percentage of gross for this component.",path:["percentage"]});
  if(!percent&&value.percentage)
    context.addIssue({code:"custom",message:"A percentage applies only when the component is calculated as a percentage of gross.",path:["percentage"]});
});
export const payComponentUpdateSchema = z.object({
  name:name.optional(),
  name_on_payslip:z.string().trim().min(1).max(100).nullable().optional(),
  description,
  component_type:z.enum(["earning","deduction","employer_contribution","reimbursement"]).optional(),
  calculation_basis:z.enum(["manual","fixed_amount","percent_of_gross","formula"]).optional(),
  pay_frequency:z.enum(["monthly","weekly","biweekly","semi_monthly"]).nullable().optional(),
  amount_per_month:salaryAmount.nullable().optional(),
  percentage:componentPercentage.nullable().optional(),
  max_amount_per_month:salaryAmount.nullable().optional(),
  rounding_rule:z.enum(["nearest_rupee","round_up_rupee","round_down_rupee","exact_paise"]).nullable().optional(),
  effective_from:effectiveDate.nullable().optional(),
  taxable:z.boolean().nullable().optional(),
  pf_wage:z.boolean().nullable().optional(),
  esi_wage:z.boolean().nullable().optional(),
  prorate_by_paid_days:z.boolean().nullable().optional(),
  counts_for_overtime_rate:z.boolean().nullable().optional(),
  bonus_wage:z.boolean().nullable().optional(),
  gratuity_wage:z.boolean().nullable().optional(),
  counts_as_wages:z.boolean().nullable().optional(),
  tax_exemption_section:taxExemptionSection.nullable().optional(),
  show_on_payslip:z.boolean().optional(),
  is_active:z.boolean().optional(),
}).strict().refine((value)=>Object.keys(value).length>0,"Provide a pay component change.");

const salaryStructureLineSchema=z.object({
  pay_component_id:uuid,
  display_order:z.number().int().min(1).max(100),
  calculation_method:z.enum(["fixed_monthly","percent_of_ctc","formula"]),
  fixed_monthly_amount:salaryAmount.nullable().optional(),
  percent_of_ctc:salaryPercent.nullable().optional(),
  formula:z.string().trim().max(250).nullable().optional(),
}).strict().superRefine((line,context)=>{
  const fixed=line.fixed_monthly_amount??null;
  const percent=line.percent_of_ctc??null;
  const formula=line.formula?.trim()||null;
  if(line.calculation_method==="fixed_monthly"&&(fixed===null||percent!==null||formula!==null))
    context.addIssue({code:"custom",message:"Fixed monthly lines need only a monthly amount.",path:["fixed_monthly_amount"]});
  if(line.calculation_method==="percent_of_ctc"&&(percent===null||fixed!==null||formula!==null))
    context.addIssue({code:"custom",message:"Percentage lines need only a percentage of monthly CTC.",path:["percent_of_ctc"]});
  if(line.calculation_method==="formula"&&(formula===null||fixed!==null||percent!==null))
    context.addIssue({code:"custom",message:"Formula lines need only a formula.",path:["formula"]});
  if(fixed!==null&&Number(fixed)<0)
    context.addIssue({code:"custom",message:"Monthly amount cannot be negative.",path:["fixed_monthly_amount"]});
  if(percent!==null&&(Number(percent)<0||Number(percent)>1000))
    context.addIssue({code:"custom",message:"Percentage must be between 0 and 1000.",path:["percent_of_ctc"]});
});

export const salaryStructureCreateSchema=z.object({
  company_id:uuid,
  grade_id:uuid.nullable(),
  employment_type:employmentType.nullable().optional().default(null),
  code,
  name:z.string().trim().min(2).max(120),
  description:z.string().trim().max(1000).nullable(),
  currency_code:z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  status:z.enum(["draft","active","inactive"]),
  effective_from:dateValue,
  effective_to:dateValue,
  lines:z.array(salaryStructureLineSchema).max(60),
}).strict().superRefine((value,context)=>{
  if((value.grade_id===null)===(value.employment_type===null))
    context.addIssue({code:"custom",message:"Choose either a grade or an employee type for this salary structure.",path:["grade_id"]});
  if(value.status==="active"&&!value.lines.length)
    context.addIssue({code:"custom",message:"Add at least one component before activating a salary structure.",path:["lines"]});
  if(value.effective_from&&value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",message:"Effective-to date must not precede effective-from date.",path:["effective_to"]});
});

export const salaryStructureListSchema=z.object({company_id:uuid.optional()}).strict();
export const salaryStructureImportSchema=z.object({
  company_id:uuid,
  csv:z.string().min(1).max(450_000),
}).strict();
export const salaryStructurePreviewSchema=z.object({
  company_id:uuid,
  annual_ctc:salaryAmount,
  lines:z.array(salaryStructureLineSchema).max(60),
}).strict().refine(value=>Number(value.annual_ctc)>0,"Annual CTC must be greater than zero.");
export const employeePayStructureSchema=z.object({
  pay_group_id:uuid.nullable(),
  salary_structure_id:uuid.nullable(),
  annual_ctc:salaryAmount.nullable().optional(),
}).strict().refine(
  value=>value.annual_ctc===undefined||value.annual_ctc===null||Number(value.annual_ctc)>0,
  "Annual CTC must be greater than zero.",
);

export const statutoryContributionRuleSchema=z.object({
  contribution_type:z.enum(["pf","esi"]),
  wage_ceiling:salaryAmount.nullable(),
  employee_rate:contributionRate,
  employer_rate:contributionRate,
  epf_rate:contributionRate.nullable().optional(),
  eps_rate:contributionRate.nullable().optional(),
  effective_from:effectiveDate,
  effective_to:effectiveDate.nullable(),
}).strict().superRefine((value,context)=>{
  if(value.wage_ceiling!==null&&Number(value.wage_ceiling)<0)
    context.addIssue({code:"custom",message:"Wage ceiling cannot be negative.",path:["wage_ceiling"]});
  if(value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",message:"Effective-to date must not precede effective-from date.",path:["effective_to"]});
  if(value.contribution_type==="esi"&&(value.epf_rate!=null||value.eps_rate!=null))
    context.addIssue({code:"custom",message:"EPF and EPS rates apply only to PF rules.",path:["epf_rate"]});
});

export const statutoryContributionRuleListSchema=z.object({
  contribution_type:z.enum(["pf","esi"]).optional(),
}).strict();
export const statutoryContributionRuleEffectiveSchema=z.object({
  contribution_type:z.enum(["pf","esi"]),
  date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
    const parsed=new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
  },"Enter a valid calendar date."),
}).strict();

export type PayrollRunListQuery = z.infer<typeof payrollRunListSchema>;
export type PayrollRunCreate = z.infer<typeof payrollRunCreateSchema>;
export type PayrollEntryInput = z.infer<typeof payrollEntrySchema>;
export type PayrollEntryPreviewQuery = z.infer<typeof payrollEntryPreviewQuerySchema>;
export type PayrollBatchProcessInput = z.infer<typeof payrollBatchProcessSchema>;
export type EmployeePayrollAdjustmentInput = z.infer<typeof employeePayrollAdjustmentSchema>;
export type PayrollReviewInput = z.infer<typeof payrollReviewSchema>;
export type PayrollRunReversalInput = z.infer<typeof payrollRunReversalSchema>;
export type PayGroupCreate = z.infer<typeof payGroupCreateSchema>;
export type PayGroupUpdate = z.infer<typeof payGroupUpdateSchema>;
export type PayComponentCreate = z.infer<typeof payComponentCreateSchema>;
export type PayComponentUpdate = z.infer<typeof payComponentUpdateSchema>;
export type SalaryStructureCreate=z.infer<typeof salaryStructureCreateSchema>;
export type SalaryStructureImport=z.infer<typeof salaryStructureImportSchema>;
export type SalaryStructurePreview=z.infer<typeof salaryStructurePreviewSchema>;
export type EmployeePayStructureInput=z.infer<typeof employeePayStructureSchema>;
export type StatutoryContributionRule=z.infer<typeof statutoryContributionRuleSchema>;

export const moneyToPaise = toPaise;
export const paiseToMoney = (value: bigint) =>
  `${value / 100n}.${(value % 100n).toString().padStart(2, "0")}`;
