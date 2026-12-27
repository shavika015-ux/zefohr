import { useState } from "react";
import { api } from "../lib/api";
import { useSession } from "../lib/session";
import { EmptyState } from "../components/ui";
import { dayLabel, messageOf, words } from "../modules/core/pages/employee-wall-parts";
import { InlineForm } from "./my-inline-form";
import { useLoaded } from "./my-profile-data";
import { Pills, Status, Table, whenLabel } from "./my-profile-ui";
import { Section } from "./my-section";

type Opening = { id: string; title: string; department: string | null; location: string | null; employment_type: string; description: string | null; status: string; created_at: string; saved: boolean };
type Jobs = { can_manage: boolean; openings: Opening[]; referrals: Array<{ id: string; full_name: string; position_title: string; stage: string; applied_on: string }> };
const tones: Record<string, string> = { hired: "approved", offer: "approved", rejected: "rejected", withdrawn: "off" };

export function JobsTab({ off }: { off: string }) {
  const { user } = useSession();
  const jobs = useLoaded<Jobs>("/hrms/workspace/jobs", off || (user?.enabledModules?.includes("recruitment") ? "" : "Recruitment is not part of this workspace."));
  const [view, setView] = useState<"all" | "referrals" | "saved">("all");
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState({ text: "", failed: false });
  const change = async (id: string, path: string, init: RequestInit) => {
    setBusy(id); setMessage({ text: "", failed: false });
    try { await api(`/hrms/workspace/jobs/${encodeURIComponent(id)}${path}`, init); await jobs.reload(); }
    catch (problem) { setMessage({ text: messageOf(problem, "Could not update this opening."), failed: true }); }
    finally { setBusy(""); }
  };
  const shown = (jobs.value?.openings ?? []).filter((item) => view === "saved" ? item.saved : item.status === "open");
  return <>
    <section className="employee-wall-card my-card my-card-head"><h2>Internal job openings</h2><div>
      <Pills label="Show jobs" value={view} onChange={(next) => { setView(next); setOpen(""); setMessage({ text: "", failed: false }); }} options={[["all", "All openings"], ["referrals", "My referrals"], ["saved", "Saved"]]} />
      {jobs.value?.can_manage && <button type="button" className="my-button is-primary" aria-expanded={open === "new"} onClick={() => setOpen(open === "new" ? "" : "new")}>Add opening</button>}</div></section>
    <section className="employee-wall-card my-card">
      {open === "new" && <InlineForm label="Add opening" submit="Publish opening" onClose={() => setOpen("")} fields={[
        { name: "title", label: "Job title", required: true, maxLength: 120 }, { name: "department", label: "Department", maxLength: 120 }, { name: "location", label: "Location", maxLength: 120 },
        { name: "employment_type", label: "Employment type", type: "select", value: "full_time", options: [["full_time", "Full time"], ["part_time", "Part time"], ["contractor", "Contractor"], ["intern", "Intern"]] },
        { name: "description", label: "Description", type: "textarea", maxLength: 4000 }]}
        onSubmit={async (values) => { await api("/hrms/workspace/jobs", { method: "POST", body: JSON.stringify(values) }); await jobs.reload(); }} />}
      {message.text && <p className={message.failed ? "employee-wall-error" : "my-note is-success"} role={message.failed ? "alert" : "status"}>{message.text}</p>}
      <Section source={jobs}>{view === "referrals"
        ? <Table head={["Name", "Job", "Referred on", "Stage"]} empty={<EmptyState title="No referrals yet">People you refer for a job will appear here.</EmptyState>}
          rows={(jobs.value?.referrals ?? []).map((item) => ({ key: item.id, cells: [<strong>{item.full_name}</strong>, item.position_title, dayLabel(item.applied_on), <Status value={tones[item.stage] ?? "pending"} label={words(item.stage)} />] }))} />
        : shown.length ? <ul className="my-list">{shown.map((item) => <li key={item.id}>
          <div><strong>{item.title}</strong><small>{[item.department, item.location, words(item.employment_type)].filter(Boolean).join(" · ")} · {item.status === "open" ? `Posted ${whenLabel(item.created_at)}` : "Closed"}</small>{item.description && <p>{item.description}</p>}</div>
          <div className="my-list-actions">
            <button type="button" className="my-button" aria-pressed={item.saved} aria-label={`${item.saved ? "Remove from saved" : "Save"}: ${item.title}`} disabled={busy === item.id} onClick={() => void change(item.id, "/saved", { method: "PUT", body: JSON.stringify({ saved: !item.saved }) })}>{item.saved ? "Saved" : "Save"}</button>
            {item.status === "open" && <button type="button" className="my-button is-primary" aria-label={`Refer someone for ${item.title}`} aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? "" : item.id)}>Refer</button>}
            {jobs.value?.can_manage && item.status === "open" && <button type="button" className="my-button" aria-label={`Close ${item.title}`} disabled={busy === item.id} onClick={() => { if (window.confirm(`Close the opening "${item.title}"?`)) void change(item.id, "", { method: "DELETE" }); }}>Close</button>}</div>
          {open === item.id && <InlineForm label={`Refer someone for ${item.title}`} submit="Send referral" onClose={() => setOpen("")} fields={[
            { name: "full_name", label: "Candidate name", required: true, maxLength: 160 }, { name: "email", label: "Candidate email", type: "email", required: true, maxLength: 254 },
            { name: "phone", label: "Phone (optional)", maxLength: 40 }, { name: "notes", label: "Why are they a good fit? (optional)", type: "textarea", maxLength: 2000 }]}
            onSubmit={async (values) => {
              await api(`/hrms/workspace/jobs/${encodeURIComponent(item.id)}/referrals`, { method: "POST", body: JSON.stringify(values) });
              setMessage({ text: `${values.full_name} was referred for ${item.title}.`, failed: false }); await jobs.reload();
            }} />}</li>)}</ul>
          : <EmptyState title={view === "saved" ? "No saved jobs" : "No openings yet"}>{view === "saved" ? "Openings you save will appear here." : "Internal job openings will appear here."}</EmptyState>}</Section>
    </section>
  </>;
}
