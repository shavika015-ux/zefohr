import { z } from "zod";
import { masterCodeSchema, masterValidityFields, validateMasterValidity } from "../master-validity.js";

// Reuse the reference shape, not its refinement, then validate the complete extended object.
export const costCenterSchema = z.object({
  company_id: z.string().uuid().toLowerCase(),
  code: masterCodeSchema,
  name: z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]*$/)
    .transform(value => value.replace(/\s+/g, " ")),
  description: z.string().trim().max(2000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/).nullable().optional(),
  status: z.enum(["draft", "active", "inactive"]).default("draft"),
  ...masterValidityFields,
  department_id: z.string().uuid().toLowerCase(),
  owner_id: z.string().uuid().toLowerCase().nullable().optional(),
  budget_code: z.string().trim().max(80).regex(/^[^\u0000-\u001f\u007f]*$/).nullable().optional(),
  gl_code: z.string().trim().max(80).regex(/^[^\u0000-\u001f\u007f]*$/).nullable().optional(),
}).strict().superRefine(validateMasterValidity);
