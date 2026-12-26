import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { Page } from "./owner-admin-shell";
import { Badge, Card, Heading, Note, Split, Table, Tabs, errorText, statusTone, useLoad } from "./ui";

type State = { id: string; name: string; status: string };
type Holiday = { holiday_date: string; name: string; kind: "public" | "optional"; source_reference: string | null };
type Template = {
  id: string; state_id: string | null; state_name: string | null; calendar_year: number; version: number; name: string;
  optional_holiday_limit: number; status: "draft" | "published"; change_note: string; holidays: Holiday[];
};
type Tab = "templates" | "weekly" | "years";
const PATH = "/platform-admin/owner-admin/holiday-templates";
const GEO = "/platform-admin/owner-admin/geography";

function useStates() {
  const [states, setStates] = useState<State[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const get = <T,>(path: string) => api<T>(path, { signal: controller.signal });
    void get<{ items: State[] }>(`${GEO}/countries`)
      .then((countries) => Promise.all(countries.items.filter((item) => item.status === "active")
        .map((country) => get<{ items: State[] }>(`${GEO}/states?parent_id=${country.id}`))))
      .then((pages) => { if (!controller.signal.aborted) setStates(pages.flatMap((page) => page.items).filter((item) => item.status === "active")); })
      .catch((problem: unknown) => { if (!controller.signal.aborted) setError(errorText(problem, "Could not load states.")); });
    return () => controller.abort();
  }, []);
  return { states, error };
}

function TemplateEditor({ template, states, onClose, onSaved }: {
  template?: Template; states: State[]; onClose: () => void; onSaved: (saved: Template) => void;
}) {
  const [name, setName] = useState(template?.name ?? "");
  const [stateId, setStateId] = useState(template?.state_id ?? "");
  const [year, setYear] = useState(String(template?.calendar_year ?? new Date().getFullYear()));
  const [limit, setLimit] = useState(String(template?.optional_holiday_limit ?? 0));
  const [note, setNote] = useState(template?.change_note ?? "");
  const [holidays, setHolidays] = useState<Holiday[]>(() => (template?.holidays ?? []).map((holiday) => ({
    holiday_date: holiday.holiday_date.slice(0, 10), name: holiday.name, kind: holiday.kind, source_reference: holiday.source_reference,
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (index: number, patch: Partial<Holiday>) =>
    setHolidays((rows) => rows.map((row, position) => position === index ? { ...row, ...patch } : row));
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      const saved = await api<Template>(template ? `${PATH}/${template.id}` : PATH, {
        method: template ? "PATCH" : "POST",
        body: JSON.stringify({
          state_id: stateId || null, calendar_year: Number(year), name: name.trim(), optional_holiday_limit: Number(limit), change_note: note,
          holidays: holidays.map((holiday) => ({ ...holiday, name: holiday.name.trim(), source_reference: holiday.source_reference?.trim() || null })),
        }),
      });
      onSaved(saved);
    } catch (problem) { setError(errorText(problem, "Could not save the template.")); setBusy(false); }
  }
  return <Card title={template ? `Edit template · ${template.name}` : "New template"}>
    <form className="oa-card-body" onSubmit={(event) => void submit(event)}>
      <label>Template name<input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="oa-pair">
        <label>State<select value={stateId} onChange={(event) => setStateId(event.target.value)}>
          <option value="">All India</option>{states.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
        </select></label>
        <label>Year<input required type="number" min={2000} max={2200} value={year} onChange={(event) => setYear(event.target.value)} /></label>
      </div>
      <label>Optional holidays per employee<input type="number" min={0} max={30} value={limit} onChange={(event) => setLimit(event.target.value)} /></label>
      <label>Change note<input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      {holidays.map((holiday, index) => <fieldset key={index} className="oa-card-body">
        <legend>Holiday {index + 1}</legend>
        <label>Holiday name<input required maxLength={160} value={holiday.name} onChange={(event) => change(index, { name: event.target.value })} /></label>
        <div className="oa-pair">
          <label>Date<input required type="date" value={holiday.holiday_date} onChange={(event) => change(index, { holiday_date: event.target.value })} /></label>
          <label>Type<select value={holiday.kind} onChange={(event) => change(index, { kind: event.target.value as Holiday["kind"] })}>
            <option value="public">Public</option><option value="optional">Optional</option>
          </select></label>
        </div>
        <label>Official source<input maxLength={500} value={holiday.source_reference ?? ""} onChange={(event) => change(index, { source_reference: event.target.value })} /></label>
        <button type="button" className="oa-link" onClick={() => setHolidays((rows) => rows.filter((_, position) => position !== index))}>Remove holiday</button>
      </fieldset>)}
      <button type="button" className="oa-link" onClick={() => setHolidays((rows) => [...rows, { holiday_date: "", name: "", kind: "public", source_reference: null }])}>+ Add holiday</button>
      {error && <Note tone="bad">{error}</Note>}
      <div className="oa-actions">
        <button type="button" className="oa-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="oa-btn primary" disabled={busy}>{busy ? "Saving…" : "Save as draft"}</button>
      </div>
    </form>
  </Card>;
}

export function OwnerAdminHolidayTemplates() {
  const [tab, setTab] = useState<Tab>("templates");
  const { data, error, loading, reload } = useLoad<{ items: Template[] }>(PATH);
  const states = useStates();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const items = data?.items ?? [];
  const selected = items.find((item) => item.id === editing);
  const close = () => setEditing(null);
  const label = tab === "templates" ? "Holiday calendar templates" : tab === "weekly" ? "Weekly off patterns" : "Financial years";

  async function act(item: Template, action: "publish" | "new-version") {
    setBusy(true); setActionError(""); setNotice("");
    try {
      const result = await api<Template>(`${PATH}/${item.id}/${action}`, { method: "POST" });
      setNotice(action === "publish" ? `${result.name} v${result.version} is published.` : `Created ${result.name} v${result.version} as a draft.`);
      reload();
    } catch (problem) { setActionError(errorText(problem, "Could not update this template.")); }
    finally { setBusy(false); }
  }

  return <Page title="System settings" crumb={`Calendars › ${label}`} shared>
    {(error || states.error || actionError) && <Note tone="bad">{error || states.error || actionError}</Note>}
    {notice && <Note tone="good">{notice}</Note>}
    <Heading title="Calendars">Holiday calendar templates by state and year. Companies copy one into their own calendar, then edit their copy.</Heading>
    <Tabs<Tab> label="Calendar lists" value={tab} onChange={(next) => { setTab(next); close(); }} items={[
      { value: "templates", label: "Holiday templates", count: data ? items.length : undefined },
      { value: "weekly", label: "Weekly off patterns" }, { value: "years", label: "Financial years" },
    ]} />
    {tab !== "templates" ? <Note>{label} cannot be managed here yet.</Note> : <Split side={<>
      {editing && (editing === "new" || selected) && <TemplateEditor key={editing} template={selected} states={states.states} onClose={close}
        onSaved={(saved) => { close(); setNotice(`Saved ${saved.name} v${saved.version} as a draft.`); reload(); }} />}
      <Note>Publishing a new version does not change calendars companies have already copied.</Note>
    </>}>
      <Card title="Holiday calendar templates" action={<button type="button" className="oa-btn primary" onClick={() => setEditing("new")}>+ New template</button>}
        foot="No holidays are preloaded. Fill dates from each state's official list.">
        <Table head={["Template", "Scope", "Year", "Holidays", "Status", "Actions"]} loading={loading} empty={!items.length && "No templates yet."}>
          {items.map((item) => <tr key={item.id} className={editing === item.id ? "selected" : ""}>
            <td><strong>{item.name}</strong> v{item.version}</td>
            <td>{item.state_name ?? "All India"}</td><td>{item.calendar_year}</td><td>{item.holidays.length}</td>
            <td><Badge tone={statusTone(item.status)}>{item.status === "published" ? "Live" : "Draft"}</Badge></td>
            <td><div className="oa-inline">
              {item.status === "draft" ? <>
                <button type="button" className="oa-link" onClick={() => setEditing(item.id)}>Edit</button>
                <button type="button" className="oa-link" disabled={busy} onClick={() => void act(item, "publish")}>Publish</button>
              </> : <button type="button" className="oa-link" disabled={busy} onClick={() => void act(item, "new-version")}>New version</button>}
            </div></td>
          </tr>)}
        </Table>
      </Card>
    </Split>}
  </Page>;
}
