import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Briefcase, Building2, Network } from "lucide-react";
import { masters, type MasterRecord } from "../lib/masters";
import { options } from "./basic-details";

const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MMM-YYYY"];
const TIME_ZONES = [...new Set(["Asia/Kolkata", "UTC", ...(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [])])];

function zoneLabel(zone: string) {
  try {
    const offset = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return `(${offset}) ${zone}`;
  } catch { return zone; }
}

function Card({ title, note, soon, children }: { title: string; note?: string; soon?: boolean; children: ReactNode }) {
  return (
    <section className="ma-card">
      <div className="ma-card-head">
        <div><h2>{title}</h2>{note && <p>{note}</p>}</div>
        {soon && <span className="ma-soon">Not available yet</span>}
      </div>
      <div className="ma-card-body">{children}</div>
    </section>
  );
}

/** A setting that has no stored field yet: visible, but cannot be changed. */
function Toggle({ label, help, on = false }: { label: string; help?: string; on?: boolean }) {
  return (
    <label className="ma-toggle">
      <input type="checkbox" role="switch" checked={on} disabled readOnly />
      <span><strong>{label}</strong>{help && <small>{help}</small>}</span>
    </label>
  );
}

const LOCALE_KEYS = ["registered_country_code", "timezone", "date_format"] as const;
type Locale = Record<typeof LOCALE_KEYS[number], string>;
const toLocale = (record?: MasterRecord): Locale => ({
  registered_country_code: record?.registered_country_code ?? "", timezone: record?.timezone ?? "", date_format: record?.date_format ?? "",
});

function LocaleCard() {
  const [record, setRecord] = useState<MasterRecord>();
  const [canEdit, setCanEdit] = useState(false);
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  const [form, setForm] = useState<Locale>(toLocale());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const query = new URLSearchParams({ page: "1", page_size: "100", status: "all", sort: "code", direction: "asc" });
      const [meta, list] = await Promise.all([masters.meta("companies"), masters.list("companies", query)]);
      const first = list.items.find((item) => item.status === "active") ?? list.items[0];
      setCanEdit(meta.ready && meta.permissions.edit); setRecord(first); setForm(toLocale(first));
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load locale settings."); }
  }, []);
  useEffect(() => { void load(); void options("countries").then(setCountries).catch(() => setCountries([])); }, [load]);
  const saved = toLocale(record);
  const dirty = LOCALE_KEYS.some((key) => form[key] !== saved[key]);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!record) return;
    setBusy(true); setError(""); setNotice("");
    const body: Record<string, unknown> = {};
    for (const key of LOCALE_KEYS) if (form[key] !== saved[key]) body[key] = form[key] || null;
    try {
      const next = await masters.update("companies", record.id, body);
      setRecord(next); setForm(toLocale(next)); setNotice("Locale settings saved.");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not save locale settings."); }
    finally { setBusy(false); }
  };
  const select = (key: keyof Locale, label: string, empty: string, items: { value: string; label: string }[]) => (
    <label>
      <span>{label}</span>
      <select value={form[key]} disabled={!canEdit || !record} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setNotice(""); }}>
        <option value="">{empty}</option>
        {form[key] && !items.some((item) => item.value === form[key]) && <option value={form[key]}>{form[key]}</option>}
        {items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
    </label>
  );
  return (
    <Card title="Locale & display format" note={record ? `Saved on ${record.legal_name ?? record.trade_name ?? record.code}.` : undefined}>
      <form onSubmit={save}>
        {error && <p className="ma-message is-error" role="alert">{error} <button type="button" onClick={() => void load()}>Retry</button></p>}
        {notice && <p className="ma-message" role="status">{notice}</p>}
        <div className="ma-fields is-two">
          {select("registered_country_code", "Country / region", "Select country", countries.map((item) => ({ value: item.code, label: item.name })))}
          {select("timezone", "Time zone", "Select time zone", TIME_ZONES.map((value) => ({ value, label: zoneLabel(value) })))}
          <fieldset disabled><legend>Time format (not available yet)</legend><label><input type="radio" name="time-format" /> 12-hour</label><label><input type="radio" name="time-format" /> 24-hour</label></fieldset>
          <label><span>Name display (not available yet)</span><select disabled><option>First name Last name</option></select></label>
          {select("date_format", "Date format", "Select date format", DATE_FORMATS.map((value) => ({ value, label: value })))}
        </div>
        <div className="ma-actions">
          <button type="submit" className="ma-button is-primary" disabled={!canEdit || !dirty || busy}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="ma-button" disabled={!dirty || busy} onClick={() => { setForm(saved); setError(""); }}>Cancel</button>
        </div>
      </form>
    </Card>
  );
}

export function OrganizationPolicy() {
  return (
    <div className="ma-stack">
      <Card title="Alerts & chat" soon>
        <Toggle label="Notifications" help="Disabling notifications will stop all email communications" />
        <Toggle label="Chat" help="Specify if you want the chat bar or not" />
      </Card>
      <Card title="Employee personal information" note="Define what employees can share or hide in the dashboard with others in the organization." soon>
        <Toggle label="Birthday" help="Give employees the choice to share or hide their birthday" />
        <Toggle label="Work anniversary" help="Give employees the choice to share or hide their work anniversary" />
        <Toggle label="Mobile number" help="Give employees the choice to share or hide their mobile number" />
      </Card>
      <Card title="Employee search" soon><Toggle label="Allow employee information to be searched using mobile number" /></Card>
      <Card title="Profile picture update" note="Define who can add or update an employee's profile picture." soon>
        <div className="ma-fields is-two"><label><span>Profile picture can be updated by</span><select disabled><option>Employee</option></select></label></div>
        <Toggle label="Mandate approval for profile picture changes" />
      </Card>
      <Card title="Cover image preference" note="Choose whether employees can set their own My Space cover image." soon>
        <Toggle label="Allow employees to choose a cover image for My Space from the system-provided options" />
        <Toggle label="Allow employees to upload a custom My Space cover image" />
      </Card>
      <Card title="API parameter preference" soon>
        <Toggle label="Require the showMaskedData parameter to display masked data in API responses" />
      </Card>
      <LocaleCard />
      <div className="ma-split">
        <Card title="Recycle bin preference" note="Specify how long deleted data is kept before permanent removal." soon>
          <div className="ma-fields is-one"><label><span>Retention duration (months)</span><input type="number" disabled /></label></div>
        </Card>
        <Card title="Mobile settings" note="Configure mobile app security like app lock and screenshot restriction." soon>
          <Toggle label="Screenshot restriction" help="Restrict employees from taking screenshots in the ZefoHR mobile app" />
        </Card>
      </div>
    </div>
  );
}

const COMPONENTS = [
  { title: "Legal entity", help: "Independently operated companies under the same parent organization.", name: "Company", icon: Building2 },
  { title: "Business unit", help: "Operational units that exist within an organization.", name: "Business Unit", icon: Briefcase },
  { title: "Division", help: "Functional units within an organization.", name: "Division", icon: Network },
];

export function StructureConfiguration() {
  return (
    <div className="ma-stack">
      <Card title="Organization structure" note="Configure your hierarchy and maintain the data of several dependent companies in one account." soon>
        <Toggle label="Enable organization structure" />
      </Card>
      <Card title="Organization structure comprises" soon>
        {COMPONENTS.map(({ title, help, name, icon: Icon }) => (
          <div className="ma-component" key={title}>
            <Icon size={18} aria-hidden="true" />
            <label><strong>{title}</strong><small>{help}</small><input value={name} disabled readOnly /></label>
          </div>
        ))}
      </Card>
    </div>
  );
}
