import { z } from "zod";

export const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254)
    .refine((value) => value.includes("@")
      ? z.string().email().max(254).safeParse(value).success
      : /^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(value)).optional(),
  email: z.string().email().max(254).optional(),
  password: z.string().min(1).max(128),
}).strict().refine((value) => Boolean(value.identifier || value.email) &&
  !(value.identifier && value.email), {
  message: "Provide exactly one sign-in identifier.",
});

export const passwordSetupSchema = z.object({
  token: z.string().min(32).max(200),
  password: z.string().min(12).max(128),
}).strict();

export const portalOtpStartSchema = z.object({
  email: z.string().email().max(254),
}).strict();

export const portalOtpVerifySchema = z.object({
  email: z.string().email().max(254),
  code: z.string().regex(/^\d{6}$/),
}).strict();

export const passwordSetupResendSchema = z.object({
  email: z.string().email().max(254),
}).strict();
