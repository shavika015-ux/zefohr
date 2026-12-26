import { z } from "zod";

const date = z.string().date();
export const minimumWageRateSchema = z.object({
  state_id: z.string().uuid(),
  zone_name: z.string().trim().min(1).max(120),
  skill_option_id: z.string().uuid(),
  basic_rate: z.string().trim().regex(/^\d{1,10}(?:\.\d{1,2})?$/),
  vda_rate: z.string().trim().regex(/^\d{1,10}(?:\.\d{1,2})?$/),
  effective_from: date,
  effective_to: date.nullable(),
  status: z.enum(["draft", "active", "inactive"]).default("draft"),
  is_verified: z.boolean().default(false),
  source_reference: z.string().trim().max(500).nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.effective_to && value.effective_to < value.effective_from)
    context.addIssue({ code: "custom", path: ["effective_to"], message: "End date must not precede start date." });
  if (value.status === "active" && (!value.is_verified || !value.source_reference?.trim()))
    context.addIssue({ code: "custom", path: ["source_reference"], message: "Active rates need a verified source reference." });
});

export const minimumWageRateLookupSchema = z.object({
  state_id: z.string().uuid(),
  zone_name: z.string().trim().min(1).max(120),
  skill_option_id: z.string().uuid(),
  date,
}).strict();

export type MinimumWageRateInput = z.infer<typeof minimumWageRateSchema>;
