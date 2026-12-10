import { z } from "zod";

const stage = z.enum(["applied", "screening", "interview", "offer", "hired", "rejected", "withdrawn"]);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const candidateListSchema = z.object({
  stage: stage.optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

export const candidateCreateSchema = z.object({
  full_name: z.string().trim().min(1).max(160),
  email: z.string().trim().email().max(254).nullable().optional(),
  phone: optionalText(40),
  position_title: z.string().trim().min(1).max(120),
  source: optionalText(100),
  stage: stage.default("applied"),
  applied_on: z.string().date().optional(),
  notes: optionalText(2000),
}).strict();

export const candidateUpdateSchema = candidateCreateSchema.partial().strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

export type CandidateList = z.infer<typeof candidateListSchema>;
export type CandidateCreate = z.infer<typeof candidateCreateSchema>;
export type CandidateUpdate = z.infer<typeof candidateUpdateSchema>;
