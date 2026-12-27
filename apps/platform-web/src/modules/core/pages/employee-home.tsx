import { REQUESTS_OFF, requestsOff } from "../../../lib/types";
import { useSession } from "../../../lib/session";
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowDownToLine, ArrowRight, CalendarDays, Check,
  Clock3, FileText, LockKeyhole, MapPin, ShieldCheck, Timer, UserRound,
} from "lucide-react";
import { Link } from "wouter";
import { ApiError, api, apiResponse, downloadBlob } from "../../../lib/api";
import { LoadingState } from "../../../components/ui";
import "./employee-home.css";

type Loadable<T> = { value?: T; error?: string };
type Employee = {
  employee_code: string;
  full_name: string;
  job_title: string | null;
  department_name: string | null;
  designation_name: string | null;
  location_name: string | null;
  manager_name: string | null;
  employment_type: string;
  status: string;
  hire_date: string | null;
};
type ProfileResponse = { employee: Employee };
type ApprovalStatus = "not_submitted" | "working" | "submitted" | "approved" | "rejected" | "missing_punch_out";
type AttendanceRecord = {
  id: string; work_date: string; status: string; check_in_at: string | null; check_out_at: string | null;
  capture_method?: string; worked_minutes?: number; approval_status?: ApprovalStatus;
  approval_comment?: string | null; missed_punch_out?: boolean;
};
type TodayPunchSummary = {
  sessions: Array<{ id: string; punch_type: "in" | "out"; punched_at: string; source?: string }>;
  completed_minutes: number;
  completed_session_count: number;
  open_session_started_at: string | null;
  approval_status: ApprovalStatus;
  approval_comment: string | null;
  missed_punch_out: boolean;
};
type AttendanceResponse = {
  timezone: string;
  today?: string;
  employee: { full_name: string };
  records: AttendanceRecord[];
  corrections: Array<{ id: string; request_status: string; work_date: string }>;
  today_punch?: TodayPunchSummary;
};
type HolidayResponse = { timezone: string; items: Array<{ id: string; holiday_date: string; name: string }> };
type PunchResponse = {
  timezone: string;
  work_date: string;
  record: AttendanceRecord;
  worked_minutes: number;
  worked_label?: string;
  open_session_started_at?: string | null;
  punch_state: "not_started" | "working" | "submitted" | "finished";
  approval_status?: ApprovalStatus;
};
type BalanceResponse = {
  timezone: string; as_of: string;
  items: Array<{ id: string; code: string; name: string; available_days: number | null; used_days: number; configured: boolean }>;
};
type LeaveRequest = {
  id: string; leave_type: string; starts_on: string; ends_on: string; status: string;
  reason?: string; decision_note?: string | null;
};
type MyLeaveResponse = { timezone?: string; items: LeaveRequest[] };
type LeaveTypesResponse = { items: Array<{ code: string; name: string }> };
type TasksResponse = { items: Array<{ id: string; title: string; due_date: string | null; status: "not_started" | "in_progress" | "completed" }> };
type PayrollResponse = { items: Array<{ run_id: string; period_start: string; period_end: string; locked_at: string }>; hidden?: boolean };
type DocumentsResponse = { items: Array<{ id: string; document_type_name: string; file_name: string; media_type: string; byte_size: number; created_at: string }> };
type TabKey = "today" | "leave" | "documents" | "profile";
type Form = { leave_type: string; starts_on: string; ends_on: string; reason: string };
const blankForm: Form = { leave_type: "", starts_on: "", ends_on: "", reason: "" };

async function loadCard<T>(path: string): Promise<Loadable<T>> {
  try { return { value: await api<T>(path) }; }
  catch (error) {
    return { error: error instanceof ApiError && error.code === "MODULE_NOT_ENABLED"
      ? "This feature is not enabled for your workspace."
      : error instanceof Error ? error.message : "Could not load this information." };
  }
}
const dateInZone = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const dateLabel = (value: string, timeZone = "UTC", options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
const timeLabel = (value: string | null, timeZone: string) => value
  ? new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(value))
  : "—";
const statusLabel = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const initials = (value: string) => value.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const formatHoursMinutes = (minutes: number) => {
  const safe = Math.max(0, Math.floor(minutes));
  return `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, "0")}m`;
};
const approvalBadgeLabel = (status: ApprovalStatus) => {
  if (status === "working") return "Working";
  if (status === "submitted") return "Submitted for approval";
  if (status === "approved") return "Approved";
  if (status === "rejected") return "Rejected";
  if (status === "missing_punch_out") return "Missing punch-out";
  return "Not submitted";
};
const shortDateRange = (start: string, end: string, timezone = "UTC") =>
  `${dateLabel(start, timezone, { day: "numeric", month: "short" })}${start.slice(0, 10) === end.slice(0, 10) ? "" : ` – ${dateLabel(end, timezone, { day: "numeric", month: "short" })}`}`;

export function EmployeeHomePage({ canPunch = false }: { canPunch?: boolean }) {
  const off = requestsOff(useSession().user);
  const [profile, setProfile] = useState<Loadable<ProfileResponse>>({});
  const [attendance, setAttendance] = useState<Loadable<AttendanceResponse>>({});
  const [holidays, setHolidays] = useState<Loadable<HolidayResponse>>({});
  const [balances, setBalances] = useState<Loadable<BalanceResponse>>({});
  const [leave, setLeave] = useState<Loadable<MyLeaveResponse>>({});
  const [leaveTypes, setLeaveTypes] = useState<Loadable<LeaveTypesResponse>>({});
  const [tasks, setTasks] = useState<Loadable<TasksResponse>>({});
  const [payroll, setPayroll] = useState<Loadable<PayrollResponse>>({});
  const [documents, setDocuments] = useState<Loadable<DocumentsResponse>>({});
  const [activeTab, setActiveTab] = useState<TabKey>("today");
  const [loading, setLoading] = useState(true);
  const [punching, setPunching] = useState(false);
  const [punchState, setPunchState] = useState<PunchResponse["punch_state"] | null>(null);
  const [workedMinutes, setWorkedMinutes] = useState<number | null>(null);
  const [clock, setClock] = useState(() => new Date());
  const [form, setForm] = useState<Form>(blankForm);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [openingDocument, setOpeningDocument] = useState<string | null>(null);
  const [downloadingPayslip, setDownloadingPayslip] = useState<string | null>(null);

  const refresh = async () => {
    const now = new Date();
    const today = dateInZone(now, attendance.value?.timezone || "Asia/Kolkata");
    const horizon = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 90);
    const from = dateInZone(now, attendance.value?.timezone || "Asia/Kolkata");
    const to = dateInZone(horizon, attendance.value?.timezone || "Asia/Kolkata");
    const results = await Promise.all([
      loadCard<ProfileResponse>("/hrms/core/employees/me"),
      loadCard<AttendanceResponse>("/hrms/attendance/my?limit=31"),
      loadCard<HolidayResponse>(`/hrms/attendance/my/holidays?from=${from}&to=${to}`),
      loadCard<BalanceResponse>("/hrms/leave/my/balances"),
      loadCard<MyLeaveResponse>("/hrms/leave/my"),
      loadCard<LeaveTypesResponse>("/hrms/leave/my/types"),
      loadCard<TasksResponse>("/hrms/core/onboarding/my-tasks"),
      loadCard<PayrollResponse>("/hrms/payroll/my/periods"),
      loadCard<DocumentsResponse>("/hrms/core/employees/me/documents"),
    ]);
    setProfile(results[0]); setAttendance(results[1]); setHolidays(results[2]); setBalances(results[3]);
    setLeave(results[4]); setLeaveTypes(results[5]); setTasks(results[6]); setPayroll(results[7]); setDocuments(results[8]);
    const types = results[5].value?.items ?? [];
    setForm((current) => ({ ...current, leave_type: current.leave_type || types[0]?.code || "" }));
    const todayPunch = results[1].value?.today_punch;
    if (todayPunch) {
      setPunchState(todayPunch.open_session_started_at ? "working" : todayPunch.completed_session_count > 0 ? "submitted" : "not_started");
      setWorkedMinutes(todayPunch.completed_minutes);
    } else {
      const todayRecord = results[1].value?.records.find((record) => record.work_date.slice(0, 10) === today);
      if (todayRecord) setPunchState(todayRecord.check_out_at ? "submitted" : todayRecord.check_in_at ? "working" : "not_started");
      else setPunchState("not_started");
    }
    setLoading(false);
  };
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const employee = profile.value?.employee;
  const timezone = attendance.value?.timezone || holidays.value?.timezone || balances.value?.timezone || "Asia/Kolkata";
  const today = dateInZone(clock, timezone);
  const todayRecord = attendance.value?.records.find((record) => record.work_date.slice(0, 10) === today);
  const todayPunch = attendance.value?.today_punch;
  const openSessionStart = todayPunch?.open_session_started_at ?? (todayRecord?.check_in_at && !todayRecord.check_out_at ? todayRecord.check_in_at : null);
  const isWorkingNow = Boolean(openSessionStart) || punchState === "working";
  const todayApprovalStatus: ApprovalStatus = isWorkingNow
    ? "working"
    : (todayPunch?.approval_status ?? todayRecord?.approval_status ?? "not_submitted");
  const isApprovedLocked = todayApprovalStatus === "approved";
  const needsRegularization = todayApprovalStatus === "rejected" || todayApprovalStatus === "missing_punch_out";
  const externallyRecordedAttendance = Boolean(todayRecord?.capture_method && todayRecord.capture_method !== "employee_punch");
  const completedMinutesToday = todayPunch?.completed_minutes ?? todayRecord?.worked_minutes ?? workedMinutes ?? 0;
  const liveSessionMinutes = isWorkingNow && openSessionStart
    ? Math.max(0, Math.floor((clock.getTime() - new Date(openSessionStart).getTime()) / 60000))
    : 0;
  const displayedWorkedMinutes = completedMinutesToday + liveSessionMinutes;
  const nowLabel = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: timezone }).format(clock);
  const todayFullDate = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: timezone }).format(clock);
  const balanceItems = balances.value?.items.filter((item) => item.configured) ?? [];
  const totalAvailable = balanceItems.reduce((total, item) => total + (item.available_days ?? 0), 0);
  const pendingCount = (leave.value?.items.filter((item) => item.status === "pending").length ?? 0)
    + (attendance.value?.corrections.filter((item) => item.request_status === "pending").length ?? 0);
  const nextHoliday = holidays.value?.items.filter((item) => item.holiday_date.slice(0, 10) >= today)
    .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))[0];
  const upcomingHolidays = holidays.value?.items.filter((item) => item.holiday_date.slice(0, 10) >= today)
    .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)).slice(0, 4) ?? [];
  const weekDays = useMemo(() => {
    const base = new Date(`${today}T12:00:00Z`);
    const weekday = base.getUTCDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(base);
      day.setUTCDate(base.getUTCDate() + mondayOffset + index);
      return day.toISOString().slice(0, 10);
    });
  }, [today]);
  const weeklyRecords = attendance.value?.records
    .filter((record) => record.work_date.slice(0, 10) >= weekDays[0] && record.work_date.slice(0, 10) <= weekDays[6]) ?? [];
  const weeklyMinutes = weeklyRecords.reduce((total, record) => total + (record.worked_minutes ?? 0), 0);
  const weekPeakMinutes = Math.max(1, ...weeklyRecords.map((record) => record.worked_minutes ?? 0));
  const lockedStatements = payroll.value?.items.filter((statement) => Boolean(statement.locked_at)) ?? [];
  const role = employee?.job_title || employee?.designation_name;
  const greetingHour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: timezone }).format(clock));
  const greeting = greetingHour < 12 ? "Good morning" : greetingHour < 17 ? "Good afternoon" : "Good evening";

  const performPunch = async () => {
    if (punching || isApprovedLocked) return;
    setPunching(true); setError(""); setMessage("");
    try {
      const action = isWorkingNow ? "out" : "in";
      const result = await api<PunchResponse>("/hrms/attendance/my/punch", {
        method: "POST", body: JSON.stringify({ action }),
      });
      setPunchState(result.punch_state);
      setWorkedMinutes(result.worked_minutes);
      setAttendance(await loadCard<AttendanceResponse>("/hrms/attendance/my?limit=31"));
      setMessage(action === "in"
        ? "You are punched in."
        : `Punched out. Total worked today: ${formatHoursMinutes(result.worked_minutes)} — submitted for manager approval.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update your attendance.");
    } finally { setPunching(false); }
  };
  const submitLeave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSubmitting(true); setError(""); setMessage("");
    try {
      await api<LeaveRequest>("/hrms/leave/my", { method: "POST", body: JSON.stringify(form) });
      setForm({ ...blankForm, leave_type: leaveTypes.value?.items[0]?.code ?? "" });
      setMessage("Your leave request has been submitted.");
      setLeave(await loadCard<MyLeaveResponse>("/hrms/leave/my"));
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not submit your leave request."); }
    finally { setSubmitting(false); }
  };
  const cancelLeave = async (request: LeaveRequest) => {
    setSubmitting(true); setError(""); setMessage("");
    try {
      await api(`/hrms/leave/requests/${encodeURIComponent(request.id)}/cancel`, { method: "POST", body: JSON.stringify({}) });
      setMessage("Your request was cancelled.");
      setLeave(await loadCard<MyLeaveResponse>("/hrms/leave/my"));
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not cancel this request."); }
    finally { setSubmitting(false); }
  };
  const openDocument = async (document: NonNullable<DocumentsResponse["items"]>[number]) => {
    setOpeningDocument(document.id); setError("");
    try {
      const response = await apiResponse(`/hrms/core/employees/me/documents/${encodeURIComponent(document.id)}/content`);
      const blob = await response.blob();
      downloadBlob(blob, document.file_name);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not open this document."); }
    finally { setOpeningDocument(null); }
  };
  const downloadPayslip = async (statement: NonNullable<PayrollResponse["items"]>[number]) => {
    setDownloadingPayslip(statement.run_id); setError(""); setMessage("");
    try {
      const response = await apiResponse(`/hrms/payroll/my/${encodeURIComponent(statement.run_id)}/payslip`);
      downloadBlob(await response.blob(), `zefohr-payslip-${statement.period_start.slice(0, 7)}.pdf`);
      setMessage("Your payslip has been downloaded.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not download this payslip.");
    } finally { setDownloadingPayslip(null); }
  };
  const tabList: Array<{ key: TabKey; label: string }> = [
    { key: "today", label: "Today" }, { key: "leave", label: "Leave" },
    { key: "documents", label: "Payslips & documents" }, { key: "profile", label: "My profile" },
  ];
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: TabKey) => {
    const index = tabList.findIndex((tab) => tab.key === current);
    const next = event.key === "ArrowRight" ? (index + 1) % tabList.length : event.key === "ArrowLeft" ? (index - 1 + tabList.length) % tabList.length : -1;
    if (next >= 0) {
      event.preventDefault(); setActiveTab(tabList[next].key);
      document.getElementById(`employee-tab-${tabList[next].key}`)?.focus();
    }
  };
  const weekRecord = (day: string) => attendance.value?.records.find((record) => record.work_date.slice(0, 10) === day);

  return (
    <main className="employee-dashboard">
      {loading ? <LoadingState label="Loading your workspace…" /> : (
        <>
          <section className="employee-dashboard-hero" aria-label="Your employee workspace">
            <div className="employee-dashboard-hero-copy">
              <span className="employee-dashboard-hero-label"><i /> YOUR ZEFOHR WORKSPACE</span>
               <h1><span className="employee-greeting-highlight">{greeting},</span><br /><strong>{employee?.full_name.trim().split(/\s+/)[0] || "there"}.</strong></h1>
              <p>A clear view of what matters to you today.</p>
              <div className="employee-dashboard-hero-actions">
                <a className="employee-dashboard-primary-action" href="#employee-tabs" onClick={() => setActiveTab("today")}>View my attendance <ArrowRight size={15} /></a>
                <a className="employee-dashboard-secondary-action" href="#employee-tabs" onClick={() => setActiveTab("leave")}>Plan time away</a>
              </div>
              <div className="employee-dashboard-hero-meta">
                {employee?.department_name && <span>{employee.department_name}</span>}
                {employee?.location_name && <><i /> <span><MapPin size={13} />{employee.location_name}</span></>}
              </div>
            </div>
            <div className="employee-dashboard-hero-art" aria-hidden="true">
              <div className="employee-dashboard-orbit orbit-one" /><div className="employee-dashboard-orbit orbit-two" />
              <div className="employee-dashboard-sun" />
              <div className="employee-dashboard-art-card"><ShieldCheck size={17} /><span><b>Just for you</b><small>Your own work, leave and pay details</small></span><Check size={16} /></div>
              <span className="employee-dashboard-art-note">Your workday,<br />at your own pace.</span>
            </div>
          </section>

          {profile.error && <p className="employee-alert" role="alert">{profile.error}</p>}
          {employee && <section className="employee-profile-strip" aria-label="Your profile summary">
            <span className="employee-avatar" aria-hidden="true">{initials(employee.full_name)}</span>
            <div className="employee-profile-name"><span>YOUR PROFILE</span><strong>{employee.full_name}</strong><small>{[role, employee.department_name].filter(Boolean).join(" · ") || "Role details not set"}</small></div>
            <div className="employee-profile-detail"><span>EMPLOYEE ID</span><strong>{employee.employee_code}</strong></div>
            <div className="employee-profile-detail"><span>START DATE</span><strong>{employee.hire_date ? dateLabel(employee.hire_date, timezone) : "Not recorded"}</strong></div>
            <div className="employee-profile-private"><LockKeyhole size={15} /><span>Your personal<br />records only</span></div>
          </section>}

          {error && <div className="employee-alert" role="alert">{error}<button type="button" onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}
          {message && <div className="employee-notice" role="status">{message}<button type="button" onClick={() => setMessage("")} aria-label="Dismiss message">×</button></div>}

          <section className="employee-punch-card" aria-label="Attendance punch">
            <div className="employee-punch-time">
              <span>Local time</span>
              <strong>{nowLabel}</strong>
              <small>{todayFullDate}</small>
            </div>
            <div className="employee-punch-status" aria-live="polite">
              {off ? <>{REQUESTS_OFF}</> : !canPunch ? <>Attendance access is view-only.</>
                : attendance.error ? <>Attendance is currently unavailable.</>
                : externallyRecordedAttendance ? <>Attendance was entered by your HR team.</>
                : isWorkingNow ? <>Punched in at <strong>{timeLabel(openSessionStart, timezone)}</strong></>
                : todayApprovalStatus === "approved" ? <>Today’s attendance is approved and locked.</>
                : todayApprovalStatus === "rejected" ? <>Your attendance was rejected{todayPunch?.approval_comment ? `: “${todayPunch.approval_comment}”` : "."} <Link className="employee-regularize-link" href="/my-attendance">Request regularization <ArrowRight size={12} /></Link></>
                : todayApprovalStatus === "missing_punch_out" ? <>Session closed at shift end due to missing punch-out. <Link className="employee-regularize-link" href="/my-attendance">Regularize now <ArrowRight size={12} /></Link></>
                : todayApprovalStatus === "submitted" ? <>Submitted for manager approval{todayPunch?.completed_session_count ? ` · ${todayPunch.completed_session_count} ${todayPunch.completed_session_count === 1 ? "session" : "sessions"}` : ""}.</>
                : <>You haven’t punched in today.</>}
            </div>
            <div className="employee-punch-controls">
              <div className="employee-punch-hours">
                <span>Hours today</span>
                <strong>{formatHoursMinutes(displayedWorkedMinutes)}</strong>
              </div>
              <span className={`employee-approval-pill ${todayApprovalStatus}`}>{approvalBadgeLabel(todayApprovalStatus)}</span>
              {canPunch && <button
                className={`employee-punch-button ${isWorkingNow ? "punch-out" : ""}`}
                onClick={() => void performPunch()}
                disabled={punching || isApprovedLocked || externallyRecordedAttendance || Boolean(attendance.error)}
                type="button"
              >
                {punching ? "Updating…" : externallyRecordedAttendance ? "Recorded by HR" : isApprovedLocked ? "Approved" : isWorkingNow ? "Punch out" : "Punch in"}
              </button>}
            </div>
            {needsRegularization && !canPunch && !off && <Link className="employee-regularize-link" href="/my-attendance">Request regularization <ArrowRight size={12} /></Link>}
          </section>

          <section className="employee-kpis" aria-label="Your key information">
            <article className="employee-kpi teal"><span>Pending approvals</span><strong>{leave.error || attendance.error ? "—" : pendingCount}</strong><small>Your leave and attendance requests</small></article>
            <article className="employee-kpi gold"><span>Leave balance</span><strong>{balances.error ? "—" : Number.isInteger(totalAvailable) ? totalAvailable : totalAvailable.toFixed(1)}</strong><small>Days across types</small></article>
            <article className="employee-kpi rust"><span>Hours this week</span><strong>{attendance.error || !weeklyRecords.length ? "—" : formatHoursMinutes(weeklyMinutes)}</strong><small>From recorded attendance</small></article>
            <article className="employee-kpi navy"><span>Next holiday</span><strong>{nextHoliday ? dateLabel(nextHoliday.holiday_date, timezone, { day: "numeric", month: "short" }) : holidays.error ? "—" : "None"}</strong><small>{nextHoliday?.name || (holidays.error ? "Unavailable" : "No upcoming holidays")}</small></article>
          </section>

          <div className="employee-tabs" id="employee-tabs" role="tablist" aria-label="Employee workspace sections">
            {tabList.map((tab) => <button key={tab.key} id={`employee-tab-${tab.key}`} role="tab" aria-selected={activeTab === tab.key} aria-controls="employee-workspace-panel" tabIndex={activeTab === tab.key ? 0 : -1} onClick={() => setActiveTab(tab.key)} onKeyDown={(event) => onTabKeyDown(event, tab.key)}>{tab.label}</button>)}
          </div>

          <section className="employee-tab-panel" id="employee-workspace-panel" role="tabpanel" aria-labelledby={`employee-tab-${activeTab}`} tabIndex={0}>
            {activeTab === "today" && <div className="employee-content-grid">
              <article className="employee-panel-card attendance-panel">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">YOUR WEEK</span><h2>Hours worked this week</h2></div><span>{attendance.error ? "Unavailable" : weeklyRecords.length ? formatHoursMinutes(weeklyMinutes) : "No records yet"}</span></div>
                {attendance.error ? <div className="employee-empty"><p>{attendance.error}</p><button type="button" onClick={() => void refresh()}>Try again</button></div> :
                  <div className="employee-week employee-week-chart">
                    {weekDays.map((day) => {
                      const record = weekRecord(day);
                      const dayDate = new Date(`${day}T12:00:00Z`);
                      const weekday = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(dayDate);
                      const isFuture = day > today;
                      const minutes = record?.worked_minutes;
                      return <div className={`employee-week-day ${record ? statusClass(record.status) : isFuture ? "upcoming" : "missing"}`} key={day}>
                        <span className="employee-week-hours">{minutes === undefined ? "—" : formatHoursMinutes(minutes)}</span>
                        <i aria-hidden="true" style={{ height: minutes === undefined ? "3px" : `${Math.max(5, Math.round(minutes / weekPeakMinutes * 92))}px` }} />
                        <strong>{weekday}</strong>
                        <small>{record ? statusLabel(record.status) : isFuture ? "Upcoming" : "No record"}</small>
                      </div>;
                    })}
                  </div>}
                <div className="employee-attendance-details">
                  <span><Timer size={14} /> Today</span>
                  {todayRecord ? <><strong>{statusLabel(todayRecord.status)}</strong><small>{todayRecord.check_in_at ? `In ${timeLabel(todayRecord.check_in_at, timezone)}` : "No check-in"}{todayRecord.check_out_at ? ` · Out ${timeLabel(todayRecord.check_out_at, timezone)}` : ""}</small></> : <small>No attendance record for today.</small>}
                  <Link href="/my-attendance">Full attendance <ArrowRight size={13} /></Link>
                </div>
              </article>
              <article className="employee-panel-card holiday-panel">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">MARK YOUR CALENDAR</span><h2>Upcoming holidays</h2></div><CalendarDays size={17} /></div>
                {holidays.error ? <div className="employee-empty"><p>{holidays.error}</p><button type="button" onClick={() => void refresh()}>Try again</button></div> : upcomingHolidays.length ? <div className="employee-holiday-list">
                  {upcomingHolidays.map((holiday) => <div className="employee-holiday-row" key={holiday.id}><span className="employee-holiday-date">{dateLabel(holiday.holiday_date, timezone, { day: "2-digit", month: "short" })}</span><div><strong>{holiday.name}</strong><small>{new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: timezone }).format(new Date(`${holiday.holiday_date.slice(0, 10)}T12:00:00Z`))}</small></div><ArrowRight size={14} /></div>)}
                </div> : <div className="employee-empty"><p>No upcoming holidays in the next 90 days.</p></div>}
              </article>
              {tasks.value?.items.length ? <article className="employee-panel-card employee-onboarding">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">YOUR NEXT STEPS</span><h2>Onboarding</h2></div><Link href="/my-onboarding">View tasks <ArrowRight size={13} /></Link></div>
                {tasks.value.items.filter((task) => task.status !== "completed").slice(0, 3).map((task) => <Link className="employee-task-row" key={task.id} href="/my-onboarding"><span className="employee-task-mark" /><span><strong>{task.title}</strong><small>{task.due_date ? `Due ${dateLabel(task.due_date, timezone)}` : statusLabel(task.status)}</small></span><ArrowRight size={14} /></Link>)}
                {tasks.value.items.every((task) => task.status === "completed") && <p className="employee-muted">You have completed all assigned tasks.</p>}
              </article> : tasks.error ? <article className="employee-panel-card"><div className="employee-panel-heading"><h2>Onboarding</h2></div><p className="employee-muted">{tasks.error}</p></article> : null}
            </div>}

            {activeTab === "leave" && <div className="employee-content-grid leave-content">
              <article className="employee-panel-card">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">TIME AWAY</span><h2>Leave balances</h2></div></div>
                {balances.error ? <div className="employee-empty"><p>{balances.error}</p><button type="button" onClick={() => void refresh()}>Try again</button></div> : balanceItems.length ? <div className="employee-balance-list">
                  {balanceItems.map((item, index) => {
                    const max = (item.available_days ?? 0) + item.used_days;
                    const percent = max > 0 ? Math.min(100, Math.max(0, (item.available_days ?? 0) / max * 100)) : 0;
                    return <div className={`employee-balance-item tone-${index % 3}`} key={item.id}>
                      <div className="employee-balance-label"><strong>{item.name}</strong><span>{item.available_days === null ? "Not configured" : `${item.available_days} days available`}</span></div>
                      <div className="employee-balance-track" aria-label={`${item.name}: ${item.available_days ?? "not configured"} days available`}><span style={{ width: `${percent}%` }} /></div>
                      <small>{item.used_days} used{item.available_days !== null ? ` · ${item.available_days} remaining` : ""}</small>
                    </div>;
                  })}
                </div> : <div className="employee-empty"><p>No leave balances are configured for your account.</p></div>}
              </article>
              <article className="employee-panel-card">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">MAKE A REQUEST</span><h2>Request leave</h2></div></div>
                {off ? <p className="employee-muted">{REQUESTS_OFF}</p> : leaveTypes.error ? <p className="employee-muted">{leaveTypes.error}</p> : leaveTypes.value?.items.length ? <form className="employee-leave-form" onSubmit={(event) => void submitLeave(event)}>
                  <label>Leave type<select required value={form.leave_type} onChange={(event) => setForm({ ...form, leave_type: event.target.value })}><option value="">Choose a type</option>{leaveTypes.value.items.map((type) => <option key={type.code} value={type.code}>{type.name}</option>)}</select></label>
                  <div className="employee-date-fields"><label>From<input type="date" required value={form.starts_on} onChange={(event) => setForm({ ...form, starts_on: event.target.value, ends_on: form.ends_on && form.ends_on < event.target.value ? "" : form.ends_on })} /></label><label>Through<input type="date" required min={form.starts_on || undefined} value={form.ends_on} onChange={(event) => setForm({ ...form, ends_on: event.target.value })} /></label></div>
                  <label>Reason<textarea required maxLength={1000} rows={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>
                  <button type="submit" className="employee-submit-button" disabled={submitting || !form.leave_type}>{submitting ? "Submitting…" : "Submit request"}<ArrowRight size={14} /></button>
                </form> : <div className="employee-empty"><p>No leave types are available. Contact your HR team to configure a policy.</p></div>}
              </article>
              <article className="employee-panel-card employee-requests">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">YOUR HISTORY</span><h2>Leave requests</h2></div><span className="employee-count">{leave.value?.items.length ?? 0}</span></div>
                {leave.error ? <div className="employee-empty"><p>{leave.error}</p><button type="button" onClick={() => void refresh()}>Try again</button></div> : leave.value?.items.length ? <div className="employee-request-list">
                  {leave.value.items.map((request) => <article className="employee-request-row" key={request.id}><div><strong>{leaveTypes.value?.items.find((type) => type.code === request.leave_type)?.name || request.leave_type}</strong><small>{shortDateRange(request.starts_on, request.ends_on, timezone)}</small>{request.reason && <p>{request.reason}</p>}</div><span className={`employee-status ${statusClass(request.status)}`}>{statusLabel(request.status)}</span>{request.status === "pending" && <button type="button" className="employee-cancel-button" disabled={submitting} onClick={() => void cancelLeave(request)}>Cancel</button>}</article>)}
                </div> : <div className="employee-empty"><p>No leave requests yet. Requests you submit will appear here.</p></div>}
              </article>
            </div>}

            {activeTab === "documents" && <div className="employee-content-grid documents-content">
              <article className="employee-panel-card payslips-panel">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">PRIVATE PAYROLL</span><h2>My payslips</h2></div><LockKeyhole size={15} /></div>
                {payroll.error ? <div className="employee-empty"><p>{payroll.error}</p><button type="button" onClick={() => void refresh()}>Try again</button></div> : lockedStatements.length ? <div className="employee-statement-list">
                  {lockedStatements.map((statement) => {
                    const period = dateLabel(statement.period_start, timezone, { month: "short", year: "numeric" });
                    return <div className="employee-statement" key={statement.run_id}>
                      <div><strong>{period}</strong><small>{shortDateRange(statement.period_start, statement.period_end, timezone)}</small></div>
                      <button
                        type="button"
                        className="employee-payslip-download"
                        aria-label={`Download payslip for ${period}`}
                        disabled={Boolean(downloadingPayslip)}
                        onClick={() => void downloadPayslip(statement)}
                      >
                        <ArrowDownToLine size={13} />
                        {downloadingPayslip === statement.run_id ? "Preparing…" : "Download payslip"}
                      </button>
                    </div>;
                  })}
                </div> : <div className="employee-empty"><p>{payroll.value?.hidden ? "Your company does not show payslips here. Contact payroll for a copy." : "No locked payslips are available yet."}</p></div>}
                <div className="employee-private-note"><LockKeyhole size={11} />Visible only to your linked employee account</div>
              </article>
              <article className="employee-panel-card">
                <div className="employee-panel-heading"><div><span className="employee-eyebrow">YOUR FILES</span><h2>Documents</h2></div><FileText size={17} /></div>
                {documents.error ? <div className="employee-empty"><p>{documents.error}</p><button type="button" onClick={() => void refresh()}>Try again</button></div> : documents.value?.items.length ? <div className="employee-document-list">
                  {documents.value.items.map((file) => <div className="employee-document-row" key={file.id}><span className="employee-document-icon"><FileText size={16} /></span><div><strong>{file.document_type_name}</strong><small>{file.file_name} · {dateLabel(file.created_at, timezone, { day: "numeric", month: "short", year: "numeric" })}</small></div><button type="button" aria-label={`Download ${file.file_name}`} disabled={openingDocument === file.id} onClick={() => void openDocument(file)}>{openingDocument === file.id ? "Opening…" : <><ArrowDownToLine size={15} /><span>View</span></>}</button></div>)}
                </div> : <div className="employee-empty"><p>Your documents will appear here when they are available.</p></div>}
              </article>
            </div>}

            {activeTab === "profile" && <article className="employee-panel-card employee-profile-details">
              <div className="employee-panel-heading"><div><span className="employee-eyebrow">YOUR INFORMATION</span><h2>My profile</h2></div><UserRound size={17} /></div>
              {employee ? <div className="employee-profile-fields">
                <div><span>Employee ID</span><strong>{employee.employee_code}</strong></div>
                <div><span>Name</span><strong>{employee.full_name}</strong></div>
                <div><span>Department</span><strong>{employee.department_name || "Not recorded"}</strong></div>
                <div><span>Role</span><strong>{role || "Not recorded"}</strong></div>
                <div><span>Office</span><strong>{employee.location_name || "Not recorded"}</strong></div>
                <div><span>Employment type</span><strong>{statusLabel(employee.employment_type)}</strong></div>
                <div><span>Start date</span><strong>{employee.hire_date ? dateLabel(employee.hire_date, timezone) : "Not recorded"}</strong></div>
                <div><span>Manager</span><strong>{employee.manager_name || "Not recorded"}</strong></div>
                <div><span>Employment status</span><strong>{statusLabel(employee.status)}</strong></div>
              </div> : <div className="employee-empty"><p>{profile.error || "Your profile details are not available."}</p><button type="button" onClick={() => void refresh()}>Try again</button></div>}
              <p className="employee-profile-footnote"><LockKeyhole size={13} />Leave balances, holidays, payslips and work attendance are shown only for your employee account.</p>
            </article>}
          </section>
        </>
      )}
    </main>
  );
}

const statusClass = (value: string) => value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
