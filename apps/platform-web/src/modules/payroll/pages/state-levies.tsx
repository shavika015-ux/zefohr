import { useEffect, useRef, useState, type FormEvent } from "react";
import { CirclePlus, X } from "lucide-react";
import { api } from "../../../lib/api";
import {
  RATE_SOURCES, lwfStandard, ptStandard, stateCode, stateName, stateOptions, today, type LevyType,
} from "./state-levy-rates";
import "./state-levies.css";

type Amount = string | number | null;
type ApiSlab = { range_from: string | number; range_to: Amount; fixed_amount: Amount; rate_percent: Amount; gender?: "male" | "female" | null; special_amount?: Amount };
export type LevyMaster = {
  id: string; master_type: string; code: string; name: string; description: string | null; state_code: string | null; locality?: string | null;
  effective_from: string | null; effective_to: string | null; status: "draft" | "active" | "inactive"; wage_ceiling: Amount;
  employee_rate: Amount; employer_rate: Amount; employee_amount?: Amount; employer_amount?: Amount; employee_maximum?: Amount; employer_maximum?: Amount;
  wage_period?: "monthly" | "half_yearly" | null; special_month?: number | null; contribution_months: number[] | null; slabs: ApiSlab[];
};
type Slab = { up_to: string; amount: string; special: string };
type Share = { basis: "amount" | "rate"; value: string; maximum: string };
type Form = {
  state: string; locality: string; from: string; to: string; status: LevyMaster["status"]; period: "monthly" | "half_yearly"; specialMonth: number;
  split: boolean; men: Slab[]; women: Slab[]; employee: Share; employer: Share; months: number[]; wageLimit: string;
};
const BASE = "/hrms/payroll/setup/masters";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Article 276 of the Constitution limits Professional Tax to this much per person a year. */
const PT_YEARLY_LIMIT = 2500;
export const levyLabel: Record<LevyType, string> = { professional_tax: "Professional Tax", lwf: "Labour Welfare Fund" };
const text = (value: Amount | undefined) => value == null || value === "" ? "" : String(Number(value));
const rupees = (value: Amount | undefined) => `₹${Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const message = (problem: unknown, fallback: string) => problem instanceof Error ? problem.message : fallback;
const firstSlab = (): Slab[] => [{ up_to: "", amount: "", special: "" }];
const emptyShare = (): Share => ({ basis: "amount", value: "", maximum: "" });

export function levySummary(item: LevyMaster) {
  if (item.master_type === "lwf") {
    const share = (side: "employee" | "employer") => item[`${side}_rate`] != null
      ? `${text(item[`${side}_rate`])}%${item[`${side}_maximum`] != null ? ` up to ${rupees(item[`${side}_maximum`])}` : ""}`
      : item[`${side}_amount`] != null ? rupees(item[`${side}_amount`]) : "not set";
    const months = item.contribution_months ?? [];
    return `Employee ${share("employee")} · Employer ${share("employer")} · ${months.length === 12 ? "every month" : months.map((month) => MONTHS[month - 1]).join(", ") || "no months"}`;
  }
  const top = Math.max(0, ...item.slabs.map((slab) => Number(slab.fixed_amount ?? 0)));
  return `${item.slabs.length} slab${item.slabs.length === 1 ? "" : "s"} · up to ${rupees(top)} ${item.wage_period === "half_yearly" ? "a half-year" : "a month"}${item.slabs.some((slab) => slab.gender) ? " · separate for women" : ""}`;
}

function formFrom(item: LevyMaster | null, state: string): Form {
  const slabs = (keep: (slab: ApiSlab) => boolean) => (item?.slabs ?? []).filter(keep).map((slab) => ({ up_to: text(slab.range_to), amount: text(slab.fixed_amount), special: text(slab.special_amount) }));
  const women = slabs((slab) => slab.gender === "female"), men = slabs((slab) => slab.gender !== "female");
  const share = (side: "employee" | "employer"): Share => item?.[`${side}_rate`] != null
    ? { basis: "rate", value: text(item[`${side}_rate`]), maximum: text(item[`${side}_maximum`]) }
    : { basis: "amount", value: text(item?.[`${side}_amount`]), maximum: "" };
  return {
    state: item ? stateCode(item.state_code) : state ? stateCode(state) : "", locality: item?.locality ?? "",
    from: item?.effective_from?.slice(0, 10) ?? "", to: item?.effective_to?.slice(0, 10) ?? "", status: item?.status ?? "active",
    period: item?.wage_period ?? "monthly", specialMonth: item?.special_month ?? 0, split: women.length > 0,
    men: men.length ? men : firstSlab(), women: women.length ? women : firstSlab(),
    employee: item ? share("employee") : emptyShare(), employer: item ? share("employer") : emptyShare(),
    months: item?.contribution_months ?? [], wageLimit: text(item?.wage_ceiling),
  };
}

function withStandard(type: LevyType, form: Form): Form {
  if (type === "lwf") {
    const rate = lwfStandard(form.state);
    if (!rate || rate === "none") return form;
    const share = (side: typeof rate.employee): Share => ({ basis: side.rate ? "rate" : "amount", value: side.rate ?? side.amount ?? "", maximum: side.maximum ?? "" });
    return { ...form, from: rate.from, to: "", months: rate.months, wageLimit: rate.wageLimit ?? "", employee: share(rate.employee), employer: share(rate.employer) };
  }
  const rate = ptStandard(form.state);
  if (!rate || rate === "none") return form;
  const fill = (slabs?: Array<{ up_to: string; amount: string; special?: string }>) => slabs?.map((slab) => ({ ...slab, special: slab.special ?? "" })) ?? firstSlab();
  return { ...form, from: rate.from, to: "", locality: rate.locality ?? "", period: rate.period, specialMonth: rate.specialMonth ?? 0,
    split: Boolean(rate.women), men: fill(rate.men ?? rate.everyone), women: fill(rate.women) };
}

/** Returns what stops this rule from being saved, or an empty string. */
function problemWith(type: LevyType, form: Form) {
  if (!form.state) return "Choose a state.";
  if (form.to && form.to < form.from) return "The end date must be on or after the start date.";
  if (type === "lwf") {
    for (const [name, share] of [["employee", form.employee], ["employer", form.employer]] as const) {
      if (share.value === "" || !(Number(share.value) >= 0)) return `Enter the ${name} contribution. Use 0 if there is none.`;
      if (share.basis === "rate" && Number(share.value) > 100) return `The ${name} percentage cannot be more than 100.`;
    }
    return form.months.length ? "" : "Choose the months in which the contribution is deducted.";
  }
  for (const [name, slabs] of form.split ? [["men", form.men], ["women", form.women]] as const : [["everyone", form.men]] as const) {
    let above = 0;
    for (const [index, slab] of slabs.entries()) {
      const last = index === slabs.length - 1;
      if (slab.amount === "" || !(Number(slab.amount) >= 0)) return `Enter the tax for slab ${index + 1} (${name}). Use 0 if nothing is due.`;
      if (last && slab.up_to) return `Leave "Up to" blank on the last slab (${name}), so higher salaries are covered.`;
      if (!last && !(Number(slab.up_to) > above)) return `Slab ${index + 1} (${name}) must end above ${rupees(above)}.`;
      above = Number(slab.up_to);
      const amount = Number(slab.amount), special = form.specialMonth && slab.special !== "" ? Number(slab.special) : amount;
      const yearly = form.period === "half_yearly" ? amount * 2 : amount * 11 + special;
      if (yearly > PT_YEARLY_LIMIT) return `Slab ${index + 1} (${name}) comes to ${rupees(yearly)} a year. Professional Tax cannot be more than ${rupees(PT_YEARLY_LIMIT)} a year.`;
    }
  }
  return "";
}

function payloadFrom(type: LevyType, form: Form, item: LevyMaster | null) {
  const slabs = (list: Slab[], gender: "male" | "female" | null) => list.map((slab, index) => ({
    range_from: index ? (Number(list[index - 1]!.up_to) + 0.01).toFixed(2) : "0", range_to: slab.up_to || null, fixed_amount: slab.amount, rate_percent: null,
    gender, special_amount: form.specialMonth && slab.special !== "" ? slab.special : null,
  }));
  const share = (side: "employee" | "employer") => ({
    [`${side}_amount`]: type === "lwf" && form[side].basis === "amount" ? form[side].value : null,
    [`${side}_rate`]: type === "lwf" && form[side].basis === "rate" ? form[side].value : null,
    [`${side}_maximum`]: type === "lwf" && form[side].basis === "rate" ? form[side].maximum || null : null,
  });
  return {
    master_type: type, code: item?.code ?? `${type === "lwf" ? "lwf" : "pt"}-${form.state.toLowerCase()}-${Date.now().toString(36)}`,
    name: `${stateName(form.state)}${form.locality.trim() ? ` (${form.locality.trim()})` : ""} ${levyLabel[type]}`, description: item?.description ?? null,
    state_code: form.state, locality: type === "professional_tax" ? form.locality.trim() || null : null, regime: null,
    effective_from: form.from || null, effective_to: form.to || null, status: form.status,
    wage_ceiling: type === "lwf" ? form.wageLimit || null : null, ...share("employee"), ...share("employer"), epf_rate: null, eps_rate: null,
    standard_deduction: null, minimum_service_years: null, calculation_months_divisor: null, maximum_amount: null, eligibility_wage_ceiling: null,
    minimum_bonus_rate: null, maximum_bonus_rate: null, annual_limit: null, requires_bank: null,
    contribution_months: type === "lwf" ? [...form.months].sort((a, b) => a - b) : null,
    wage_period: type === "professional_tax" ? form.period : null, special_month: type === "professional_tax" ? form.specialMonth || null : null,
    slabs: type === "lwf" ? [] : form.split ? [...slabs(form.men, "male"), ...slabs(form.women, "female")] : slabs(form.men, null),
  };
}

function SlabList({ title, slabs, half, specialMonth, onChange }: { title: string; slabs: Slab[]; half: boolean; specialMonth: number; onChange: (slabs: Slab[]) => void }) {
  const set = (index: number, patch: Partial<Slab>) => onChange(slabs.map((slab, position) => position === index ? { ...slab, ...patch } : slab));
  return <div className="sl-slabs" role="group" aria-label={title}>
    <h5>{title}</h5>
    {slabs.map((slab, index) => {
      const last = index === slabs.length - 1, above = index ? rupees(slabs[index - 1]!.up_to) : "";
      return <div className="sl-slab" key={index} style={{ "--fields": specialMonth ? 3 : 2 } as React.CSSProperties}>
        <span>{above ? `Above ${above}` : "From ₹0"}</span>
        <label className="sl-field">Up to (₹)<input type="number" min="0" step="0.01" value={slab.up_to} placeholder={last ? "No limit" : ""} onChange={(event) => set(index, { up_to: event.target.value })} /></label>
        <label className="sl-field">{half ? "Tax a half-year (₹)" : "Tax a month (₹)"}<input type="number" min="0" step="0.01" value={slab.amount} onChange={(event) => set(index, { amount: event.target.value })} /></label>
        {specialMonth > 0 && <label className="sl-field">In {MONTHS[specialMonth - 1]} (₹)<input type="number" min="0" step="0.01" value={slab.special} placeholder="Same" onChange={(event) => set(index, { special: event.target.value })} /></label>}
        <button type="button" aria-label={`Remove slab ${index + 1}`} disabled={slabs.length === 1} onClick={() => onChange(slabs.filter((_, position) => position !== index))}><X size={13} /></button>
      </div>;
    })}
    <div><button type="button" className="secondary-button" onClick={() => onChange([...slabs, { up_to: "", amount: "", special: "" }])}><CirclePlus size={13} />Add slab</button></div>
  </div>;
}

function ShareFields({ name, share, onChange }: { name: "Employee" | "Employer"; share: Share; onChange: (share: Share) => void }) {
  return <>
    <label>{name} pays<select value={share.basis} onChange={(event) => onChange({ ...share, basis: event.target.value as Share["basis"], value: "", maximum: "" })}>
      <option value="amount">A fixed amount</option><option value="rate">A percentage of wages</option></select></label>
    <label>{name} {share.basis === "rate" ? "share (%)" : "amount (₹)"}<input type="number" min="0" step={share.basis === "rate" ? "0.0001" : "0.01"} value={share.value} onChange={(event) => onChange({ ...share, value: event.target.value })} /></label>
    {share.basis === "rate" && <label>{name} maximum (₹)<input type="number" min="0" step="0.01" value={share.maximum} placeholder="No maximum" onChange={(event) => onChange({ ...share, maximum: event.target.value })} /></label>}
  </>;
}

export function StateLevyForm({ type, item, state = "", onClose, onSaved }: {
  type: LevyType; item: LevyMaster | null; state?: string; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState<Form>(() => formFrom(item, state));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Form>) => setForm((current) => ({ ...current, ...patch }));
  const rate = form.state ? type === "lwf" ? lwfStandard(form.state) : ptStandard(form.state) : undefined;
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
  return <form className="sl-form" aria-label={`${levyLabel[type]} rule`} onSubmit={(event) => void save(event)}>
    <div className="sl-grid">
      <label>State<select required value={form.state} onChange={(event) => set({ state: event.target.value })}>
        <option value="">Choose a state</option>
        {form.state && !stateOptions.some(([code]) => code === form.state) && <option value={form.state}>{form.state} · saved value</option>}
        {stateOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
      {type === "professional_tax" && <label>City or local body<input maxLength={80} value={form.locality} placeholder="Whole state" onChange={(event) => set({ locality: event.target.value })} /></label>}
      <label>Effective from<input required type="date" value={form.from} onChange={(event) => set({ from: event.target.value })} /></label>
      <label>Effective to<input type="date" min={form.from || undefined} value={form.to} onChange={(event) => set({ to: event.target.value })} /></label>
      <label>Status<select value={form.status} onChange={(event) => set({ status: event.target.value as Form["status"] })}><option value="active">Active</option><option value="draft">Draft</option><option value="inactive">Inactive</option></select></label>
    </div>
    {rate === "none" ? <p className="sl-note">{stateName(form.state)} does not levy {levyLabel[type]} according to published lists. Choose “Not levied” for this state in company setup instead.</p>
      : rate && !item ? <div className="sl-standard"><button type="button" className="secondary-button" onClick={() => { setForm((current) => withStandard(type, current)); setError(""); }}>Fill standard rates</button>
        <p className="sl-note">{rate.note} <a href={RATE_SOURCES[type]} target="_blank" rel="noreferrer">Source</a></p></div>
        : form.state && !item && <p className="sl-note">No standard rates are held for {stateName(form.state)}. Enter them from the state's notification.</p>}
    {type === "professional_tax" ? <>
      <div className="sl-grid">
        <label>Salary counted<select value={form.period} onChange={(event) => set({ period: event.target.value as Form["period"], ...(event.target.value === "half_yearly" ? { specialMonth: 0 } : {}) })}><option value="monthly">Monthly salary</option><option value="half_yearly">Half-yearly income</option></select></label>
        {form.period === "monthly" && <label>Month with a different amount<select value={form.specialMonth} onChange={(event) => set({ specialMonth: Number(event.target.value) })}><option value={0}>None</option>{MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}</select></label>}
      </div>
      <label className="sl-check"><input type="checkbox" checked={form.split} onChange={(event) => set({ split: event.target.checked })} />Different slabs for women</label>
      <SlabList title={form.split ? "Men" : "Everyone"} slabs={form.men} half={form.period === "half_yearly"} specialMonth={form.specialMonth} onChange={(men) => set({ men })} />
      {form.split && <SlabList title="Women" slabs={form.women} half={form.period === "half_yearly"} specialMonth={form.specialMonth} onChange={(women) => set({ women })} />}
    </> : <>
      <div className="sl-grid"><ShareFields name="Employee" share={form.employee} onChange={(employee) => set({ employee })} /></div>
      <div className="sl-grid"><ShareFields name="Employer" share={form.employer} onChange={(employer) => set({ employer })} />
        <label>Monthly wage limit (₹)<input type="number" min="0" step="0.01" value={form.wageLimit} placeholder="No limit" onChange={(event) => set({ wageLimit: event.target.value })} /></label></div>
      <fieldset className="sl-months"><legend>Deducted in</legend>{MONTHS.map((name, index) => <button type="button" key={name} aria-pressed={form.months.includes(index + 1)}
        onClick={() => set({ months: form.months.includes(index + 1) ? form.months.filter((month) => month !== index + 1) : [...form.months, index + 1] })}>{name}</button>)}</fieldset>
    </>}
    {error && <p className="sl-alert" role="alert">{error}</p>}
    <div className="sl-actions"><button type="submit" className="primary-button" disabled={busy}>{busy ? "Saving…" : item ? "Save changes" : "Save rule"}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button></div>
  </form>;
}

/** The rules of one levy, opened inside company setup for the state that was clicked. */
export function StateLevyPanel({ type, state, onDone }: { type: LevyType; state: string; onDone: () => void }) {
  const [items, setItems] = useState<LevyMaster[] | null>(null);
  const [open, setOpen] = useState<{ item: LevyMaster | null } | null>(null);
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const load = async () => {
    try { const result = await api<{ items: LevyMaster[] }>(`${BASE}/${type}`); setItems(result.items); setError(""); return result.items; }
    catch (problem) { setError(message(problem, "Could not load the rules.")); return null; }
  };
  useEffect(() => {
    let live = true;
    void load().then((loaded) => {
      if (!live) return;
      if (loaded && state && !loaded.some((item) => stateCode(item.state_code) === stateCode(state))) setOpen({ item: null });
      panel.current?.scrollIntoView({ block: "start" });
    });
    return () => { live = false; };
  }, []);
  const shown = (items ?? []).filter((item) => !state || stateCode(item.state_code) === stateCode(state));
  const deactivate = async (item: LevyMaster) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`${BASE}/${type}/${item.id}`, { method: "PUT", body: JSON.stringify({ ...payloadFrom(type, formFrom(item, ""), item), status: "inactive" }) });
      setConfirming(""); setNotice("Rule deactivated. Its history is kept."); await load();
    } catch (problem) { setError(message(problem, "Could not deactivate this rule.")); } finally { setBusy(false); }
  };
  return <div className="sl-panel" ref={panel} style={{ scrollMarginTop: 70 }}>
    <div className="sl-head"><h4>{levyLabel[type]}{state ? ` · ${stateName(state)}` : ""}</h4>
      <div>{!open && <button type="button" className="secondary-button" onClick={() => { setOpen({ item: null }); setNotice(""); }}><CirclePlus size={13} />Add rule</button>}
        <button type="button" className="secondary-button" onClick={onDone}>Done</button></div></div>
    {error && <p className="sl-alert" role="alert">{error}</p>}
    {notice && <p className="sl-alert is-ok" role="status">{notice}</p>}
    {open && <StateLevyForm key={open.item?.id ?? "new"} type={type} item={open.item} state={state} onClose={() => setOpen(null)}
      onSaved={async () => { setOpen(null); setNotice("Rule saved."); await load(); }} />}
    {items === null ? !error && <p className="sl-note">Loading rules…</p> : !shown.length ? !open && <p className="sl-note">No rules yet.</p>
      : <ul className="sl-list">{shown.map((item) => <li key={item.id} className={item.status === "inactive" ? "is-off" : ""}>
        <div><strong>{item.name}</strong><span className={`sl-badge ${item.status === "active" ? "is-active" : ""}`}>{item.status === "active" && item.effective_from && item.effective_from.slice(0, 10) > today() ? "Upcoming" : item.status}</span>
          <p>{levySummary(item)}</p><p>From {item.effective_from?.slice(0, 10) ?? "no date"}{item.effective_to ? ` to ${item.effective_to.slice(0, 10)}` : ""}</p></div>
        <div className="sl-actions">{confirming === item.id ? <><button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirming("")}>Keep</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void deactivate(item)}>Confirm deactivation</button></>
          : <><button type="button" className="secondary-button" disabled={busy || Boolean(open)} onClick={() => { setOpen({ item }); setNotice(""); }}>Edit</button>
            {item.status === "active" && <button type="button" className="secondary-button" disabled={busy || Boolean(open)} onClick={() => setConfirming(item.id)}>Deactivate</button>}</>}</div>
      </li>)}</ul>}
  </div>;
}
