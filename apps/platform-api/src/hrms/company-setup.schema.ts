import { z } from "zod";

export const setupSteps = [
  "details", "tax", "locations", "pay-cycle", "components", "pf", "esi",
  "pt-lwf", "minimum-wages", "bonus-gratuity", "portal", "employees", "ytd-import",
] as const;

const scalar = z.union([z.string().max(1000), z.number().finite(), z.boolean(), z.null()]);
const row = z.record(z.string().max(80), scalar);
const value = z.union([scalar, z.array(z.string().max(120)).max(100), z.array(row).max(200), z.record(z.string().max(80), row)]);
// Personal government identifiers must never be kept in this plain settings store.
const forbidden = /(^|_)(pan|aadhaar|tan)($|_)/i;
const dataSchema = z.object({ data: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,80}$/), value) }).strict();

export function parseSetupStep(step: string) {
  return (setupSteps as readonly string[]).includes(step) ? step : null;
}

export function parseSetupData(body: unknown) {
  const parsed = dataSchema.safeParse(body);
  if (!parsed.success) return null;
  const { data } = parsed.data;
  if (Object.keys(data).some((key) => forbidden.test(key)) || JSON.stringify(data).length > 60_000) return null;
  return data;
}
