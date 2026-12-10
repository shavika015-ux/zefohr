import { z } from "zod";

const optionalUtm = z.record(z.string().max(100), z.string().max(500)).default({});

export const signupStartSchema = z.object({
  company_name: z.string().trim().min(2).max(160),
  owner_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().regex(/^\+?[\d\s()-]{8,24}$/),
  country: z.string().trim().length(2).default("IN"),
  company_size: z.string().trim().min(1).max(80),
  plan_interest: z.string().trim().max(80).optional(),
  utm: optionalUtm,
  lead_source: z.string().trim().min(1).max(100).default("website"),
  captcha_token: z.string().min(1).max(4096),
}).strict();

export const verifyOtpSchema = z.object({
  signup_request_id: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
}).strict();

export const resendOtpSchema = z.object({
  signup_request_id: z.string().uuid(),
}).strict();

export const selectPlanSchema = z.object({
  plan_code: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  billing_period: z.enum(["monthly", "annual"]).default("monthly"),
}).strict();

export type SignupStartInput = z.infer<typeof signupStartSchema>;
