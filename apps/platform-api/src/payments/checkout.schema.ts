import { z } from "zod";

export const choosePlanSchema = z.object({
  plan_code: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  billing_period: z.enum(["monthly", "annual"]).default("monthly"),
}).strict();

export const createCheckoutSchema = choosePlanSchema.extend({
  employee_count: z.number().int().min(1).max(100_000),
});

export const confirmCheckoutSchema = z.object({
  payment_id: z.string().regex(/^(?:TEST-)?PAY-\d{4}-\d{6,}$/),
  provider_order_id: z.string().min(8).max(200),
  simulate_result: z.enum(["success", "failure"]),
}).strict();
