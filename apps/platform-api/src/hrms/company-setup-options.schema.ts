import { z } from "zod";

export const companySetupOptionSchema = z.object({
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  sort_order: z.number().int().min(0).max(100_000).default(0),
  is_active: z.boolean().default(true),
}).strict();

export type CompanySetupOptionInput = z.infer<typeof companySetupOptionSchema>;
