import { useEffect, useRef, useState, type FormEvent } from "react";
import { CirclePlus } from "lucide-react";
import { api } from "../../../lib/api";
import { today } from "./state-levy-rates";
import "./state-levies.css";

export type BenefitType = "bonus" | "gratuity";
type Amount = string | number | null;
export type BenefitMaster = {
  id: string; master_type: string; code: string; name: string; description: string | null; state_code: string | null;
  effective_from: string | null; effective_to: string | null; status: "draft" | "active" | "inactive";
  /** For bonus: the monthly amount the bonus is worked out on, unless the minimum wage is higher. */
  wage_ceiling: Amount; eligibility_wage_ceiling: Amount; minimum_bonus_rate: Amount; maximum_bonus_rate: Amount;
  minimum_service_years: Amount; calculation_months_divisor: Amount; maximum_amount: Amount;
};
type Form = {
  from: string; to: string; status: BenefitMaster["status"];
  eligible: string; base: string; low: string; high: string; years: string; days: string; maximum: string;
};
const BASE = "/hrms/payroll/setup/masters";
export const benefitLabel: Record<BenefitType, string> = { bonus: "Statutory bonus", gratuity: "Gratuity" };
/** Central figures published for the labour codes. The user confirms them before saving. */
const STANDARD: Record<BenefitType, Partial<Form> & { note: string; source: string }> = {
  bonus: { from: "2025-11-21", eligible: "21000", base: "7000", low: "8.33", high: "20", source: "https://www.incorpx.io/blog/statutory-bonus-code-on-wages-due-date",
    note: "Central figures under the Code on Wages, from 21 Nov 2025. A state can notify its own, so check yours before saving." },
  gratuity: { from: "2025-11-21", years: "5", days: "26", maximum: "2000000", source: "https://casaurabhkhatri.com/analysis/gratuity-new-labour-codes-calculation-fixed-term-employees/",
    note: "Central figures under the Code on Social Security, from 21 Nov 2025. Check them before saving." },
};
const text = (value: Amount | undefined) => value == null || value === "" ? "" : String(Number(value));
export const rupees = (value: Amount | undefined) => `₹${Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const message = (problem: unknown, fallback: string) => problem instanceof Error ? problem.message : fallback;

export function benefitSummary(item: BenefitMaster) {
  const parts = item.master_type === "bonus" ? [
    item.eligibility_wage_ceiling != null && `Wages up to ${rupees(item.eligibility_wage_ceiling)}`,
    item.wage_ceiling != null && `worked out on ${rupees(item.wage_ceiling)}`,
    item.minimum_bonus_rate != null && item.maximum_bonus_rate != null && `${text(item.minimum_bonus_rate)}% to ${text(item.maximum_bonus_rate)}%`,
  ] : [
    item.minimum_service_years != null && `After ${text(item.minimum_service_years)} years`,
    item.calculation_months_divisor != null && `15 days' wages a year, ${text(item.calculation_months_divisor)}-day month`,
    item.maximum_amount != null && `up to ${rupees(item.maximum_amount)}`,
  ];
  return parts.filter(Boolean).join(" · ") || "Details not entered";
}

const formFrom = (item: BenefitMaster | null): Form => ({
  from: item?.effective_from?.slice(0, 10) ?? "", to: item?.effective_to?.slice(0, 10) ?? "", status: item?.status ?? "active",
  eligible: text(item?.eligibility_wage_ceiling), base: text(item?.wage_ceiling), low: text(item?.minimum_bonus_rate), high: text(item?.maximum_bonus_rate),
  years: text(item?.minimum_service_years), days: text(item?.calculation_months_divisor), maximum: text(item?.maximum_amount),
});

function problemWith(type: BenefitType, form: Form) {
  if (!form.from) return "Enter the date the rule applies from.";
  if (form.to && form.to < form.from) return "The end date must be on or after the start date.";
  if (form.status !== "active") return "";
  if (type === "bonus") {
    if (!(Number(form.eligible) > 0)) return "Enter the monthly wage up to which employees get a bonus.";
    if (!(Number(form.base) > 0)) return "Enter the monthly amount the bonus is worked out on.";
    if (!(Number(form.low) > 0) || Number(form.low) > 100) return "Enter a minimum rate between 0 and 100%.";
    if (!(Number(form.high) >= Number(form.low)) || Number(form.high) > 100) return "The maximum rate must be between the minimum rate and 100%.";
    return "";
  }
  if (!(Number(form.years) > 0)) return "Enter the years of service needed.";
  if (!(Number(form.days) > 0) || Number(form.days) > 31) return "Enter the days counted in a month, usually 26.";
  if (!(Number(form.maximum) > 0)) return "Enter the most that is paid to one employee.";
  return "";
}

function payloadFrom(type: BenefitType, form: Form, item: BenefitMaster | null) {
  const bonus = type === "bonus";
  return {
    master_type: type, code: item?.code ?? `${type}-${Date.now().toString(36)}`, name: item?.name ?? benefitLabel[type], description: item?.description ?? null,
    state_code: item?.state_code ?? null, regime: null, effective_from: form.from || null, effective_to: form.to || null, status: form.status,
    wage_ceiling: bonus ? form.base || null : null, employee_rate: null, employer_rate: null, epf_rate: null, eps_rate: null, standard_deduction: null,
    minimum_service_years: bonus ? null : form.years || null, calculation_months_divisor: bonus ? null : form.days || null,
    maximum_amount: bonus ? text(item?.maximum_amount) || null : form.maximum || null,
    eligibility_wage_ceiling: bonus ? form.eligible || null : null, minimum_bonus_rate: bonus ? form.low || null : null, maximum_bonus_rate: bonus ? form.high || null : null,
    annual_limit: null, requires_bank: null, contribution_months: null, slabs: [],
  };
}

export function BenefitRuleForm({ type, item, onClose, onSaved }: {
  type: BenefitType; item: BenefitMaster | null; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState<Form>(() => formFrom(item));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { note, source, ...figures } = STANDARD[type];
  const field = (key: keyof Form, label: string, hint?: string, step = "0.01") => <label>{label}
    <input type="number" min="0" step={step} value={form[key]} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} />{hint && <small>{hint}</small>}</label>;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const problem = problemWith(type, form);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    try {
      await api(item ? `${BASE}/${type}/${item.id}` : `${BASE}/${type}`, { method: item ? "PUT" : "POST", body: JSON.stringify(payloadFrom(type, form, item)) });
      await onSaved();
    } catch (failure) { setError(message(failure, "Could not save this rule.")); setBusy(false); }
  };
  return <form className="sl-form" noValidate aria-label={`${benefitLabel[type]} rule`} onSubmit={(event) => void save(event)}>
    {!item && <div className="sl-standard"><button type="button" className="secondary-button" onClick={() => { setForm((current) => ({ ...current, ...figures })); setError(""); }}>Fill standard figures</button>
      <p className="sl-note">{note} <a href={source} target="_blank" rel="noreferrer">Source</a></p></div>}
    <div className="sl-grid">
      {type === "bonus" ? <>
        {field("eligible", "Paid to wages up to (₹ a month)")}
        {field("base", "Worked out on (₹ a month)", "Or the minimum wage, if higher")}
        {field("low", "Minimum rate (%)", undefined, "0.0001")}{field("high", "Maximum rate (%)", undefined, "0.0001")}
      </> : <>
        {field("years", "Years of service needed")}
        {field("days", "Days counted in a month", "15 of these days are paid for each year")}
        {field("maximum", "Most paid to one employee (₹)")}
      </>}
    </div>
    <div className="sl-grid">
      <label>Effective from<input type="date" value={form.from} onChange={(event) => setForm((current) => ({ ...current, from: event.target.value }))} /></label>
      <label>Effective to<input type="date" min={form.from || undefined} value={form.to} onChange={(event) => setForm((current) => ({ ...current, to: event.target.value }))} /><small>Blank until it changes</small></label>
      <label>Status<select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as Form["status"] }))}><option value="active">Active</option><option value="draft">Draft</option><option value="inactive">Inactive</option></select></label>
    </div>
    {error && <p className="sl-alert" role="alert">{error}</p>}
    <div className="sl-actions"><button type="submit" className="primary-button" disabled={busy}>{busy ? "Saving…" : item ? "Save changes" : "Save rule"}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button></div>
  </form>;
}

/** The bonus or gratuity rules, opened inside company setup. */
export function BenefitRulePanel({ type, onDone }: { type: BenefitType; onDone: () => void }) {
  const [items, setItems] = useState<BenefitMaster[] | null>(null);
  const [open, setOpen] = useState<{ item: BenefitMaster | null } | null>(null);
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const load = async () => {
    try { const result = await api<{ items: BenefitMaster[] }>(`${BASE}/${type}`); setItems(result.items); setError(""); return result.items; }
    catch (problem) { setError(message(problem, "Could not load the rules.")); return null; }
  };
  useEffect(() => {
    let live = true;
    void load().then((loaded) => {
      if (!live) return;
      if (loaded && !loaded.length) setOpen({ item: null });
      panel.current?.scrollIntoView({ block: "start" });
    });
    return () => { live = false; };
  }, []);
  const deactivate = async (item: BenefitMaster) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`${BASE}/${type}/${item.id}`, { method: "PUT", body: JSON.stringify({ ...payloadFrom(type, formFrom(item), item), status: "inactive" }) });
      setConfirming(""); setNotice("Rule deactivated. Its history is kept."); await load();
    } catch (problem) { setError(message(problem, "Could not deactivate this rule.")); } finally { setBusy(false); }
  };
  return <div className="sl-panel" ref={panel} style={{ scrollMarginTop: 70 }}>
    <div className="sl-head"><h4>{benefitLabel[type]} rules</h4>
      <div>{!open && <button type="button" className="secondary-button" onClick={() => { setOpen({ item: null }); setNotice(""); }}><CirclePlus size={13} />Add rule</button>}
        <button type="button" className="secondary-button" onClick={onDone}>Done</button></div></div>
    {error && <p className="sl-alert" role="alert">{error}</p>}
    {notice && <p className="sl-alert is-ok" role="status">{notice}</p>}
    {open && <BenefitRuleForm key={open.item?.id ?? "new"} type={type} item={open.item} onClose={() => setOpen(null)}
      onSaved={async () => { setOpen(null); setNotice("Rule saved."); await load(); }} />}
    {items === null ? !error && <p className="sl-note">Loading rules…</p> : !items.length ? !open && <p className="sl-note">No rules yet.</p>
      : <ul className="sl-list">{items.map((item) => <li key={item.id} className={item.status === "inactive" ? "is-off" : ""}>
        <div><strong>{item.name}</strong><span className={`sl-badge ${item.status === "active" ? "is-active" : ""}`}>{item.status !== "active" ? item.status
          : (item.effective_from ?? "").slice(0, 10) > today() ? "Upcoming" : item.effective_to && item.effective_to.slice(0, 10) < today() ? "Ended" : "In force"}</span>
          <p>{benefitSummary(item)}</p><p>From {item.effective_from?.slice(0, 10) ?? "no date"}{item.effective_to ? ` to ${item.effective_to.slice(0, 10)}` : ""}</p></div>
        <div className="sl-actions">{confirming === item.id ? <><button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirming("")}>Keep</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void deactivate(item)}>Confirm deactivation</button></>
          : <><button type="button" className="secondary-button" disabled={busy || Boolean(open)} onClick={() => { setOpen({ item }); setNotice(""); }}>Edit</button>
            {item.status === "active" && <button type="button" className="secondary-button" disabled={busy || Boolean(open)} onClick={() => setConfirming(item.id)}>Deactivate</button>}</>}</div>
      </li>)}</ul>}
  </div>;
}

/** One year's bonus. The wage that counts is limited to the rule's amount or the minimum wage, whichever is higher. */
export function bonusEstimate(rule: BenefitMaster, input: { wage: number; minimumWage: number; months: number; rate: number; onActualWages: boolean }) {
  const eligible = input.wage <= Number(rule.eligibility_wage_ceiling);
  const base = input.onActualWages ? input.wage : Math.min(input.wage, Math.max(Number(rule.wage_ceiling), input.minimumWage));
  const yearly = (rate: number) => eligible ? base * input.months * rate / 100 : 0;
  return { eligible, base, bonus: yearly(input.rate), maximum: yearly(Number(rule.maximum_bonus_rate)) };
}

/** 15 days' wages for each year; a last part-year above six months counts as a full one. */
export function gratuityEstimate(rule: BenefitMaster, input: { wage: number; years: number; months: number; fixedTerm: boolean }) {
  const counted = input.years + (input.months > 6 ? 1 : 0);
  const needed = input.fixedTerm ? 1 : Number(rule.minimum_service_years);
  const eligible = input.years >= needed;
  const full = input.wage * 15 / Number(rule.calculation_months_divisor) * counted;
  return { eligible, needed, counted, amount: eligible ? Math.min(full, Number(rule.maximum_amount)) : 0, capped: eligible && full > Number(rule.maximum_amount) };
}
