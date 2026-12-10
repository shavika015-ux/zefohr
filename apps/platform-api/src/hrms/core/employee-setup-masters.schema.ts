import { z } from "zod";
import { masterCodeSchema, masterValidityFields, validateMasterValidity } from "../master-validity.js";

const optionalText=(max:number)=>z.string().trim().max(max).nullable().optional();
const employeeTypes=["full_time","part_time","contractor","intern"] as const;

export const employeeLookupSchema=z.object({
  code:masterCodeSchema,
  name:z.string().trim().min(1).max(160).transform(value=>value.replace(/\s+/g," ")),
  description:optionalText(2000),
  category:optionalText(120),
  status:z.enum(["draft","active","inactive"]).default("draft"),
  ...masterValidityFields,
}).strict().superRefine(validateMasterValidity);

const documentTypeCodes=z.preprocess((value)=>{
  if(typeof value==="string")return value.split(/[,\n;]/).map(item=>item.trim()).filter(Boolean);
  return value;
},z.array(masterCodeSchema).max(50).default([])).transform(codes=>[...new Set(codes)]);

export const documentChecklistSchema=z.object({
  code:masterCodeSchema,
  name:z.string().trim().min(1).max(160).transform(value=>value.replace(/\s+/g," ")),
  description:optionalText(2000),
  employee_category_id:z.string().uuid().nullable().optional(),
  employee_type:z.enum(employeeTypes).nullable().optional(),
  document_type_codes:documentTypeCodes,
  status:z.enum(["draft","active","inactive"]).default("draft"),
  ...masterValidityFields,
}).strict().superRefine((value,context)=>{
  validateMasterValidity(value,context);
  if(value.status==="active"&&!value.document_type_codes.length)
    context.addIssue({code:"custom",path:["document_type_codes"],message:"An active checklist must include at least one document type."});
});

export type DocumentChecklistInput=z.infer<typeof documentChecklistSchema>;
