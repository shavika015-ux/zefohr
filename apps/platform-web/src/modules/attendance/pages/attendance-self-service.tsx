import { REQUESTS_OFF, requestsOff } from "../../../lib/types";
import { useSession } from "../../../lib/session";
import { useEffect, useState, type FormEvent } from "react";
import { CalendarCheck2, Clock3, ClipboardCheck, Send } from "lucide-react";
import { Link } from "wouter";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import {
  attendanceStatuses, attendanceStatusName, formatDate,
  formatTime, todayInTimeZone, toIsoInTimeZone, type AttendanceStatus,
} from "./attendance-utils";

type AttendanceRecord = {
  id: string; work_date: string; status: AttendanceStatus;
  check_in_at: string | null; check_out_at: string | null; note: string | null;
  capture_method?: "manual" | "excel_import";
};
type Correction = {
  id: string; work_date: string; requested_status: AttendanceStatus;
  check_in_at: string | null; check_out_at: string | null; reason: string;
  request_status: "pending" | "approved" | "rejected"; decision_note: string | null;
  decided_at: string | null; created_at: string;
};
type SelfAttendance = {
  timezone: string;
  employee: { id: string; full_name: string; employee_code: string };
  records: AttendanceRecord[];
  corrections: Correction[];
};
type CorrectionForm = {
  work_date: string; status: AttendanceStatus; check_in_at: string; check_out_at: string; reason: string;
};
const emptyForm: CorrectionForm = {
  work_date: "", status: "present", check_in_at: "", check_out_at: "", reason: "",
};

function CorrectionStatus({ status }: { status: string }) {
  return <span className={`hr-status ${status}`}>{status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}</span>;
}

export function MyAttendancePage() {
  const off = requestsOff(useSession().user);
  const [data, setData] = useState<SelfAttendance | null>(null);
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [form, setForm] = useState<CorrectionForm>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [notEnabled, setNotEnabled] = useState(false);

  const load = async () => {
    setLoading(true); setError(""); setNotEnabled(false);
    try {
      const attendance = await api<SelfAttendance>("/hrms/attendance/my?limit=50");
      const zone = attendance.timezone || "Asia/Kolkata";
      setTimezone(zone);
      setData(attendance);
      setForm((current) => ({ ...current, work_date: current.work_date || todayInTimeZone(zone) }));
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") setNotEnabled(true);
      else setError(problem instanceof Error ? problem.message : "Could not load your attendance.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const submitCorrection = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      await api("/hrms/attendance/corrections", {
        method: "POST",
        body: JSON.stringify({
          work_date: form.work_date,
          status: form.status,
          check_in_at: toIsoInTimeZone(form.check_in_at, timezone),
          check_out_at: toIsoInTimeZone(form.check_out_at, timezone),
          reason: form.reason.trim(),
        }),
      });
      setForm({ ...emptyForm, work_date: todayInTimeZone(timezone) });
      setNotice("Correction request sent to your manager.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not submit correction request.");
    } finally { setBusy(false); }
  };

  const today = todayInTimeZone(timezone);
  if (notEnabled) return <>
    <PageHeading title="My attendance" description="Review your work records and request corrections." />
    <section className="state-panel"><span className="state-icon"><CalendarCheck2 size={25} /></span><h2>Attendance isn’t enabled</h2><p>Ask your workspace owner to review the available plans.</p></section>
  </>;

  return <>
    <PageHeading title="My attendance" description="Review your work records and request a correction when something is missing." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {loading ? <LoadingState label="Loading your attendance…" /> : <>
      {data && <section className="panel self-attendance-welcome">
        <div className="module-icon blue"><CalendarCheck2 size={18} /></div>
        <div><strong>{data.employee.full_name}</strong><small>{data.employee.employee_code} · Times shown in {timezone}</small></div>
      </section>}
      <section className="panel self-attendance-panel">
        <div className="section-heading"><div><h2>Request an attendance correction</h2><p>Your manager or HR reviews each request before any attendance record changes.</p></div><Send size={19} /></div>
        {off ? <p className="hr-form-hint">{REQUESTS_OFF}</p> : <form className="hr-form-grid" onSubmit={(event) => void submitCorrection(event)}>
          <label>Work date<input aria-label="Correction work date" required type="date" max={today} value={form.work_date} onChange={(event) => setForm({ ...form, work_date: event.target.value })} /></label>
          <label>Requested status<select value={form.status} onChange={(event) => setForm({
            ...form, status: event.target.value as AttendanceStatus,
            ...(["absent", "on_leave"].includes(event.target.value) ? { check_in_at: "", check_out_at: "" } : {}),
          })}>{attendanceStatuses.map((status) => <option key={status} value={status}>{attendanceStatusName[status]}</option>)}</select></label>
          <label>Check-in time<input type="datetime-local" value={form.check_in_at} onChange={(event) => setForm({ ...form, check_in_at: event.target.value })} /></label>
          <label>Check-out time<input type="datetime-local" value={form.check_out_at} onChange={(event) => setForm({ ...form, check_out_at: event.target.value })} /></label>
          <label className="hr-full-field">Reason for this correction<textarea required maxLength={1000} rows={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Send size={14} />Submit request</button></div>
        </form>}
      </section>
      <section className="panel self-attendance-panel">
        <div className="section-heading"><div><h2>Your attendance history</h2><p>Most recent work dates first.</p></div><Clock3 size={19} /></div>
        {!data?.records.length ? <EmptyState title="No attendance records yet">Your recorded workdays will appear here.</EmptyState>
          : <div className="self-attendance-list">{data.records.map((record) => <article className="self-attendance-row" key={record.id}>
             <div><strong>{formatDate(record.work_date)}</strong><small>{record.note || (record.capture_method === "excel_import" ? "Imported from monthly Excel" : "Manual attendance record")}</small></div>
            <span className={`hr-status ${record.status}`}>{attendanceStatusName[record.status]}</span>
            <small>{formatTime(record.check_in_at, timezone)} – {formatTime(record.check_out_at, timezone)}</small>
          </article>)}</div>}
      </section>
      <section className="panel self-attendance-panel">
        <div className="section-heading"><div><h2>Your correction requests</h2><p>Decisions are recorded by the workspace.</p></div><ClipboardCheck size={19} /></div>
        {!data?.corrections.length ? <EmptyState title="No correction requests">Requests and review outcomes will appear here.</EmptyState>
          : <div className="self-attendance-list">{data.corrections.map((item) => <article className="self-attendance-row correction-row" key={item.id}>
            <div><strong>{formatDate(item.work_date)} · {attendanceStatusName[item.requested_status]}</strong><small>{item.reason}</small>{item.decision_note && <small>Review note: {item.decision_note}</small>}</div>
            <CorrectionStatus status={item.request_status} />
          </article>)}</div>}
      </section>
    </>}
  </>;
}

type TeamSummary = {
  active_employees: number; marked: number; present: number; absent: number; half_day: number; on_leave: number;
};
type TeamData = {
  work_date: string;
  timezone: string;
  manager: { full_name: string };
  summary: TeamSummary;
  items: Array<{
    employee_id: string; employee_code: string; full_name: string; job_title: string | null;
    department_name: string | null; attendance_id: string | null; status: AttendanceStatus | null;
    check_in_at: string | null; check_out_at: string | null; note: string | null;
  }>;
};

export function TeamAttendancePage() {
  const [date, setDate] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [data, setData] = useState<TeamData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async (workDate = date) => {
    setLoading(true); setError("");
    try {
      const suffix = workDate ? `?work_date=${encodeURIComponent(workDate)}` : "";
      const result = await api<TeamData>(`/hrms/attendance/team${suffix}`);
      setData(result);
      setTimezone(result.timezone);
      setDate(result.work_date);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load your team’s attendance.");
    } finally { setLoading(false); }
  };

  useEffect(() => {
    void load("");
  }, []);

  return <>
    <PageHeading title="Team attendance" description="A manager view of attendance for your assigned reporting team only." action={<Link className="secondary-button" href="/attendance-corrections">Review corrections</Link>} />
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="hr-toolbar"><label>Work date<input aria-label="Team attendance date" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label><button className="secondary-button" onClick={() => void load(date)}>Apply</button><span className="schedule-timezone-note">Times in {timezone}</span></div>
    {loading ? <LoadingState label="Loading team attendance…" /> : data && <>
      <div className="hr-stat-grid attendance-stats">
        <div className="hr-stat-card"><span>Assigned team</span><strong>{data.summary.active_employees}</strong></div>
        <div className="hr-stat-card"><span>Marked</span><strong>{data.summary.marked}</strong></div>
        <div className="hr-stat-card"><span>Present</span><strong>{data.summary.present}</strong></div>
        <div className="hr-stat-card"><span>Absent</span><strong>{data.summary.absent}</strong></div>
        <div className="hr-stat-card"><span>Half day</span><strong>{data.summary.half_day}</strong></div>
        <div className="hr-stat-card"><span>On leave</span><strong>{data.summary.on_leave}</strong></div>
      </div>
      <section className="panel team-attendance-panel">
        <div className="section-heading"><div><h2>{data.manager.full_name}’s team</h2><p>{formatDate(data.work_date)} · team membership is resolved by the reporting structure.</p></div></div>
        {!data.items.length ? <EmptyState title="No assigned employees">Employees who report to you will appear here.</EmptyState>
          : <div className="attendance-list">{data.items.map((item) => <article className="attendance-row" key={item.employee_id}>
            <div className="attendance-person"><span className="module-icon blue"><Clock3 size={18} /></span><div><strong>{item.full_name}</strong><small>{item.employee_code}{item.department_name ? ` · ${item.department_name}` : ""}</small></div></div>
            <div className="attendance-meta">{item.status ? <><span className={`hr-status ${item.status}`}>{attendanceStatusName[item.status]}</span><small>{formatTime(item.check_in_at, timezone)} – {formatTime(item.check_out_at, timezone)}</small></> : <span className="attendance-unmarked">Not marked</span>}</div>
          </article>)}</div>}
      </section>
    </>}
  </>;
}
