/** The choices of company setup step 11 that employee self-service follows. */
type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export type PortalRules = {
  portal_enabled: boolean;
  leave_attendance: boolean;
  profile_changes: boolean;
  show_payslips: boolean;
  default_regime: "old" | "new";
  opens: "immediately" | "april_first";
  closes_on: string | null;
  proof_until: string | null;
  regime_change_until: string | null;
  lock_after_proof: boolean;
  ask_rent_proof: boolean;
};

const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
const shown = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const todayInIndia = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function parsePortalRules(data: Record<string, unknown>): PortalRules {
  return {
    portal_enabled: data.portal_enabled !== false,
    leave_attendance: data.leave_attendance !== false,
    profile_changes: data.profile_changes !== false,
    show_payslips: data.show_payslips !== false,
    default_regime: data.default_regime_code === "old_regime" ? "old" : "new",
    opens: data.declaration_opens_code === "april_first" ? "april_first" : "immediately",
    closes_on: day(data.declaration_closes),
    proof_until: day(data.proof_submission),
    regime_change_until: day(data.regime_change_until),
    lock_after_proof: data.lock_after_proof === true,
    ask_rent_proof: data.rent_receipts === true,
  };
}

/** A workspace that has not saved the step yet has no limits. */
export async function loadPortalRules(client: Client, tenantId: string): Promise<PortalRules> {
  const ready = await client.query("SELECT to_regclass('public.core_company_setup_settings') IS NOT NULL AS ready");
  if (ready.rows[0]?.ready !== true) return parsePortalRules({});
  const saved = await client.query(
    "SELECT data FROM core_company_setup_settings WHERE tenant_id=$1 AND step_key='portal'", [tenantId]);
  return parsePortalRules((saved.rows[0]?.data ?? {}) as Record<string, unknown>);
}

export function currentFinancialYear(today = todayInIndia()) {
  const start = Number(today.slice(0, 4)) - (today.slice(5) < "04-01" ? 1 : 0);
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/**
 * What an employee may still do for one financial year. A date counts only for the year it
 * falls in, so last year's dates never close the new year. Payroll can always return a declaration.
 */
export function declarationAccess(rules: PortalRules, year: string, status: string | null, today = todayInIndia()) {
  const start = Number(year.slice(0, 4)), from = `${start}-04-01`, to = `${start + 1}-03-31`;
  const inYear = (value: string | null) => value && value >= from && value <= to ? value : null;
  const closes = inYear(rules.closes_on), proof = inYear(rules.proof_until), regime = inYear(rules.regime_change_until);
  const returned = status === "needs_changes";
  const ended = today > to ? `The year ${year} has ended.` : "";
  const early = rules.opens === "april_first" && today < from ? `Declarations for ${year} open on ${shown(from)}.` : "";
  const locked = rules.lock_after_proof && proof && today > proof ? `Declarations were locked after ${shown(proof)}, the last day for proofs.` : "";
  const closed = closes && today > closes ? `Declarations closed on ${shown(closes)}.` : "";
  const proofReason = returned ? "" : early || ended || locked;
  const reason = returned ? "" : proofReason || closed;
  return {
    financial_year: year,
    can_declare: !reason && (!status || status === "draft" || returned),
    reason: reason || null,
    can_add_proof: Boolean(status) && !proofReason,
    regime_locked: Boolean(regime && today > regime),
    closes_on: closes, proof_until: proof, regime_change_until: regime,
  };
}
