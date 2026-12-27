import { useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { api } from "../../lib/api";
import { masters, type MasterRecord } from "../../lib/masters";
import type { SetupSnapshot } from "../setup-journey";

export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;
export type Data = Record<string, Value | string[] | Row[] | Record<string, Row>>;
export type Settings = Record<string, Data>;
export type SetupOption = {
  id: string; master_key: string; code: string; name: string; description: string | null;
  sort_order: number; is_active: boolean; is_system: boolean;
};
export type Location = {
  id: string; name: string; city: string | null; state: string | null; address?: string | null;
  company_id?: string | null; minimum_wage_zone?: string | null; postal_code?: string | null; timezone?: string | null; holiday_calendar_id?: string | null;
  employee_count?: number | null; archived_at?: string | null;
};

export type StepContext = {
  number: number;
  group: string;
  snapshot: SetupSnapshot | null;
  settings: Settings;
  options: SetupOption[];
  company: MasterRecord | null;
  sensitive: { responsible_person_pan: boolean };
  sensitiveStorageReady: boolean;
  canEdit: boolean;
  firstName: string;
  /** Persist one step's choices; throws when the server rejects them. */
  save: (step: string, data: Data) => Promise<void>;
  updateCompany: (body: Record<string, unknown>) => Promise<void>;
  saveResponsiblePersonPan: (pan: string) => Promise<void>;
  reload: () => void;
  skip: () => void;
  next: () => void;
};

export const errorText = (problem: unknown) => problem instanceof Error ? problem.message : "Something went wrong. Please try again.";

export async function updateOrCreateCompany(company: MasterRecord | null, body: Record<string, unknown>) {
  return company ? masters.update("companies", company.id, body) : masters.create("companies", { code: "MAIN", ...body });
}

export async function listLocations() {
  const result = await api<{ items: Location[] }>("/hrms/core/locations?limit=100");
  return result.items.filter((item) => item.id && !item.archived_at);
}

/** Form values for one step: what was saved, falling back to the screen's starting choices. */
export function useForm(ctx: StepContext, step: string, defaults: Data = {}) {
  const [edits, setEdits] = useState<Data>({});
  const normalizedDefaults = Object.fromEntries(Object.entries(defaults).map(([key, value]) => {
    const options = ctx.options.filter((item) => item.master_key === `company-setup:${step}:${key}`);
    const resolve = (item: string) => options.find((option) => option.name === item || option.code === item)?.id ?? item;
    return [key, Array.isArray(value) ? value.map((item) => typeof item === "string" ? resolve(item) : item) :
      typeof value === "string" ? resolve(value) : value];
  })) as Data;
  const data: Data = { ...normalizedDefaults, ...ctx.settings[step], ...edits };
  const set = (key: string, value: Data[string]) => setEdits((current) => ({ ...current, [key]: value }));
  const str = (key: string) => String(data[key] ?? "");
  const on = (key: string) => data[key] === true;
  const optionList = (key: string) => ctx.options.filter((item) => item.master_key === `company-setup:${step}:${key}`);
  const matches = (key: string, label: string) => {
    const selected = str(key);
    return selected === label || optionList(key).some((item) => item.id === selected && item.name === label);
  };
  const selectedLabel = (key: string) => {
    const selected = str(key);
    return optionList(key).find((item) => item.id === selected)?.name ?? selected;
  };
  return { data, set, str, on, optionList, matches, selectedLabel, step };
}
export type Form = ReturnType<typeof useForm>;

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await work(); } catch (problem) { setError(errorText(problem)); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

export function Section({ letter, title, hint, badge, action, children }: {
  letter: string; title: string; hint?: string; badge?: string; action?: ReactNode; children: ReactNode;
}) {
  return <section className="cs-section" aria-label={title}>
    <header><i aria-hidden="true">{letter}</i><h3>{title}</h3>{hint && <small>· {hint}</small>}{badge && <span className="cs-tag">{badge}</span>}{action && <div className="cs-section-action">{action}</div>}</header>
    {children}
  </section>;
}

export function StepShell({ ctx, title, subtitle, onSave, busy, error, extra, last, showSkip = true, aside, children }: {
  ctx: StepContext; title: string; subtitle?: string; onSave: () => void; busy: boolean; error?: string;
  extra?: ReactNode; last?: boolean; showSkip?: boolean; aside?: ReactNode; children: ReactNode;
}) {
  return <section className="cs-step" aria-labelledby="cs-step-title">
    <div className="cs-step-head">
      <div>
        <span className="cs-eyebrow">{ctx.group} · {ctx.number} of 13</span>
        <h2 id="cs-step-title">{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="cs-step-actions">
        {extra}
        {showSkip && <button type="button" className="cs-button" onClick={ctx.skip}>Skip</button>}
        <button type="button" className="cs-button is-primary" disabled={busy || !ctx.canEdit} onClick={onSave}>
          {busy ? "Saving…" : last ? "Finish setup" : "Save and next"}<ArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
    {!ctx.canEdit && <p className="cs-note">Your role can view these settings but cannot change them.</p>}
    {error && <p className="cs-alert" role="alert">{error}</p>}
    <div className={aside ? "cs-with-aside" : undefined}>
      <div className="cs-sections">{children}</div>
      {aside && <div className="cs-aside">{aside}</div>}
    </div>
  </section>;
}

export function Text({ form, name, label, placeholder, type = "text", hint, wide }: {
  form: Form; name: string; label: string; placeholder?: string; type?: string; hint?: string; wide?: boolean;
}) {
  return <label className={`cs-field ${wide ? "is-wide" : ""}`}><span>{label}</span>
    <input type={type} value={form.str(name)} placeholder={placeholder} maxLength={1000} onChange={(event) => form.set(name, event.target.value)} />
    {hint && <small>{hint}</small>}
  </label>;
}

export function Select({ form, name, label, wide }: { form: Form; name: string; label: string; wide?: boolean }) {
  const value = form.str(name);
  const masterOptions = form.optionList(name);
  return <label className={`cs-field ${wide ? "is-wide" : ""}`}><span>{label}</span>
    <select value={value} onChange={(event) => form.set(name, event.target.value)}>
      {!masterOptions.some((option) => option.id === value) && <option value={value}>{value ? `${value} · saved value` : "Select"}</option>}
      {masterOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
    {!masterOptions.length && <small>There are no active options in the Company Setup master.</small>}
  </label>;
}

export function ReadOnly({ label, value }: { label: string; value: string }) {
  return <label className="cs-field"><span>{label}</span><input value={value} readOnly className="is-readonly" /></label>;
}

export function Checks({ form, items, columns = 2 }: { form: Form; items: Array<[string, string]>; columns?: 1 | 2 }) {
  return <div className={`cs-checks ${columns === 1 ? "is-single" : ""}`}>
    {items.map(([name, label]) => <label key={name}><input type="checkbox" checked={form.on(name)} onChange={(event) => form.set(name, event.target.checked)} /><span>{label}</span></label>)}
  </div>;
}

export function Radios({ form, name, label }: { form: Form; name: string; label: string }) {
  const masterOptions = form.optionList(name);
  return <fieldset className="cs-radios"><legend>{label}</legend>
    {!masterOptions.some((option) => option.id === form.str(name)) && form.str(name) && <label><input type="radio" name={name} checked readOnly /><span>{form.str(name)} · saved value</span></label>}
    {masterOptions.map((option) => <label key={option.id}><input type="radio" name={name} checked={form.str(name) === option.id} onChange={() => form.set(name, option.id)} /><span>{option.name}</span></label>)}
    {!masterOptions.length && !form.str(name) && <p className="cs-note">No active options are configured.</p>}
  </fieldset>;
}

export function ChoiceCards({ form, name, label }: { form: Form; name: string; label: string }) {
  const masterOptions = form.optionList(name);
  return <div className="cs-choice-cards" role="radiogroup" aria-label={label}>
    {!masterOptions.some((option) => option.id === form.str(name)) && form.str(name) && <label className="is-selected">
      <input type="radio" name={name} checked readOnly /><span><strong>{form.str(name)}</strong><small>Saved value not mapped to an active option</small></span>
    </label>}
    {masterOptions.map((option) => <label key={option.id} className={form.str(name) === option.id ? "is-selected" : ""}>
      <input type="radio" name={name} checked={form.str(name) === option.id} onChange={() => form.set(name, option.id)} />
      <span><strong>{option.name}</strong>{option.description && <small>{option.description}</small>}</span>
    </label>)}
    {!masterOptions.length && !form.str(name) && <p className="cs-note">No active options are configured.</p>}
  </div>;
}

export function Chips({ form, name }: { form: Form; name: string }) {
  const selected = (form.data[name] as string[] | undefined) ?? [];
  const masterOptions = form.optionList(name);
  return <div className="cs-chips">
    {selected.filter((id) => !masterOptions.some((option) => option.id === id)).map((legacy) =>
      <button type="button" key={legacy} aria-pressed onClick={() => form.set(name, selected.filter((item) => item !== legacy))}>✓ {legacy} · saved value</button>)}
    {masterOptions.map((option) => <button type="button" key={option.id} aria-pressed={selected.includes(option.id)}
      onClick={() => form.set(name, selected.includes(option.id) ? selected.filter((item) => item !== option.id) : [...selected, option.id])}>
      {selected.includes(option.id) ? "✓" : "+"} {option.name}
    </button>)}
    {!masterOptions.length && !selected.length && <p className="cs-note">No active options are configured.</p>}
  </div>;
}

export const SavedOnlyNote = () =>
  <p className="cs-note">These choices are saved for your company. Payroll calculations and filings do not apply them automatically yet.</p>;

export const money = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;
