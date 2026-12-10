import { z } from "zod";
import { masterCodeSchema, masterValidityFields, validateMasterValidity } from "../master-validity.js";

const text=(max:number,multiline=false)=>z.string().trim().max(max)
  .regex(multiline?/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/:/^[^\u0000-\u001f\u007f]*$/).nullable().optional();
const number=(integer=false)=>z.preprocess(
  value=>typeof value==="string"&&/^\d+(?:\.\d+)?$/.test(value)?Number(value):value,
  integer?z.number().finite().int().min(0).max(36500):z.number().finite().min(0).max(999999999999.99).multipleOf(0.01),
).nullable().optional();
const referenceFields={
  company_id:z.string().uuid().toLowerCase(),
  code:masterCodeSchema,
  name:z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]*$/).transform(value=>value.replace(/\s+/g," ")),
  description:text(2000,true),
  status:z.enum(["draft","active","inactive"]).default("draft"),
  ...masterValidityFields,
};
export const organisationReferenceSchema=z.object(referenceFields).strict().superRefine(validateMasterValidity);
export const gradeBandSchema=z.object({
  ...referenceFields,
  level:number(true),
  min_ctc:number(),max_ctc:number(),
  notice_period_days:number(true),probation_months:number(true),
  // An optional, unresolved reference until a real policy-group master is approved.
  // No entitlement, membership or financial rule is inferred from this text.
  leave_entitlement_group:text(120),
  travel_class:text(120),
  laptop_eligible:z.boolean().nullable().optional(),
  mediclaim_sum_insured:number(),
}).strict().superRefine((value,context)=>{
  validateMasterValidity(value,context);
  if(value.min_ctc!=null&&value.max_ctc!=null&&value.min_ctc>value.max_ctc)
    context.addIssue({code:"custom",path:["max_ctc"],message:"Maximum CTC must be at least minimum CTC."});
});
export const catalogueScopeSchema=z.object({company_id:z.string().uuid().toLowerCase()}).strict();
