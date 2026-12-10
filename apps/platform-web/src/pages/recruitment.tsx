import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CirclePlus, Edit3, Search, X } from "lucide-react";
import { EmptyState, LoadingState } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";
import { api } from "../lib/api";
import { formatDate, titleCase } from "../lib/types";

type Stage = "applied" | "screening" | "interview" | "offer" | "hired" | "rejected" | "withdrawn";
type Candidate = { id: string; full_name: string; email: string | null; phone: string | null; position_title: string; source: string | null; stage: Stage; applied_on: string; notes: string | null; created_at: string; updated_at: string };
type CandidateForm = { full_name: string; email: string; phone: string; position_title: string; source: string; stage: Stage; applied_on: string; notes: string };
const stages: Stage[] = ["applied", "screening", "interview", "offer", "hired", "rejected", "withdrawn"];
const blank: CandidateForm = { full_name: "", email: "", phone: "", position_title: "", source: "", stage: "applied", applied_on: new Date().toISOString().slice(0, 10), notes: "" };

export function RecruitmentPage() {
  const [items, setItems] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<CandidateForm>(blank);
  const load = async () => {
    setLoading(true); setError("");
    try { setItems((await api<{ items: Candidate[] }>("/hrms/recruitment/candidates?limit=100")).items); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load candidates."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const visible = useMemo(() => items.filter(item => (!stageFilter || item.stage === stageFilter) && (!query || `${item.full_name} ${item.email ?? ""} ${item.position_title}`.toLowerCase().includes(query.toLowerCase()))), [items, stageFilter, query]);
  const start = (candidate?: Candidate) => {
    setEditing(candidate ?? null);
    setForm(candidate ? { full_name: candidate.full_name, email: candidate.email ?? "", phone: candidate.phone ?? "", position_title: candidate.position_title, source: candidate.source ?? "", stage: candidate.stage, applied_on: candidate.applied_on.slice(0, 10), notes: candidate.notes ?? "" } : { ...blank, applied_on: new Date().toISOString().slice(0, 10) });
    setError(""); setNotice(""); setOpen(true);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const body = { full_name: form.full_name.trim(), email: form.email.trim() || null, phone: form.phone.trim() || null, position_title: form.position_title.trim(), source: form.source.trim() || null, stage: form.stage, ...(form.applied_on ? { applied_on: form.applied_on } : {}), notes: form.notes.trim() || null };
      await api(editing ? `/hrms/recruitment/candidates/${encodeURIComponent(editing.id)}` : "/hrms/recruitment/candidates", { method: editing ? "PATCH" : "POST", body: JSON.stringify(body) });
      setOpen(false); setEditing(null); setNotice(editing ? "Candidate record updated." : "Candidate added to the pipeline."); await load();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not save candidate."); }
    finally { setBusy(false); }
  };
  return <>
    <PageHeading title="Recruitment" description="Keep candidate records and hiring stages in one clear pipeline." action={<button className="primary-button" onClick={() => start()}><CirclePlus size={15}/>Add candidate</button>} />
    {notice && <p className="success-banner" role="status">{notice}</p>}{error && !open && <p className="error-banner" role="alert">{error} <button className="text-link" onClick={() => void load()}>Retry</button></p>}
    {open && <section className="panel hr-form-panel"><div className="section-heading"><div><h2>{editing ? "Edit candidate" : "Add candidate"}</h2><p>Record only the details needed for the hiring process.</p></div><button className="icon-button" aria-label="Close candidate form" onClick={() => setOpen(false)}><X size={17}/></button></div>
      {error && <p className="error-banner" role="alert">{error}</p>}<form className="hr-form-grid" onSubmit={event => void save(event)}>
        <label>Full name<input required maxLength={160} value={form.full_name} onChange={event => setForm({ ...form, full_name: event.target.value })}/></label>
        <label>Position title<input required maxLength={120} value={form.position_title} onChange={event => setForm({ ...form, position_title: event.target.value })}/></label>
        <label>Email<input type="email" maxLength={254} value={form.email} onChange={event => setForm({ ...form, email: event.target.value })}/></label>
        <label>Phone<input type="tel" maxLength={40} value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })}/></label>
        <label>Source<input maxLength={100} value={form.source} onChange={event => setForm({ ...form, source: event.target.value })} placeholder="Referral, careers page…"/></label>
        <label>Stage<select value={form.stage} onChange={event => setForm({ ...form, stage: event.target.value as Stage })}>{stages.map(value => <option key={value} value={value}>{titleCase(value)}</option>)}</select></label>
        <label>Applied on<input type="date" value={form.applied_on} onChange={event => setForm({ ...form, applied_on: event.target.value })}/></label>
        <label className="hr-full-field">Notes<textarea rows={3} maxLength={2000} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })}/></label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{busy ? "Saving…" : editing ? "Save candidate" : "Add to pipeline"}</button><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Cancel</button></div>
      </form>
    </section>}
    <div className="hr-toolbar"><label className="hr-search"><Search size={16}/><input aria-label="Search candidates" placeholder="Search name, email or role" value={query} onChange={event => setQuery(event.target.value)}/></label><label>Stage<select value={stageFilter} onChange={event => setStageFilter(event.target.value)}><option value="">All stages</option>{stages.map(value => <option key={value} value={value}>{titleCase(value)}</option>)}</select></label><button className="secondary-button" disabled={loading} onClick={() => void load()}>Refresh</button></div>
    {loading ? <LoadingState label="Loading candidate pipeline…"/> : visible.length === 0 ? <section className="panel"><EmptyState title={items.length ? "No matching candidates" : "Your pipeline is ready"}>{items.length ? "Try another search or stage." : "Add a candidate to begin tracking your hiring pipeline."}</EmptyState>{items.length === 0 && <button className="primary-button" onClick={() => start()}><CirclePlus size={15}/>Add first candidate</button>}</section> : <><div className="hr-list-heading"><strong>{visible.length} candidates</strong><span> · first 100 records</span></div><div className="table-scroll hr-table-scroll"><table className="hr-table"><thead><tr><th>Candidate</th><th>Position</th><th>Source</th><th>Applied</th><th>Stage</th><th> </th></tr></thead><tbody>{visible.map(item => <tr key={item.id}><td><strong>{item.full_name}</strong><span>{item.email ?? item.phone ?? "No contact details"}</span></td><td>{item.position_title}</td><td>{item.source ?? "—"}</td><td>{formatDate(item.applied_on)}</td><td><span className={`hr-status ${item.stage}`}>{titleCase(item.stage)}</span></td><td><button className="secondary-button compact-button" onClick={() => start(item)}><Edit3 size={13}/>Edit</button></td></tr>)}</tbody></table></div>
      <div className="candidate-mobile-list">{visible.map(item => <article className="hr-list-card" key={item.id}><div className="hr-list-main"><div className="hr-list-title"><h2>{item.full_name}</h2><span className={`hr-status ${item.stage}`}>{titleCase(item.stage)}</span></div><p>{item.position_title} · {formatDate(item.applied_on)}</p><p>{item.email ?? item.phone ?? "No contact details"}{item.source ? ` · ${item.source}` : ""}</p></div><button className="secondary-button compact-button" onClick={() => start(item)}><Edit3 size={13}/>Edit</button></article>)}</div></>}
  </>;
}
