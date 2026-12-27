import { z } from "zod";

export const referenceMasterKinds = ["countries","states","cities","banks","location_codes"] as const;
export type ReferenceMasterKind = typeof referenceMasterKinds[number];

export const referenceMasterQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(100).default(""),
  parent_id: z.string().uuid().optional(),
  status: z.enum(["all","active","inactive"]).default("all"),
}).strict();

const code = (max:number) => z.string().trim().min(2).max(max).regex(/^[A-Za-z0-9._/-]+$/).transform(value=>value.toUpperCase());
const label = z.string().trim().min(1).max(160);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const activeStatus = z.enum(["active","inactive"]).default("active");

export const referenceMasterRecordSchema = z.discriminatedUnion("kind",[
  z.object({kind:z.literal("countries"),code:code(12),name:label.max(120),status:activeStatus}),
  z.object({kind:z.literal("states"),code:code(24),name:label.max(120),country_id:z.string().uuid(),status:activeStatus}),
  z.object({kind:z.literal("cities"),code:code(32),name:label.max(120),state_id:z.string().uuid(),district:optionalText(120),pincode_prefix:z.string().trim().regex(/^[0-9]{1,6}$/).nullable().optional(),status:activeStatus}),
  z.object({kind:z.literal("banks"),code:code(32),name:label,ifsc_prefix:z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/).nullable().optional(),swift_code:z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,11}$/).nullable().optional(),advice_format:optionalText(80),status:activeStatus}),
  z.object({kind:z.literal("location_codes"),code:code(40),name:label.max(120),status:activeStatus}),
]);
export type ReferenceMasterRecordInput = z.infer<typeof referenceMasterRecordSchema>;

export const approvalWorkflowStepSchema = z.object({
  step: z.number().int().min(1).max(8),
  approver_type: z.enum(["reporting_manager","skip_level","hr_business_partner","department_head","role","user"]),
  approver_reference: z.string().trim().max(160).nullable().optional(),
  condition_field: z.enum(["always","days","amount","grade"]).default("always"),
  condition_operator: z.enum(["gt","gte","eq","lte","lt"]).nullable().optional(),
  condition_value: z.string().trim().max(80).nullable().optional(),
  remind_daily: z.boolean().optional(),
  auto_approve_no_reply: z.boolean().optional(),
}).superRefine((value,ctx)=>{
  if(["role","user"].includes(value.approver_type)&&!value.approver_reference?.trim())
    ctx.addIssue({code:"custom",path:["approver_reference"],message:"Enter the role or user reference."});
  if(value.condition_field!=="always"&&(!value.condition_operator||!value.condition_value))
    ctx.addIssue({code:"custom",path:["condition_value"],message:"Complete both condition operator and value."});
});

export const approvalWorkflowInputSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/).transform(value=>value.toUpperCase()),
  name: label,
  module_code: z.enum(["leave","attendance","on_duty","reimbursement","loan","resignation","transfer","payroll"]),
  description: optionalText(2000),
  steps: z.array(approvalWorkflowStepSchema).max(8),
  escalation_after_days: z.number().int().min(1).max(365).nullable().optional(),
  allow_delegation: z.boolean().default(false),
  auto_approve_when_no_match: z.boolean().default(false),
  status: z.enum(["draft","active","inactive"]).default("draft"),
}).superRefine((value,ctx)=>{
  const sorted=[...value.steps].sort((a,b)=>a.step-b.step);
  if(sorted.some((step,index)=>step.step!==index+1))
    ctx.addIssue({code:"custom",path:["steps"],message:"Approval steps must be numbered consecutively starting at 1."});
});
export type ApprovalWorkflowInput = z.infer<typeof approvalWorkflowInputSchema>;
