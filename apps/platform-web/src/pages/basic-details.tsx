import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { COMPANY_UPDATED_EVENT } from "../components/setup-progress";
import { api } from "../lib/api";
import { imageDataUrl } from "../lib/image-data-url";
import { masters, type MasterRecord } from "../lib/masters";

const LOGO_TYPES = ["image/png", "image/jpeg", "image/svg+xml"];
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const ORGANIZATION_TYPES = [
  "Information Technology", "Manufacturing", "Professional Services", "Financial Services", "Healthcare",
  "Education", "Retail", "Construction", "Hospitality", "Logistics", "Non-profit", "Government", "Other",
];
const ADDRESS_KEYS = ["address_line1", "address_line2", "city", "state", "postal_code"] as const;
const EMPTY = {
  legal_name: "", website: "", organization_type: "", contact_person: "", contact_number: "", contact_email: "",
  address_line1: "", address_line2: "", city: "", state: "", registered_country_code: "", postal_code: "",
};
type Form = typeof EMPTY;
type Option = { code: string; name: string; parent_code?: string };

function toForm(record: MasterRecord): Form {
  const form = { ...EMPTY };
  for (const key of Object.keys(form) as (keyof Form)[]) form[key] = record[key] ?? "";
  // An address saved before the separate lines existed shows in line 1.
  if (!ADDRESS_KEYS.some((key) => record[key])) form.address_line1 = record.registered_address ?? "";
  return form;
}

const message = (problem: unknown, fallback: string) => problem instanceof Error ? problem.message : fallback;

export async function options(kind: "countries" | "states") {
  const all: Option[] = [];
  for (let page = 1; page <= 100; page++) {
    const query = new URLSearchParams({ page: String(page), page_size: "100", status: "active" });
    const result = await api<{ items: Option[]; total: number }>(`/hrms/reference-masters/${kind}?${query}`);
    all.push(...result.items);
    if (all.length >= result.total || !result.items.length) break;
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export function BasicDetails() {
  const [companies, setCompanies] = useState<MasterRecord[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [countries, setCountries] = useState<Option[]>([]);
  const [states, setStates] = useState<Option[]>([]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const record = companies?.find((item) => item.id === selectedId);
  const hasProfile = Boolean(record && record.website !== undefined);
  const saved = record ? toForm(record) : EMPTY;
  const dirty = Boolean(logoFile) || (Object.keys(form) as (keyof Form)[]).some((key) => form[key] !== saved[key]);

  const load = useCallback(async () => {
    setError("");
    try {
      const query = new URLSearchParams({ page: "1", page_size: "100", status: "all", sort: "code", direction: "asc" });
      const [meta, list] = await Promise.all([masters.meta("companies"), masters.list("companies", query)]);
      const first = list.items.find((item) => item.status === "active") ?? list.items[0];
      setCanEdit(meta.ready && meta.permissions.edit);
      setCompanies(list.items);
      setSelectedId(first?.id ?? "");
      setForm(first ? toForm(first) : EMPTY);
    } catch (problem) {
      setError(message(problem, "Could not load the organization details."));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    // Both lists are optional: a saved value stays selectable if they cannot load.
    void options("countries").then(setCountries).catch(() => setCountries([]));
    void options("states").then(setStates).catch(() => setStates([]));
  }, []);
  useEffect(() => {
    setLogoUrl(null);
    if (!record?.has_logo) return;
    let active = true;
    void masters.logo("companies", record.id).then(imageDataUrl).then((url) => { if (active) setLogoUrl(url); })
      .catch(() => { if (active) setError("The saved logo could not be loaded."); });
    return () => { active = false; };
  }, [record?.id, record?.has_logo, record?.updated_at]);

  const resetLogo = () => {
    setLogoFile(null); setPreview(null);
    if (fileInput.current) fileInput.current.value = "";
  };
  const cancel = () => { setForm(saved); resetLogo(); setError(""); setNotice(""); };
  const choose = (id: string) => {
    const next = companies?.find((item) => item.id === id);
    if (!next || (dirty && !window.confirm("Discard unsaved changes?"))) return;
    setSelectedId(id); setForm(toForm(next)); resetLogo(); setError(""); setNotice("");
  };
  const set = (key: keyof Form, value: string) => { setForm((current) => ({ ...current, [key]: value })); setNotice(""); };
  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setError(""); setNotice("");
    if (!LOGO_TYPES.includes(file.type) || file.size > LOGO_MAX_BYTES) {
      resetLogo();
      setError("Choose a JPG, PNG or SVG logo no larger than 2 MB.");
      return;
    }
    try { setPreview(await imageDataUrl(file)); setLogoFile(file); }
    catch { resetLogo(); setError("The selected image could not be read."); }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!record) return;
    setError(""); setNotice("");
    const body: Record<string, unknown> = {};
    const editable: (keyof Form)[] = hasProfile
      ? (Object.keys(form) as (keyof Form)[])
      : ["legal_name", "address_line1", "registered_country_code"];
    for (const key of editable) {
      if (form[key] === saved[key]) continue;
      body[key] = form[key].trim() || null;
    }
    // Keep the single registered address, used elsewhere, in step with the separate lines.
    if (ADDRESS_KEYS.some((key) => key in body)) {
      const address = ADDRESS_KEYS.map((key) => form[key].trim()).filter(Boolean).join(", ");
      if (address.length > 1000) { setError("The full address must be 1000 characters or fewer."); return; }
      body.registered_address = address || null;
      if (hasProfile) for (const key of ADDRESS_KEYS) body[key] = form[key].trim() || null;
      else delete body.address_line1;
    }
    setBusy(true);
    let updated = record;
    const keep = (next: MasterRecord) => {
      updated = next;
      setCompanies((current) => current?.map((item) => item.id === next.id ? next : item) ?? null);
      setForm(toForm(next));
    };
    try {
      if (Object.keys(body).length) keep(await masters.update("companies", record.id, body));
      if (logoFile) { keep(await masters.uploadLogo("companies", record.id, logoFile)); resetLogo(); }
      setNotice("Organization details saved.");
    } catch (problem) {
      setError(message(problem, "Could not save the organization details."));
    } finally {
      setBusy(false);
      if (updated !== record) window.dispatchEvent(new Event(COMPANY_UPDATED_EVENT));
    }
  };

  const text = (key: keyof Form, label: string, props: { placeholder?: string; type?: string; required?: boolean; maxLength?: number; stored?: boolean } = {}) => {
    const { stored = true, ...input } = props;
    return (
      <label>
        <span>{label}{input.required && <b aria-hidden="true"> *</b>}</span>
        <input {...input} value={form[key]} disabled={!canEdit || !record || (stored && !hasProfile)} onChange={(event) => set(key, event.target.value)} />
      </label>
    );
  };
  const select = (key: keyof Form, label: string, empty: string, items: { value: string; label: string }[], stored = true) => (
    <label>
      <span>{label}</span>
      <select value={form[key]} disabled={!canEdit || !record || (stored && !hasProfile)} onChange={(event) => set(key, event.target.value)}>
        <option value="">{empty}</option>
        {form[key] && !items.some((item) => item.value === form[key]) && <option value={form[key]}>{form[key]}</option>}
        {items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
    </label>
  );

  const stateItems = states.filter((item) => item.parent_code === form.registered_country_code).map((item) => ({ value: item.name, label: item.name }));
  const logo = preview ?? logoUrl;

  return (
    <form className="ma-card" onSubmit={save}>
      <div className="ma-card-head">
        <h2>Basic details</h2>
        {companies && companies.length > 1 && (
          <select aria-label="Company" value={selectedId} disabled={busy} onChange={(event) => choose(event.target.value)}>
            {companies.map((item) => <option key={item.id} value={item.id}>{item.legal_name ?? item.trade_name ?? item.code}</option>)}
          </select>
        )}
      </div>
      <div className="ma-card-body">
        {error && <p className="ma-message is-error" role="alert">{error} {!companies && <button type="button" onClick={() => void load()}>Retry</button>}</p>}
        {notice && <p className="ma-message" role="status">{notice}</p>}
        {!companies && !error && <p className="ma-message" role="status">Loading organization details…</p>}
        {companies && !record && <p className="ma-message">No company record yet. <Link href="/settings/account?view=records">Add a company</Link></p>}
        {record && !hasProfile && <p className="ma-message">Greyed-out fields become editable after the pending database update.</p>}

        <div className="ma-logo">
          <div className="ma-logo-preview">
            {logo ? <img src={logo} alt="Company logo" /> : <strong>{record?.trade_name ?? record?.legal_name ?? "No logo"}</strong>}
          </div>
          <div>
            <span className="ma-logo-title">Logo</span>
            <span className="ma-logo-hint">{logoFile ? `${logoFile.name} — save to apply` : "JPG, PNG or SVG · Max 2 MB"}</span>
            <button type="button" className="ma-button" disabled={!canEdit || !record || busy} onClick={() => fileInput.current?.click()}>Upload logo</button>
            <input ref={fileInput} type="file" hidden aria-label="Logo file" accept={LOGO_TYPES.join(",")} onChange={(event) => void pickLogo(event.target.files?.[0])} />
          </div>
        </div>

        <div className="ma-fields">
          {text("legal_name", "Name", { required: true, maxLength: 200, stored: false, placeholder: record?.trade_name ?? "Registered name" })}
          {text("website", "Website", { maxLength: 200, placeholder: "Company website" })}
          {select("organization_type", "Type of organization", "Select type", ORGANIZATION_TYPES.map((value) => ({ value, label: value })))}
          {text("contact_person", "Contact person", { maxLength: 120, placeholder: "Contact person" })}
          {text("contact_number", "Contact number", { type: "tel", maxLength: 30, placeholder: "Contact number" })}
          {text("contact_email", "Contact email", { type: "email", required: hasProfile, maxLength: 254, placeholder: "Contact email" })}
          {text("address_line1", "Address line 1", { maxLength: 1000, stored: false, placeholder: "Address line 1" })}
          {text("address_line2", "Address line 2", { maxLength: 200, placeholder: "Address line 2" })}
          {text("city", "City", { maxLength: 100, placeholder: "City" })}
          {stateItems.length
            ? select("state", "State", "Select state", stateItems)
            : text("state", "State", { maxLength: 120, placeholder: "State" })}
          {select("registered_country_code", "Country", "Select country", countries.map((item) => ({ value: item.code, label: item.name })), false)}
          {text("postal_code", "ZIP / PIN code", { maxLength: 12, placeholder: "ZIP/PIN code" })}
        </div>

        <div className="ma-actions">
          <button type="submit" className="ma-button is-primary" disabled={!canEdit || !dirty || busy}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="ma-button" disabled={!dirty || busy} onClick={cancel}>Cancel</button>
          <Link className="ma-more-link" href="/settings/account?view=records">Legal, tax and payroll settings</Link>
        </div>
      </div>
    </form>
  );
}
