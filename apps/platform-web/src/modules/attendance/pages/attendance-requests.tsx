import { requestsOff } from "../../../lib/types";
import { useEffect, useState, type FormEvent } from "react";
import { Check, ClipboardList, Send, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type RequestType = "on_duty" | "work_from_home" | "comp_off" | "overtime";
type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";
type AttendanceRequest = {
  id: string;
  employee_id?: string;
  employee_code?: string;
  full_name?: string;
  request_type: RequestType;
  work_date: string;
  hours: string | number | null;
  reason: string;
  status: RequestStatus;
  decision_note: string | null;
  created_at: string;
  submitted_by?: string | null;
};
type Form = { request_type: RequestType; work_date: string; hours: string; reason: string };
const emptyForm: Form = { request_type: "on_duty", work_date: "", hours: "", reason: "" };
const requestNames: Record<RequestType, string> = {
  on_duty: "On-duty",
  work_from_home: "Work from home",
  comp_off: "Comp-off",
  overtime: "Overtime",
};
const localToday = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
};
const dateLabel = (value: string) => new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeZone: "UTC",
}).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));

export function AttendanceRequestsPage() {
  const session = useSession();
  const canSelf = ["employee", "manager"].includes(session.user?.role ?? "");
  const canReview = ["owner", "admin", "hr_admin", "manager"].includes(session.user?.role ?? "") ||
    Boolean(session.user?.permissionCodes?.includes("hrms.attendance.approve"));
  const [mine, setMine] = useState<AttendanceRequest[]>([]);
  const [reviewItems, setReviewItems] = useState<AttendanceRequest[]>([]);
  const [form, setForm] = useState<Form>({ ...emptyForm, work_date: localToday() });
  const [filter, setFilter] = useState<RequestStatus>("pending");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async (status = filter) => {
    setLoading(true);
    setError("");
    try {
      const requests: Promise<unknown>[] = [];
      if (canSelf) requests.push(api<{ items: AttendanceRequest[] }>("/hrms/attendance/requests/my"));
      else requests.push(Promise.resolve({ items: [] }));
      if (canReview) requests.push(api<{ items: AttendanceRequest[] }>(
        `/hrms/attendance/requests?status=${encodeURIComponent(status)}&limit=100`,
      ));
      else requests.push(Promise.resolve({ items: [] }));
      const [own, review] = await Promise.all(requests) as [
        { items: AttendanceRequest[] }, { items: AttendanceRequest[] },
      ];
      setMine(own.items);
      setReviewItems(review.items.filter(item => !session.user?.id || item.submitted_by !== session.user.id));
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") {
        setError("Attendance is not enabled for this workspace.");
      } else setError(problem instanceof Error ? problem.message : "Could not load attendance requests.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    const usesHours = form.request_type === "comp_off" || form.request_type === "overtime";
    try {
      await api("/hrms/attendance/requests", {
        method: "POST",
        body: JSON.stringify({
          request_type: form.request_type,
          work_date: form.work_date,
          hours: usesHours ? Number(form.hours) : null,
          reason: form.reason.trim(),
        }),
      });
      setForm({ ...emptyForm, work_date: localToday() });
      setNotice("Attendance request sent for approval.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not submit this request.");
    } finally { setBusy(false); }
  };

  const decide = async (item: AttendanceRequest, status: "approved" | "rejected") => {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/hrms/attendance/requests/${item.id}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status, decision_note: null }),
      });
      setNotice(status === "approved" ? "Request approved." : "Request rejected.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not review this request.");
    } finally { setBusy(false); }
  };

  return <div className="hrms-page">
    <PageHeading title="Attendance requests" description="Submit and review on-duty, work-from-home, comp-off, and overtime requests." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {canSelf && !requestsOff(session.user) && <section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>New request</h2><p>Requests are applied only after approval.</p></div><Send size={18} /></div>
      <form className="hr-form-grid" onSubmit={(event) => void submit(event)}>
        <label>Request type<select value={form.request_type} onChange={(event) => setForm({
          ...form, request_type: event.target.value as RequestType, hours: "",
        })}>{Object.entries(requestNames).map(([value, label]) =>
          <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Work date<input required type="date" value={form.work_date}
          onChange={(event) => setForm({ ...form, work_date: event.target.value })} /></label>
        {(form.request_type === "comp_off" || form.request_type === "overtime") &&
          <label>Hours<input required type="number" min="0.5" max="24" step="0.25"
            value={form.hours} onChange={(event) => setForm({ ...form, hours: event.target.value })} /></label>}
        <label className="hr-full-field">Reason<textarea required minLength={1} maxLength={1000}
          rows={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>
        {(form.request_type === "comp_off" || form.request_type === "overtime") &&
          <p className="hr-form-hint hr-full-field">
            {form.request_type === "comp_off"
              ? "Approved comp-off hours are converted to leave days using the configured full-day hours."
              : "Approved overtime hours are included in attendance month close for payroll."}
          </p>}
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Send size={14} />Submit request</button></div>
      </form>
    </section>}

    {canSelf && <section className="panel self-attendance-panel">
      <div className="section-heading"><div><h2>Your requests</h2><p>Approval history for your attendance requests.</p></div><ClipboardList size={18} /></div>
      {loading ? <LoadingState label="Loading your requests…" /> : mine.length === 0
        ? <EmptyState title="No attendance requests">Requests you submit will appear here.</EmptyState>
        : <div className="self-attendance-list">{mine.map((item) => <article className="self-attendance-row" key={item.id}>
          <div><strong>{requestNames[item.request_type]} · {dateLabel(item.work_date)}</strong>
            <small>{item.reason}{item.hours != null ? ` · ${item.hours} hours` : ""}</small>
            {item.decision_note && <small>Review note: {item.decision_note}</small>}</div>
          <span className={`hr-status ${item.status}`}>{item.status}</span>
        </article>)}</div>}
    </section>}

    {canReview && <section className="panel correction-review-list">
      <div className="section-heading"><div><h2>Requests to review</h2><p>Managers can review requests from their reporting teams.</p></div></div>
      <div className="hr-toolbar"><label>Status<select value={filter} onChange={(event) => {
        const status = event.target.value as RequestStatus;
        setFilter(status); void load(status);
      }}><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></label></div>
      {loading ? <LoadingState label="Loading requests for review…" /> : reviewItems.length === 0
        ? <EmptyState title={`No ${filter} requests`}>Requests from your team will appear here.</EmptyState>
        : reviewItems.map((item) => <article className="correction-review-card" key={item.id}>
          <div className="correction-review-heading"><div><h3>{item.full_name}</h3>
            <p>{item.employee_code} · {dateLabel(item.work_date)}</p></div>
            <span className={`hr-status ${item.status}`}>{item.status}</span></div>
          <p><strong>{requestNames[item.request_type]}</strong>{item.hours != null ? ` · ${item.hours} hours` : ""}</p>
          <p className="correction-reason">{item.reason}</p>
          {item.status === "pending" && <div className="correction-review-actions">
            <button className="primary-button" disabled={busy} onClick={() => void decide(item, "approved")}><Check size={14} />Approve</button>
            <button className="secondary-button" disabled={busy} onClick={() => void decide(item, "rejected")}><X size={14} />Reject</button>
          </div>}
        </article>)}
    </section>}
  </div>;
}
