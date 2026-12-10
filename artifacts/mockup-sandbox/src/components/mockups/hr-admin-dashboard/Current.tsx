import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  CircleAlert,
  ClipboardCheck,
  WalletCards,
  UsersRound,
} from "lucide-react";
import { api } from "./mockApi";
import { canViewBilling, Link, titleCase, type User } from "./preview-helpers";
import "./_group.css";
import "./dashboard-insights.css";

interface DashboardData {
  summary: {
    employees: number;
    active_employees: number;
    new_hires_this_month: number;
    departments: number;
  };
  monthly_hires: { month: string; hires: number }[];
  department_distribution: { name: string; employee_count: number }[];
  recent_employees: {
    id: string;
    employee_code: string;
    full_name: string;
    job_title: string | null;
    hire_date: string | null;
    created_at: string;
    department_name: string | null;
  }[];
}

interface AttendanceSummary {
  active_employees: number;
  marked: number;
  present: number;
  absent: number;
  half_day: number;
  on_leave: number;
}

interface LeaveItem {
  id: string;
  employee_id: string;
  leave_type: string;
  starts_on: string;
  ends_on: string;
  reason: string;
  status: "pending" | "approved";
  employee_code: string;
  full_name: string;
  department_name: string | null;
}

interface LeaveCalendar {
  from: string;
  to: string;
  timezone: string;
  items: LeaveItem[];
}

interface RecruitmentSummary {
  total_candidates: number;
  active_candidates: number;
  interviews: number;
  offers: number;
  hired: number;
  by_stage: { stage: string; count: number }[];
}

interface OnboardingSummary {
  total_tasks: number;
  completed: number;
  in_progress: number;
  not_started: number;
  overdue: number;
}

interface PayrollRun {
  id: string;
  period_start: string;
  period_end: string;
  status: string;
  employee_count: number;
}

interface PayrollRuns {
  items: PayrollRun[];
}

type AsyncResult<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

const numberFormat = new Intl.NumberFormat("en-IN");
const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const monthFormat = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const chartColors = ["#178b91", "#e28a67", "#7188a4", "#c6a44e", "#79aaa1", "#bd7580"];

function localDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateLabel(value: string | null) {
  if (!value) return "Date not provided";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? "Date not provided" : dateFormat.format(parsed);
}

function monthLabel(value: string) {
  const parsed = new Date(`${value}-01T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? value : monthFormat.format(parsed);
}

function monthTickLabel(value: string) {
  const parsed = new Date(`${value}-01T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(parsed);
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase();
}

function Metric({ label, value, note, icon: Icon, tone }: {
  label: string;
  value: number;
  note: string;
  icon: typeof UsersRound;
  tone: string;
}) {
  return (
    <article className={`zhr-metric zhr-metric-${tone}`}>
      <span className="zhr-metric-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.8} /></span>
      <div className="zhr-metric-copy">
        <span>{label}</span>
        <strong>{numberFormat.format(value)}</strong>
        <small>{note}</small>
      </div>
    </article>
  );
}

function PanelState({ title, detail, retry, error = false }: {
  title: string;
  detail: string;
  retry?: () => void;
  error?: boolean;
}) {
  return (
    <div className={`zhr-state${error ? " is-error" : ""}`} role={error ? "alert" : undefined}>
      {error ? <CircleAlert size={20} aria-hidden="true" /> : <span className="zhr-skeleton-mark" aria-hidden="true" />}
      <div><strong>{title}</strong><p>{detail}</p></div>
      {retry && <button type="button" onClick={retry}>Retry</button>}
    </div>
  );
}

function HiresChart({ values }: { values: DashboardData["monthly_hires"] }) {
  if (!values.length) {
    return <div className="zhr-empty"><ChartNoAxesColumnIncreasing size={20} aria-hidden="true" /><span>No monthly hiring data yet.</span></div>;
  }
  const max = Math.max(1, ...values.map((item) => item.hires));
  const chartHeight = 132;
  const width = Math.max(360, values.length * 32);
  const plotPadding = 14;
  const slotWidth = (width - plotPadding * 2) / values.length;
  const barWidth = Math.min(24, slotWidth * .52);

  return (
    <div className="zhr-chart-scroll">
      <svg
        className="zhr-hires-svg"
        viewBox={`0 0 ${width} 180`}
        role="img"
        aria-label={`Monthly hires: ${values.map((item) => `${monthLabel(item.month)} ${item.hires}`).join(", ")}`}
      >
        <line x1={plotPadding} y1={chartHeight} x2={width - plotPadding} y2={chartHeight} className="zhr-chart-baseline" />
        {values.map((item, index) => {
          const barHeight = item.hires ? Math.max(5, item.hires / max * 104) : 2;
          const x = plotPadding + index * slotWidth + (slotWidth - barWidth) / 2;
          const y = chartHeight - barHeight;
          return (
            <g key={item.month}>
              <rect x={x} y={y} width={barWidth} height={barHeight} rx="5" className="zhr-hire-bar" />
              <text x={x + barWidth / 2} y={Math.max(14, y - 8)} textAnchor="middle" className="zhr-chart-value">{numberFormat.format(item.hires)}</text>
              <text x={x + barWidth / 2} y="157" textAnchor="middle" className="zhr-chart-label">{monthTickLabel(item.month)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function departmentSegments(items: DashboardData["department_distribution"]) {
  if (items.length <= 5) return items;
  const visible = items.slice(0, 4);
  const others = items.slice(4).reduce((sum, item) => sum + item.employee_count, 0);
  return [...visible, { name: "Other departments", employee_count: others }];
}

function DepartmentDonut({ items }: { items: DashboardData["department_distribution"] }) {
  const segments = departmentSegments(items);
  const total = segments.reduce((sum, item) => sum + item.employee_count, 0);
  const circumference = 2 * Math.PI * 34;
  let offset = 0;

  return (
    <div
      className="zhr-department-donut"
      role="img"
      aria-label={`Active employees by department: ${segments.map((item) => `${item.name} ${numberFormat.format(item.employee_count)}`).join(", ")}`}
    >
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <circle className="zhr-department-donut-track" cx="40" cy="40" r="34" />
        {total > 0 && segments.map((item, index) => {
          const length = item.employee_count / total * circumference;
          const dashOffset = offset;
          offset += length;
          return <circle
            key={`${item.name}-${index}`}
            className="zhr-department-donut-segment"
            cx="40"
            cy="40"
            r="34"
            stroke={chartColors[index % 5]}
            strokeDasharray={`${length} ${circumference - length}`}
            strokeDashoffset={-dashOffset}
          />;
        })}
      </svg>
      <span><strong>{numberFormat.format(total)}</strong><small>people</small></span>
    </div>
  );
}

function DepartmentLegend({ items }: { items: DashboardData["department_distribution"] }) {
  const segments = departmentSegments(items);
  if (!items.length) {
    return <div className="zhr-empty"><UsersRound size={20} aria-hidden="true" /><span>No department distribution to show.</span></div>;
  }
  return (
    <div className="zhr-department-legend" role="list" aria-label="Employees by department">
      {segments.map((item, index) => <div className="zhr-department-legend-item" role="listitem" key={`${item.name}-${index}`}>
        <i aria-hidden="true" style={{ backgroundColor: chartColors[index % 5] }} />
        <span title={item.name}>{item.name}</span>
        <strong>{numberFormat.format(item.employee_count)}</strong>
      </div>)}
    </div>
  );
}

function AttendanceMetric({ result, onRetry, canManage }: { result: AsyncResult<AttendanceSummary>; onRetry: () => void; canManage: boolean }) {
  const data = result.status === "ready" ? result.data : null;
  const progress = data && data.active_employees > 0
    ? Math.max(0, Math.min(100, data.present / data.active_employees * 100))
    : 0;

  return (
    <article className="zhr-metric zhr-attendance-metric" aria-labelledby="zhr-attendance-title">
      <div className="zhr-attendance-metric-heading">
        <div><span className="zhr-kicker">Today</span><h2 id="zhr-attendance-title">Present today</h2></div>
        {canManage && <Link href="/attendance" className="zhr-panel-link">Operations <ArrowRight size={13} /></Link>}
      </div>
      {result.status === "loading" ? <PanelState title="Loading attendance" detail="Fetching today’s team snapshot." /> :
        result.status === "error" ? <PanelState title="Attendance unavailable" detail={result.message} retry={onRetry} error /> :
          data ? <div className="zhr-attendance-content">
              <div className="zhr-attendance-ring" role="img" aria-label={`${data.present} present of ${data.active_employees} active employees`}>
                <svg viewBox="0 0 80 80" aria-hidden="true">
                  <circle className="zhr-attendance-ring-track" cx="40" cy="40" r="34" pathLength="100" />
                  <circle className="zhr-attendance-ring-progress" cx="40" cy="40" r="34" pathLength="100" strokeDasharray={`${progress} 100`} />
                </svg>
                <span><strong>{numberFormat.format(data.present)}</strong><small>of {numberFormat.format(data.active_employees)}</small></span>
              </div>
              <div className="zhr-attendance-copy">
                <p>{numberFormat.format(data.marked)} of {numberFormat.format(data.active_employees)} employees have marked attendance.</p>
                <div className="zhr-attendance-stats">
                  <span><i className="is-absent" />{numberFormat.format(data.absent)} absent</span>
                  <span><i className="is-leave" />{numberFormat.format(data.on_leave)} on leave</span>
                  {data.half_day > 0 && <span><i className="is-half" />{numberFormat.format(data.half_day)} half day</span>}
                </div>
              </div>
            </div> : null}
    </article>
  );
}

function LeavePanel({ result, onRetry, canManage }: { result: AsyncResult<LeaveItem[]>; onRetry: () => void; canManage: boolean }) {
  const items = result.status === "ready" ? result.data : [];
  return (
    <section className="zhr-panel zhr-leave" aria-labelledby="zhr-leave-title">
      <div className="zhr-panel-heading">
        <div><span className="zhr-kicker">Next 30 days</span><h2 id="zhr-leave-title">Upcoming time off</h2></div>
        {canManage && <Link href="/leave" className="zhr-panel-link">Leave desk <ArrowRight size={13} /></Link>}
      </div>
      {result.status === "loading" ? <PanelState title="Loading time off" detail="Checking approved and pending leave." /> :
        result.status === "error" ? <PanelState title="Time off unavailable" detail={result.message} retry={onRetry} error /> :
          items.length === 0 ? <div className="zhr-empty zhr-leave-empty"><CalendarDays size={21} aria-hidden="true" /><strong>No upcoming time off</strong><span>There are no leave requests in this window.</span></div> :
            <ul className="zhr-leave-list">
              {items.slice(0, 5).map((item) => (
                <li key={item.id}>
                  <span className="zhr-leave-date">{dateLabel(item.starts_on)}</span>
                  <span className="zhr-leave-avatar" aria-hidden="true">{initials(item.full_name)}</span>
                  <span className="zhr-leave-person"><strong>{item.full_name}</strong><small>{item.leave_type}{item.department_name ? ` · ${item.department_name}` : ""}</small></span>
                  <span className={`zhr-leave-status ${item.status}`}>{item.status === "approved" ? "Approved" : "Pending"}</span>
                </li>
              ))}
            </ul>}
    </section>
  );
}

function RecruitmentPanel({ result, onRetry }: { result: AsyncResult<RecruitmentSummary>; onRetry: () => void }) {
  const maxStage = Math.max(1, ...(result.status === "ready" ? result.data.by_stage.map((item) => item.count) : []));
  return (
    <section className="zhr-panel zhr-recruitment" aria-labelledby="zhr-recruitment-title">
      <div className="zhr-panel-heading">
        <div><span className="zhr-kicker">Talent pipeline</span><h2 id="zhr-recruitment-title">Recruitment snapshot</h2></div>
        <Link href="/recruitment" className="zhr-panel-link">Recruitment <ArrowRight size={13} /></Link>
      </div>
      {result.status === "loading" ? <PanelState title="Loading recruitment" detail="Fetching candidate pipeline totals." /> :
        result.status === "error" ? <PanelState title="Recruitment unavailable" detail={result.message} retry={onRetry} error /> :
          result.data.total_candidates === 0 ? <div className="zhr-empty zhr-module-empty"><BriefcaseBusiness size={21} aria-hidden="true" /><strong>No candidates yet</strong><span>Candidate totals will appear when records are added.</span></div> :
            <>
              <div className="zhr-module-stats">
                <div className="zhr-module-primary"><strong>{numberFormat.format(result.data.total_candidates)}</strong><span>Total candidates</span></div>
                <div><span>Active</span><strong>{numberFormat.format(result.data.active_candidates)}</strong></div>
                <div><span>Interviews</span><strong>{numberFormat.format(result.data.interviews)}</strong></div>
                <div><span>Offers</span><strong>{numberFormat.format(result.data.offers)}</strong></div>
                <div><span>Hired</span><strong>{numberFormat.format(result.data.hired)}</strong></div>
              </div>
              {result.data.by_stage.length > 0 && <div className="zhr-stage-list" aria-label="Candidates by stage">
                {result.data.by_stage.slice(0, 5).map((item) => <div className="zhr-stage-row" key={item.stage}>
                  <div><span>{titleCase(item.stage)}</span><strong>{numberFormat.format(item.count)}</strong></div>
                  <span className="zhr-stage-track"><i style={{ width: `${Math.max(0, Math.min(100, item.count / maxStage * 100))}%` }} /></span>
                </div>)}
              </div>}
            </>}
    </section>
  );
}

function OnboardingPanel({ result, onRetry, canManage }: { result: AsyncResult<OnboardingSummary>; onRetry: () => void; canManage: boolean }) {
  return (
    <section className="zhr-panel zhr-onboarding" aria-labelledby="zhr-onboarding-title">
      <div className="zhr-panel-heading">
        <div><span className="zhr-kicker">First-week readiness</span><h2 id="zhr-onboarding-title">Onboarding progress</h2></div>
        {canManage && <Link href="/onboarding" className="zhr-panel-link">Tasks <ArrowRight size={13} /></Link>}
      </div>
      {result.status === "loading" ? <PanelState title="Loading onboarding" detail="Checking current task progress." /> :
        result.status === "error" ? <PanelState title="Onboarding unavailable" detail={result.message} retry={onRetry} error /> :
          result.data.total_tasks === 0 ? <div className="zhr-empty zhr-module-empty"><ClipboardCheck size={21} aria-hidden="true" /><strong>No onboarding tasks yet</strong><span>Task progress will appear once onboarding is configured.</span></div> :
            <div className="zhr-onboarding-content">
              <div className="zhr-module-primary"><strong>{numberFormat.format(result.data.total_tasks)}</strong><span>Total tasks</span></div>
              <div className="zhr-onboarding-grid">
                <div><span>Completed</span><strong>{numberFormat.format(result.data.completed)}</strong></div>
                <div><span>In progress</span><strong>{numberFormat.format(result.data.in_progress)}</strong></div>
                <div><span>Not started</span><strong>{numberFormat.format(result.data.not_started)}</strong></div>
                <div className={result.data.overdue > 0 ? "is-overdue" : ""}><span>Overdue</span><strong>{numberFormat.format(result.data.overdue)}</strong></div>
              </div>
              <div className="zhr-onboarding-track" role="img" aria-label={`${result.data.completed} completed, ${result.data.in_progress} in progress, ${result.data.not_started} not started`}>
                <span className="is-completed" style={{ flexGrow: result.data.completed }} />
                <span className="is-progress" style={{ flexGrow: result.data.in_progress }} />
                <span className="is-not-started" style={{ flexGrow: result.data.not_started }} />
              </div>
            </div>}
    </section>
  );
}

function PayrollPanel({ result, onRetry }: { result: AsyncResult<PayrollRun[]>; onRetry: () => void }) {
  const run = result.status === "ready" ? result.data[0] : undefined;
  return (
    <section className="zhr-panel zhr-payroll" aria-labelledby="zhr-payroll-title">
      <div className="zhr-panel-heading">
        <div><span className="zhr-kicker">Payroll operations</span><h2 id="zhr-payroll-title">Latest payroll run</h2></div>
        <Link href="/payroll" className="zhr-panel-link">Payroll <ArrowRight size={13} /></Link>
      </div>
      {result.status === "loading" ? <PanelState title="Loading payroll" detail="Checking the latest payroll run." /> :
        result.status === "error" ? <PanelState title="Payroll unavailable" detail={result.message} retry={onRetry} error /> :
          !run ? <div className="zhr-empty zhr-module-empty"><WalletCards size={21} aria-hidden="true" /><strong>No payroll runs yet</strong><span>Run details will appear here when payroll is processed.</span></div> :
            <div className="zhr-payroll-content">
              <div className="zhr-payroll-period"><span>Payroll period</span><strong>{dateLabel(run.period_start)} – {dateLabel(run.period_end)}</strong></div>
              <div className="zhr-payroll-facts">
                <div><span>Status</span><strong className={`zhr-run-status ${run.status.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>{run.status.replace(/_/g, " ")}</strong></div>
                <div><span>Employees</span><strong>{numberFormat.format(run.employee_count)}</strong></div>
              </div>
            </div>}
    </section>
  );
}

export function DashboardInsights({ user, modules, section, onSectionChange, hero }: {
  user: User;
  modules: string[];
  section: string;
  onSectionChange: (section: string) => void;
  hero: ReactNode;
}) {
  const billingAccess = canViewBilling(user);
  const hasAttendance = modules.includes("attendance");
  const hasLeave = modules.includes("leave");
  const hasPayroll = modules.includes("payroll");
  const hasRecruitment = modules.includes("recruitment");
  const hasCore = modules.includes("hrms_core");
  const canViewAttendance = hasAttendance && (user.permissionCodes?.includes("hrms.attendance.view") ?? false);
  const canViewLeave = hasLeave && (user.permissionCodes?.includes("hrms.leave.view") ?? false);
  const canManageAttendance = user.permissionCodes?.includes("hrms.attendance.manage") ?? false;
  const canManageLeave = user.permissionCodes?.includes("hrms.leave.manage") ?? false;
  const canViewPayroll = hasPayroll && (user.permissionCodes?.includes("hrms.payroll.view") ?? false);
  const canViewRecruitment = hasRecruitment && (user.permissionCodes?.includes("hrms.recruitment.view") ?? false);
  const canViewOnboarding = hasCore && (user.permissionCodes?.includes("hrms.onboarding.view") ?? false);
  const canManageOnboarding = user.permissionCodes?.includes("hrms.onboarding.manage") ?? false;
  const [reloadKey, setReloadKey] = useState(0);
  const [dashboard, setDashboard] = useState<AsyncResult<DashboardData>>({ status: "loading" });
  const [attendance, setAttendance] = useState<AsyncResult<AttendanceSummary>>({ status: "loading" });
  const [leave, setLeave] = useState<AsyncResult<LeaveItem[]>>({ status: "loading" });
  const [recruitment, setRecruitment] = useState<AsyncResult<RecruitmentSummary>>({ status: "loading" });
  const [onboarding, setOnboarding] = useState<AsyncResult<OnboardingSummary>>({ status: "loading" });
  const [payroll, setPayroll] = useState<AsyncResult<PayrollRun[]>>({ status: "loading" });
  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  const dates = useMemo(() => {
    const today = new Date();
    const to = new Date(today);
    to.setDate(to.getDate() + 30);
    return { today: localDate(today), to: localDate(to) };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    setDashboard({ status: "loading" });
    api<DashboardData>("/hrms/core/dashboard")
      .then((data) => { if (active) setDashboard({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setDashboard({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewAttendance) return () => { active = false; };
    setAttendance({ status: "loading" });
    api<AttendanceSummary>(`/hrms/attendance/summary?work_date=${encodeURIComponent(dates.today)}`)
      .then((data) => { if (active) setAttendance({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setAttendance({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewAttendance, dates.today, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewLeave) return () => { active = false; };
    setLeave({ status: "loading" });
    api<LeaveCalendar>(`/hrms/leave/calendar?from=${encodeURIComponent(dates.today)}&to=${encodeURIComponent(dates.to)}`)
      .then((data) => {
        if (!active) return;
        const upcoming = data.items
          .filter((item) => item.ends_on >= dates.today)
          .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
        setLeave({ status: "ready", data: upcoming });
      })
      .catch((error: unknown) => {
        if (active) setLeave({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewLeave, dates.today, dates.to, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewRecruitment) return () => { active = false; };
    setRecruitment({ status: "loading" });
    api<RecruitmentSummary>("/hrms/recruitment/candidates/summary")
      .then((data) => { if (active) setRecruitment({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setRecruitment({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewRecruitment, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewOnboarding) return () => { active = false; };
    setOnboarding({ status: "loading" });
    api<OnboardingSummary>("/hrms/core/onboarding/summary")
      .then((data) => { if (active) setOnboarding({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setOnboarding({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewOnboarding, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewPayroll) return () => { active = false; };
    setPayroll({ status: "loading" });
    api<PayrollRuns>("/hrms/payroll/runs?limit=1")
      .then((data) => { if (active) setPayroll({ status: "ready", data: data.items }); })
      .catch((error: unknown) => {
        if (active) setPayroll({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewPayroll, reloadKey]);

  const overviewRow = <div className="zhr-dashboard-overview-row">{hero}</div>;

  if (dashboard.status === "loading") {
    return <section className="zhr-dashboard" aria-label="People operations dashboard" aria-busy="true">
      {overviewRow}
      <div className="zhr-metrics-grid">{[0, 1, 2, 3, 4].map((item) => <div className="zhr-metric-skeleton" key={item} />)}</div>
      <div className="zhr-dashboard-grid">{[0, 1, 2, 3, 4, 5, 6, 7].map((item) => <div className="zhr-panel-skeleton" key={item} />)}</div>
    </section>;
  }

  if (dashboard.status === "error") {
    return <section className="zhr-dashboard zhr-dashboard-error" aria-label="People operations dashboard">
      {overviewRow}
      <PanelState title="People insights couldn’t load" detail={dashboard.message} retry={retry} error />
    </section>;
  }

  const data = dashboard.data;
  const activePercent = data.summary.employees > 0 ? Math.round(data.summary.active_employees / data.summary.employees * 100) : 0;
  const sections = [
    { id: "people", label: "People" },
    { id: "attendance", label: "Attendance & leave" },
    { id: "operations", label: "Payroll & hiring" },
    { id: "modules", label: "Modules & plan" },
  ];
  const handleSectionKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const tabs = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    const current = tabs.indexOf(event.currentTarget);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 :
      (current + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
    tabs[next]?.focus();
    onSectionChange(sections[next]?.id ?? "people");
  };

  return (
    <section className="zhr-dashboard" aria-label="People operations insights">
      {overviewRow}

      <div className="zhr-metrics-grid">
        <Metric label="Employees" value={data.summary.employees} note="Total records" icon={UsersRound} tone="teal" />
        <Metric label="Active employees" value={data.summary.active_employees} note={`${activePercent}% of employee records`} icon={Activity} tone="blue" />
        <Metric label="New hires this month" value={data.summary.new_hires_this_month} note="Added this month" icon={ArrowUpRight} tone="coral" />
        <Metric label="Departments" value={data.summary.departments} note="Across your organization" icon={ChartNoAxesColumnIncreasing} tone="gold" />
        {canViewAttendance && <AttendanceMetric result={attendance} onRetry={retry} canManage={canManageAttendance} />}
      </div>

      <div className="zhr-section-tabs" role="tablist" aria-label="Overview sections">
        {sections.map((item) => <button
          key={item.id}
          type="button"
          role="tab"
          id={`zhr-tab-${item.id}`}
          aria-controls="zhr-section-panel"
          aria-selected={section === item.id}
          tabIndex={section === item.id ? 0 : -1}
          className={section === item.id ? "is-selected" : ""}
          onClick={() => onSectionChange(item.id)}
          onKeyDown={handleSectionKeyDown}
        >{item.label}</button>)}
      </div>

      <div id="zhr-section-panel" role="tabpanel" aria-labelledby={`zhr-tab-${section}`} tabIndex={0} className="zhr-section-content">
      <div className="zhr-dashboard-grid">
        {section === "people" && <>
        <section className="zhr-panel zhr-workforce-panel" aria-labelledby="zhr-departments-title">
          <div className="zhr-panel-heading">
            <div><span className="zhr-kicker">Workforce mix</span><h2 id="zhr-departments-title">Workforce mix by department</h2></div>
            <span className="zhr-panel-caption">{numberFormat.format(data.summary.active_employees)} active</span>
          </div>
          <div className="zhr-workforce-mix">
            <div className="zhr-workforce-departments">
              {data.department_distribution.length > 0 ? <>
                <DepartmentDonut items={data.department_distribution} />
                <DepartmentLegend items={data.department_distribution} />
              </> : <div className="zhr-empty"><UsersRound size={20} aria-hidden="true" /><span>No department distribution to show.</span></div>}
            </div>
            <div className="zhr-workforce-monthly">
              <div><strong>Monthly hires</strong><span>Last 12 months</span></div>
              <HiresChart values={data.monthly_hires} />
            </div>
          </div>
        </section>

        <section className="zhr-panel zhr-recent" aria-labelledby="zhr-recent-title">
          <div className="zhr-panel-heading">
            <div><span className="zhr-kicker">Latest additions</span><h2 id="zhr-recent-title">Recent employees</h2></div>
            <Link href="/employees" className="zhr-panel-link">Directory <ArrowRight size={13} /></Link>
          </div>
          {data.recent_employees.length === 0 ? <div className="zhr-empty"><UsersRound size={21} aria-hidden="true" /><strong>No employee additions yet</strong><span>New employee records will appear here.</span></div> :
            <ul className="zhr-employee-list">
              {data.recent_employees.slice(0, 6).map((employee) => (
                <li key={employee.id}>
                  <span className="zhr-employee-avatar" aria-hidden="true">{initials(employee.full_name)}</span>
                  <span className="zhr-employee-info"><strong>{employee.full_name}</strong><small>{employee.job_title || "Role not specified"}{employee.department_name ? ` · ${employee.department_name}` : ""}</small></span>
                  <span className="zhr-employee-date"><strong>{dateLabel(employee.hire_date)}</strong><small>{employee.employee_code}</small></span>
                </li>
              ))}
            </ul>}
        </section>
        </>}
        {section === "attendance" && canViewLeave && <LeavePanel result={leave} onRetry={retry} canManage={canManageLeave} />}
        {section === "operations" && <>
        {canViewRecruitment && <RecruitmentPanel result={recruitment} onRetry={retry} />}
        {canViewOnboarding && <OnboardingPanel result={onboarding} onRetry={retry} canManage={canManageOnboarding} />}
        {canViewPayroll && <PayrollPanel result={payroll} onRetry={retry} />}
        </>}
        {section === "attendance" && !canViewLeave && <div className="zhr-panel"><div className="zhr-empty"><CalendarDays size={21} /><span>Leave overview isn’t enabled for this workspace role.</span></div></div>}
        {section === "operations" && !(canViewRecruitment || canViewOnboarding || canViewPayroll) && <div className="zhr-panel"><div className="zhr-empty"><BriefcaseBusiness size={21} /><span>Operational modules aren’t available for this workspace role.</span></div></div>}
        {section === "modules" && billingAccess && <section className="zhr-panel zhr-billing-focus" aria-label="Subscription and billing shortcuts">
          <div><span className="zhr-kicker">Workspace details</span><h2>Modules, seats and billing</h2><p>Review your included modules, subscription dates, seat use and latest payment below.</p></div>
          <div className="zhr-billing-links"><Link href="/subscription" className="zhr-panel-link">Subscription details <ArrowRight size={13} /></Link><Link href="/payments" className="zhr-panel-link">Payment history <ArrowRight size={13} /></Link></div>
        </section>}
      </div>
      </div>
    </section>
  );
}

const previewUser: User = {
  id: "hr-admin-preview",
  tenantId: "preview-tenant",
  workspaceName: "Azoratech Pvt. Ltd.",
  fullName: "Manan",
  email: "manan@example.invalid",
  role: "hr_admin",
  activeRoleCode: "hr_admin",
  permissionCodes: [
    "hrms.employees.view",
    "hrms.attendance.view",
    "hrms.attendance.manage",
    "hrms.leave.view",
    "hrms.leave.manage",
    "hrms.onboarding.view",
    "hrms.onboarding.manage",
    "hrms.recruitment.view",
  ],
};

export function Current() {
  const [section, setSection] = useState("people");
  const hero = <section className="workspace-hero">
    <div className="hero-circles" aria-hidden="true" />
    <div className="hero-body">
      <div>
        <div className="hero-topline">
          <span className="hero-status">Trial · 6 days left</span>
          <a className="hero-manage-button" href="#subscription" onClick={(event) => event.preventDefault()}>Manage subscription <ArrowRight size={14} /></a>
        </div>
        <h1>Welcome, Manan.</h1>
        <p>Thursday, 10 December 2026 · Azoratech Pvt. Ltd.</p>
        <div className="hero-facts"><span>5 modules included</span><span>Ends 16 Dec 2026</span></div>
      </div>
    </div>
  </section>;

  return <main className="current-overview-shell">
    <DashboardInsights
      user={previewUser}
      modules={["hrms_core", "attendance", "leave", "recruitment"]}
      section={section}
      onSectionChange={setSection}
      hero={hero}
    />
  </main>;
}
