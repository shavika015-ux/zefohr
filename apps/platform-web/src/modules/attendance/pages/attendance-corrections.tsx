import { useEffect, useState } from "react";
import { Check, ClipboardCheck, RotateCcw, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { attendanceStatusName, formatDate, formatTime, type AttendanceStatus } from "./attendance-utils";

type Correction = {
  id: string; employee_id: string; employee_code: string; full_name: string;
  work_date: string; requested_status: AttendanceStatus;
  check_in_at: string | null; check_out_at: string | null; reason: string;
  status: "pending" | "approved" | "rejected"; decision_note: string | null;
  created_at: string; is_own_request?: boolean;
};
type Response = { items: Correction[]; timezone: string };
type Filter = "pending" | "approved" | "rejected";

export function AttendanceCorrectionsPage() {
  const [items, setItems] = useState<Correction[]>([]);
  const [status, setStatus] = useState<Filter>("pending");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [notEnabled, setNotEnabled] = useState(false);

  const load = async (filter = status) => {
    setLoading(true); setError(""); setNotEnabled(false);
    try {
      const result = await api<Response>(`/hrms/attendance/corrections?status=${encodeURIComponent(filter)}&limit=100`);
      setItems(result.items.filter(item=>!item.is_own_request));
      setTimezone(result.timezone);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") setNotEnabled(true);
      else setError(problem instanceof Error ? problem.message : "Could not load attendance corrections.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const decide = async (item: Correction, decision: "approved" | "rejected") => {
    const action = decision === "approved" ? "approve" : "reject";
    if (!window.confirm(`Are you sure you want to ${action} this attendance correction?`)) return;
    setBusyId(item.id); setError(""); setNotice("");
    try {
      await api(`/hrms/attendance/corrections/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: decision, decision_note: notes[item.id]?.trim() || null }),
      });
      setNotice(decision === "approved"
        ? "Correction approved and attendance updated."
        : "Correction rejected.");
      await load(status);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not review this correction.");
    } finally { setBusyId(""); }
  };

  if (notEnabled) return <>
    <PageHeading title="Attendance corrections" description="Review employee requests and keep changes accountable." />
    <section className="state-panel"><span className="state-icon"><ClipboardCheck size={25} /></span><h2>Attendance isn’t enabled</h2><p>Ask the workspace owner to review the available plans.</p></section>
  </>;

  return <>
    <PageHeading title="Attendance corrections" description="Review employee requests. Managers only see requests from their assigned teams." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="hr-toolbar">
      <label>Request status<select aria-label="Correction status filter" value={status} onChange={(event) => {
        const next = event.target.value as Filter; setStatus(next); void load(next);
      }}><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></label>
      <span className="schedule-timezone-note">Approved requests update the attendance record; decisions are audited.</span>
    </div>
    {loading ? <LoadingState label="Loading correction requests…" /> : items.length === 0
      ? <section className="panel"><EmptyState title={`No ${status} corrections`}>New employee requests will appear here.</EmptyState></section>
      : <section className="panel correction-review-list">
        {items.map((item) => <article className="correction-review-card" key={item.id}>
          <div className="correction-review-heading">
            <div><h2>{item.full_name}</h2><p>{item.employee_code} · {formatDate(item.work_date)}</p></div>
            <span className={`hr-status ${item.status}`}>{item.status}</span>
          </div>
          <div className="correction-request-details">
            <span><strong>Requested:</strong> {attendanceStatusName[item.requested_status]}</span>
            <span><strong>Time:</strong> {formatTime(item.check_in_at, timezone)} – {formatTime(item.check_out_at, timezone)}</span>
          </div>
          <p className="correction-reason">{item.reason}</p>
          {item.decision_note && <p className="correction-decision-note">Review note: {item.decision_note}</p>}
          {item.status === "pending" && <div className="correction-review-actions">
            <label>Decision note (optional)<input maxLength={1000} value={notes[item.id] ?? ""} onChange={(event) => setNotes({ ...notes, [item.id]: event.target.value })} /></label>
            <button className="primary-button" disabled={busyId === item.id} onClick={() => void decide(item, "approved")}><Check size={14} />Approve</button>
            <button className="secondary-button" disabled={busyId === item.id} onClick={() => void decide(item, "rejected")}><X size={14} />Reject</button>
          </div>}
        </article>)}
      </section>}
    <button className="secondary-button correction-refresh" onClick={() => void load(status)} disabled={loading}><RotateCcw size={14} />Refresh requests</button>
  </>;
}
