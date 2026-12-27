import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { EmptyState, LoadingState } from "../../../components/ui";
import "./employee-skills.css";

type Person = { id: string; employee_code: string; full_name: string; status: string; department_name: string | null; role_name: string | null; location_name: string | null; skill_option_id: string | null };
type Skill = { id: string; name: string };
const URL = "/hrms/core/employee-skills";
const NOT_SET = "none";
const people = (count: number) => `${count} ${count === 1 ? "employee" : "employees"}`;
const choices = (items: Person[], key: "department_name" | "role_name" | "location_name") => [...new Set(items.map((item) => item[key]).filter(Boolean))].sort() as string[];

/** One screen to set the skill category, which decides the minimum wage, for many employees. */
export function EmployeeSkillsPage() {
  const { user } = useSession();
  const canEdit = Boolean(user?.permissionCodes?.includes("hrms.employees.edit"));
  const [items, setItems] = useState<Person[] | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [ready, setReady] = useState(true);
  /** Choices not saved yet, by employee; an empty text clears the skill. */
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [role, setRole] = useState("");
  const [location, setLocation] = useState("");
  const [skill, setSkill] = useState("");
  const [bulk, setBulk] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    try {
      const result = await api<{ ready: boolean; items: Person[]; skills: Skill[] }>(URL);
      setItems(result.items); setSkills(result.skills); setReady(result.ready); setError("");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "The employees could not be loaded."); }
  };
  useEffect(() => { void load(); }, []);
  const changes = Object.keys(edits).length;
  useEffect(() => {
    if (!changes) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes]);

  const all = items ?? [];
  const editable = canEdit && ready;
  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    // Filters use the saved skill, so a row does not vanish while it is being changed.
    return (items ?? []).filter((item) => (!text || item.full_name.toLowerCase().includes(text) || item.employee_code.toLowerCase().includes(text))
      && (!department || item.department_name === department) && (!role || item.role_name === role) && (!location || item.location_name === location)
      && (!skill || (skill === NOT_SET ? !item.skill_option_id : item.skill_option_id === skill)));
  }, [items, search, department, role, location, skill]);
  const chosen = selected.filter((id) => shown.some((item) => item.id === id));
  const allChosen = shown.length > 0 && chosen.length === shown.length;
  const unset = all.filter((item) => !item.skill_option_id).length;
  const assign = (ids: string[], value: string) => {
    setNotice("");
    setEdits((current) => {
      const next = { ...current };
      for (const id of ids) {
        if ((all.find((item) => item.id === id)?.skill_option_id ?? "") === value) delete next[id]; else next[id] = value;
      }
      return next;
    });
  };
  const apply = () => { assign(chosen, bulk === NOT_SET ? "" : bulk); setSelected([]); setBulk(""); };
  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ updated: number }>(URL, { method: "PUT", body: JSON.stringify({ items: Object.entries(edits).map(([id, value]) => ({ id, skill_option_id: value || null })) }) });
      setEdits({}); setSelected([]); await load(); setNotice(`Skill category saved for ${people(result.updated)}.`);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "The changes could not be saved."); } finally { setBusy(false); }
  };
  const filter = (label: string, value: string, options: string[], onChange: (value: string) => void) =>
    <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}><option value="">All</option>{options.map((option) => <option key={option}>{option}</option>)}</select></label>;

  return <section className="es-page" aria-labelledby="es-title">
    <header className="es-head">
      <Link className="secondary-button" href="/employees"><ArrowLeft size={15} aria-hidden="true" />Back</Link>
      <div><h1 id="es-title">Skill categories</h1><p>The skill category decides which minimum wage applies to an employee.</p></div>
      {items && ready && <span className={`es-count ${unset ? "" : "is-done"}`}>{unset ? `${unset} of ${all.length} not set` : "Everyone is set"}</span>}
    </header>
    {!ready && <p className="es-alert" role="alert">Skill categories need the workspace database update 056 before they can be saved.</p>}
    {!canEdit && <p className="es-note">Your role can view skill categories but cannot change them.</p>}
    {error && <p className="es-alert" role="alert">{error} {!items && <button type="button" onClick={() => void load()}>Retry</button>}</p>}
    {notice && <p className="es-alert is-ok" role="status">{notice}</p>}
    {items && !skills.length && <p className="es-alert" role="alert">No skill categories are active. Add them to the Minimum wages list in Company setup first.</p>}
    {items === null ? !error && <LoadingState label="Loading employees…" /> : !all.length ? <EmptyState title="No employees yet">Add employees first, then set their skill category here.</EmptyState> : <>
      <div className="es-filters">
        <label className="es-search">Search<span><Search size={14} aria-hidden="true" /><input type="search" value={search} placeholder="Name or code" onChange={(event) => setSearch(event.target.value)} /></span></label>
        {filter("Department", department, choices(all, "department_name"), setDepartment)}
        {filter("Role", role, choices(all, "role_name"), setRole)}
        {filter("Location", location, choices(all, "location_name"), setLocation)}
        <label>Saved skill<select value={skill} onChange={(event) => setSkill(event.target.value)}><option value="">All</option><option value={NOT_SET}>Not set</option>{skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      {editable && <div className="es-bulk">
        <label className="es-check"><input type="checkbox" checked={allChosen} disabled={!shown.length} onChange={() => setSelected(allChosen ? [] : shown.map((item) => item.id))} />Select all {people(shown.length)} shown</label>
        <div><select aria-label="Skill for the selected employees" value={bulk} onChange={(event) => setBulk(event.target.value)}><option value="">Choose a skill</option>{skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}<option value={NOT_SET}>Clear the skill</option></select>
          <button type="button" className="secondary-button" disabled={!chosen.length || !bulk} onClick={apply}>Apply to {chosen.length || "selected"}</button></div>
      </div>}
      {!shown.length ? <EmptyState title="No employees match">Change or clear the filters.</EmptyState> : <div className="es-list" role="table" aria-label="Employees and their skill category">
        <div className="es-row is-head" role="row"><span role="columnheader">Employee</span><span role="columnheader">Department and role</span><span role="columnheader">Location</span><span role="columnheader">Skill category</span></div>
        {shown.map((item) => {
          const value = edits[item.id] ?? item.skill_option_id ?? "";
          const known = !value || skills.some((option) => option.id === value);
          return <div className={`es-row ${edits[item.id] === undefined ? "" : "is-changed"}`} role="row" key={item.id}>
            <span role="cell" className="es-person">{editable && <input type="checkbox" aria-label={`Select ${item.full_name}`} checked={chosen.includes(item.id)}
              onChange={() => setSelected((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id])} />}
              <span><strong>{item.full_name}</strong><small>{item.employee_code}{item.status === "on_leave" ? " · On leave" : ""}</small></span></span>
            <span role="cell"><span>{item.role_name ?? "—"}</span><small>{item.department_name ?? "No department"}</small></span>
            <span role="cell">{item.location_name ?? "—"}</span>
            <span role="cell"><select aria-label={`Skill category for ${item.full_name}`} disabled={!editable || busy} value={value} onChange={(event) => assign([item.id], event.target.value)}>
              <option value="">Not set</option>{!known && <option value={value}>No longer active</option>}{skills.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></span>
          </div>;
        })}
      </div>}
      {changes > 0 && <div className="es-save"><span role="status">{people(changes)} changed, not saved yet</span>
        <div><button type="button" className="secondary-button" disabled={busy} onClick={() => setEdits({})}>Undo</button><button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save changes"}</button></div></div>}
    </>}
  </section>;
}
