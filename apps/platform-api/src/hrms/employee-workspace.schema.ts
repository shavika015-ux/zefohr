import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
/** Blank text clears the value. */
const optional = (max: number) => z.string().trim().max(max).nullable().transform((value) => value || null);

export const profileExtrasSchema = z.object({
  about_me: optional(2000).optional(),
  tags: z.array(text(40)).max(20).transform((tags) => {
    const seen = new Set<string>();
    return tags.filter((tag) => !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()));
  }).optional(),
  seating_location: optional(120).optional(),
  phone_extension: z.string().trim().regex(/^\d{0,10}$/).nullable().transform((value) => value || null).optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export const postListSchema = z.object({ kind: z.enum(["post", "policy"]) }).strict();
export const postCreateSchema = z.object({ kind: z.enum(["post", "policy"]), title: text(160), body: text(10_000) }).strict();
export const projectCreateSchema = z.object({ name: text(120), is_billable: z.boolean().default(false) }).strict();
export const timeEntrySchema = z.object({
  project_id: z.string().uuid(), work_date: z.string().date(),
  minutes: z.number().int().min(1).max(1440), task: text(200), is_billable: z.boolean(),
}).strict();
export const timesheetSubmitSchema = z.object({
  week_start: z.string().date().refine((value) => new Date(`${value}T00:00:00Z`).getUTCDay() === 1),
}).strict();
export const timesheetListSchema = z.object({ status: z.enum(["submitted", "approved", "rejected"]) }).strict();
export const timesheetDecisionSchema = z.object({
  status: z.enum(["approved", "rejected"]), comment: optional(1000).optional(),
}).strict();
export const openingCreateSchema = z.object({
  title: text(120), department: optional(120).optional(), location: optional(120).optional(),
  employment_type: z.enum(["full_time", "part_time", "contractor", "intern"]).default("full_time"),
  description: optional(4000).optional(),
}).strict();
export const openingSavedSchema = z.object({ saved: z.boolean() }).strict();
export const referralSchema = z.object({
  full_name: text(160), email: z.string().trim().email().max(254), phone: optional(40).optional(), notes: optional(2000).optional(),
}).strict();

export type ProfileExtras = z.infer<typeof profileExtrasSchema>;
export type PostCreate = z.infer<typeof postCreateSchema>;
export type ProjectCreate = z.infer<typeof projectCreateSchema>;
export type TimeEntry = z.infer<typeof timeEntrySchema>;
export type TimesheetDecision = z.infer<typeof timesheetDecisionSchema>;
export type OpeningCreate = z.infer<typeof openingCreateSchema>;
export type Referral = z.infer<typeof referralSchema>;
