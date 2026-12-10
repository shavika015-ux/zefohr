import { z } from "zod";

export const paymentQuerySchema = z.object({
  status: z.enum(["created", "pending", "success", "failed", "refunded"]).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

export const paymentExportSchema = paymentQuerySchema.omit({ cursor: true, limit: true });
