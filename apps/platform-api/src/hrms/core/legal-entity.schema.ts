import { z } from "zod";
import { masterCodeSchema, masterValidityFields, validateMasterValidity } from "../master-validity.js";

const text = (max: number) => z.string().trim().min(1).max(max)
  .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/, "Remove unsupported control characters.")
  .nullable().optional();
const identifier = (pattern: RegExp) =>
  z.string().trim().toUpperCase().regex(pattern).nullable().optional();

export const legalEntityCodeSchema = masterCodeSchema;

const timezone = z.string().trim().min(1).max(80).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Choose a valid IANA time zone.").nullable().optional();

/**
 * Complete merged state, not a PATCH schema. Future mutation handlers must merge
 * updates with the saved state, then validate before writing.
 */
export const legalEntitySchema = z.object({
  code: legalEntityCodeSchema,
  legal_name: text(200),
  trade_name: text(200),
  cin: identifier(/^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/),
  pan: identifier(/^[A-Z]{5}[0-9]{4}[A-Z]$/),
  tan: identifier(/^[A-Z]{4}[0-9]{5}[A-Z]$/),
  gstin: identifier(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/),
  pf_establishment_code: text(60),
  esi_code: text(60),
  registered_address: text(1000),
  registered_country_code: identifier(/^[A-Z]{2}$/),
  website: text(200),
  organization_type: text(80),
  contact_person: text(120),
  contact_number: z.string().trim().regex(/^[0-9+() .-]{5,30}$/, "Enter a valid contact number.").nullable().optional(),
  contact_email: z.string().trim().max(254).email("Enter a valid contact email.").nullable().optional(),
  address_line1: text(1000),
  address_line2: text(200),
  city: text(100),
  state: text(120),
  postal_code: text(12),
  logo_object_key: z.string().min(1).max(1024)
    .regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/)
    .refine((value) => !/(^|\/)\.\.?(\/|$)/.test(value), "Invalid storage object key.")
    .nullable().optional(),
  financial_year_start_month: z.number().int().min(1).max(12).nullable().optional(),
  currency_code: identifier(/^[A-Z]{3}$/),
  date_format: z.enum(["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MMM-YYYY"]).nullable().optional(),
  timezone,
  legal_details_confirmed: z.boolean().default(false),
  status: z.enum(["draft", "active", "inactive"]).default("draft"),
  ...masterValidityFields,
}).strict().superRefine((value, context) => {
  validateMasterValidity(value,context);
  if (value.status !== "active") return;
  const required = [
    "legal_name", "registered_address", "registered_country_code",
    "financial_year_start_month", "currency_code", "date_format", "timezone",
    "legal_details_confirmed",
  ] as const;
  for (const field of required) {
    if (!value[field]) {
      context.addIssue({ code: "custom", path: [field], message: "Required before legal-entity activation." });
    }
  }
  if (value.registered_country_code === "IN" && !value.pan) {
    context.addIssue({ code: "custom", path: ["pan"], message: "PAN is required before activating an Indian legal entity." });
  }
});

export type LegalEntity = z.infer<typeof legalEntitySchema>;
