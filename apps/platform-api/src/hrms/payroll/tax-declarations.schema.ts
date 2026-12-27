import { z } from "zod";

export const taxDeclarationSaveSchema = z.object({
  financial_year: z.string().regex(/^\d{4}-\d{2}$/),
  regime: z.enum(["old", "new"]),
  sections: z.array(z.object({
    code: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9._/-]+$/),
    amount: z.string().trim().regex(/^\d{1,9}(?:\.\d{1,2})?$/),
    note: z.string().trim().max(500).nullable().optional(),
  })).max(60),
  employee_note: z.string().trim().max(1000).nullable().optional(),
  submit: z.boolean().default(false),
}).superRefine((value, context) => {
  const [start, end] = value.financial_year.split("-").map(Number);
  if (!Number.isInteger(start) || Number(end) !== (start + 1) % 100) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["financial_year"],
      message: "Use a valid financial year, such as 2026-27.",
    });
  }
  const codes = value.sections.map((section) => section.code);
  if (new Set(codes).size !== codes.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["sections"],
      message: "Each tax declaration section can be entered only once.",
    });
  }
  // The new regime allows hardly any deductions, so choosing it is a complete declaration.
  if (value.submit && value.regime === "old" && value.sections.length === 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["sections"],
      message: "Enter at least one amount before submitting under the old regime.",
    });
  }
});

export const taxDeclarationReviewSchema = z.object({
  status: z.enum(["approved", "needs_changes"]),
  reviewer_note: z.string().trim().max(1000).nullable().optional(),
});

export type TaxDeclarationSaveInput = z.infer<typeof taxDeclarationSaveSchema>;
export type TaxDeclarationReviewInput = z.infer<typeof taxDeclarationReviewSchema>;
