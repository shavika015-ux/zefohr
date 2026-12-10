import { z } from "zod";
import { masterCodeSchema, masterValidityFields, validateMasterValidity } from "../master-validity.js";

const supportedEmployeeTypes = ["full_time", "part_time", "contractor", "intern"];
const supportedDocumentFormats = ["pdf", "jpg", "jpeg", "png"];

function listField(value: string) {
  const normalized = value
    .split(/[,\n;]/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(normalized)].join(",");
}

export const documentTypeSchema = z.object({
  code: masterCodeSchema,
  name: z.string().trim().min(1).max(160)
    .regex(/^[^\u0000-\u001f\u007f]*$/)
    .transform((value) => value.replace(/\s+/g, " ")),
  description: z.string().trim().max(2000).nullable().optional(),
  mandatory: z.boolean().default(false),
  expiry_applicable: z.boolean().default(false),
  // Empty means the type applies to every employee type.
  applicable_employee_types: z.preprocess(
    (value) => value == null ? "" : value,
    z.string().trim().max(200).default(""),
  )
    .transform(listField)
    .refine((value) => value.split(",").filter(Boolean).every((item) => supportedEmployeeTypes.includes(item)),
      "Use full_time, part_time, contractor or intern."),
  max_size_mb: z.preprocess(
    (value) => value == null || value === "" ? 10 : typeof value === "string" ? Number(value) : value,
    z.number().int().min(1).max(10),
  ),
  allowed_formats: z.preprocess(
    (value) => typeof value === "string" && value.trim() ? value : "pdf,jpg,jpeg,png",
    z.string().trim().min(1).max(100).default("pdf,jpg,jpeg,png"),
  )
    .transform(listField)
    .refine((value) => value.length > 0 && value.split(",").every((item) => supportedDocumentFormats.includes(item)),
      "Use PDF, JPG, JPEG or PNG formats."),
  status: z.enum(["draft", "active", "inactive"]).default("active"),
  ...masterValidityFields,
}).strict().superRefine(validateMasterValidity);
