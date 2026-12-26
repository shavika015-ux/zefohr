import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  CircleAlert,
  ClipboardCheck,
  FileText,
  LockKeyhole,
  Plus,
  UsersRound,
  X,
} from "lucide-react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { formatDate, titleCase, type Subscription, type User } from "../../../lib/types";
import "./hr-admin-dashboard.css";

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
  missing_joining: {
    count: number;
    employee_codes: string[];
  };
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
  submitted_by?: string | null;
  employee_code: string;
  full_name: string;
  department_name: string | null;
}

interface AttendanceCorrection {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  work_date: string;
  requested_status: string;
  reason: string;
  status: string;
  is_own_request?: boolean;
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

type AsyncResult<T> =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

type PendingApproval = {
  key: string;
  kind: "leave" | "attendance";
  id: string;
  fullName: string;
  subtitle: string;
  tint: string;
};

const tabs = [
  { id: "action", label: "Action center" },
  { id: "people", label: "People" },
  { id: "attendance", label: "Attendance & leave" },
  { id: "operations", label: "Payroll & hiring" },
] as const;

type TabId = (typeof tabs)[number]["id"];

const avatarTints = ["mint", "gold", "coral", "navy", "teal"] as const;
const numberFormat = new Intl.NumberFormat("en-IN");
const shortDateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const monthYearFormat = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" });

function localIsoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function greetingForNow() {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "HR";
}

function dayCountLabel(startsOn: string, endsOn: string) {
  const start = new Date(`${startsOn.slice(0, 10)}T00:00:00`);
  const end = new Date(`${endsOn.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function formatShortDate(value: string | null) {
  if (!value) return "Date not set";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : shortDateFormat.format(parsed);
}

function formatRunMonth(value: string | null) {
  if (!value) return "";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? "" : monthYearFormat.format(parsed);
}

function summarizeCodes(codes: string[]) {
  if (codes.length === 0) return "";
  if (codes.length <= 3) return codes.join(", ");
  return `${codes.slice(0, 3).join(", ")} + ${codes.length - 3} more`;
}

function PanelState({ title, detail, retry, error = false }: {
  title: string;
  detail: string;
  retry?: () => void;
  error?: boolean;
}) {
  return (
    <div className={`hrd-state${error ? " is-error" : ""}`} role={error ? "alert" : undefined}>
      {error && <CircleAlert size={18} aria-hidden="true" />}
      <div>
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      {retry && <button type="button" onClick={retry}>Retry</button>}
    </div>
  );
}

export function HrAdminDashboard({ user, subscription = null }: {
  user: User;
  subscription?: Subscription | null;
}) {
  const [activeTab, setActiveTab] = useState<TabId>("action");
  const [reloadKey, setReloadKey] = useState(0);
  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const enabled = useCallback(
    (moduleCode: string) => user.enabledModules?.includes(moduleCode) ?? false,
    [user.enabledModules],
  );
  const can = useCallback(
    (code: string) => user.permissionCodes?.includes(code) ?? false,
    [user.permissionCodes],
  );

  const canCore = enabled("hrms_core") && can("hrms.employees.view");
  const canCreateEmployee = enabled("hrms_core") && can("hrms.employees.create");
  const canViewMasters = enabled("hrms_core") && can("hrms.masters.view");
  const canViewOnboarding = enabled("hrms_core") && can("hrms.onboarding.view");
  const canManageOnboarding = enabled("hrms_core") && can("hrms.onboarding.manage");
  const canViewAttendance = enabled("attendance") && can("hrms.attendance.view");
  const canManageAttendance = enabled("attendance") && can("hrms.attendance.manage");
  const canApproveAttendance = enabled("attendance") && can("hrms.attendance.approve");
  const canViewLeave = enabled("leave") && can("hrms.leave.view");
  const canApproveLeave = enabled("leave") && can("hrms.leave.approve");
  const canViewPayroll = enabled("payroll") && can("hrms.payroll.view");
  const canViewRecruitment = enabled("recruitment") && can("hrms.recruitment.view");
  const canCreateRecruitment = enabled("recruitment") && can("hrms.recruitment.create");
  const canStartPayroll = canViewPayroll && can("hrms.payroll.create");

  const [dashboard, setDashboard] = useState<AsyncResult<DashboardData>>({ status: "loading" });
  const [attendance, setAttendance] = useState<AsyncResult<AttendanceSummary>>({ status: "loading" });
  const [leaveItems, setLeaveItems] = useState<AsyncResult<LeaveItem[]>>({ status: "loading" });
  const [pendingAttendance, setPendingAttendance] = useState<AsyncResult<AttendanceCorrection[]>>({ status: "loading" });
  const [recruitment, setRecruitment] = useState<AsyncResult<RecruitmentSummary>>({ status: "loading" });
  const [onboarding, setOnboarding] = useState<AsyncResult<OnboardingSummary>>({ status: "loading" });
  const [payroll, setPayroll] = useState<AsyncResult<PayrollRun[]>>({ status: "loading" });
  const [draftCompanyCount, setDraftCompanyCount] = useState(0);

  const retry = useCallback(() => setReloadKey((n) => n + 1), []);

  const dates = useMemo(() => {
    const today = new Date();
    const to = new Date(today);
    to.setDate(to.getDate() + 30);
    const approvalTo = new Date(today);
    approvalTo.setDate(approvalTo.getDate() + 62);
    return {
      today: localIsoDate(today),
      to: localIsoDate(to),
      approvalTo: localIsoDate(approvalTo),
    };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canCore) {
      setDashboard({ status: "ready", data: { summary: { employees: 0, active_employees: 0, new_hires_this_month: 0, departments: 0 }, monthly_hires: [], department_distribution: [], recent_employees: [], missing_joining: { count: 0, employee_codes: [] } } });
      return () => { active = false; };
    }
    setDashboard({ status: "loading" });
    api<DashboardData>("/hrms/core/dashboard")
      .then((data) => { if (active) setDashboard({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setDashboard({ status: "error", message: error instanceof Error ? error.message : "Could not load workforce overview." });
      });
    return () => { active = false; };
  }, [canCore, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewMasters) return () => { active = false; };
    void (async () => {
      const pageSize = 100;
      let total = 0;
      let page = 1;
      let incompleteCount = 0;
      do {
        const query = new URLSearchParams({
          page: String(page),
          page_size: String(pageSize),
          status: "all",
          sort: "code",
          direction: "asc",
        });
        const result = await masters.list("companies", query);
        total = result.total;
        incompleteCount += result.items.filter(
          (company: MasterRecord) => company.status === "draft" || !company.legal_details_confirmed,
        ).length;
        page += 1;
      } while ((page - 1) * pageSize < total && page <= 1000);
      if (active) setDraftCompanyCount(incompleteCount);
    })()
      .catch(() => {
        if (active) setDraftCompanyCount(0);
      });
    return () => { active = false; };
  }, [canViewMasters, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewAttendance) return () => { active = false; };
    setAttendance({ status: "loading" });
    api<AttendanceSummary>(`/hrms/attendance/summary?work_date=${encodeURIComponent(dates.today)}`)
      .then((data) => { if (active) setAttendance({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setAttendance({ status: "error", message: error instanceof Error ? error.message : "Could not load attendance summary." });
      });
    return () => { active = false; };
  }, [canViewAttendance, dates.today, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewLeave && !canApproveLeave) {
      setLeaveItems({ status: "ready", data: [] });
      return () => { active = false; };
    }
    setLeaveItems({ status: "loading" });
    api<{ items: LeaveItem[] }>(`/hrms/leave/calendar?from=${encodeURIComponent(dates.today)}&to=${encodeURIComponent(dates.approvalTo)}`)
      .then((data) => { if (active) setLeaveItems({ status: "ready", data: data.items }); })
      .catch((error: unknown) => {
        if (active) setLeaveItems({ status: "error", message: error instanceof Error ? error.message : "Could not load leave requests." });
      });
    return () => { active = false; };
  }, [canViewLeave, canApproveLeave, dates.today, dates.approvalTo, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canApproveAttendance) {
      setPendingAttendance({ status: "ready", data: [] });
      return () => { active = false; };
    }
    setPendingAttendance({ status: "loading" });
    api<{ items: AttendanceCorrection[] }>("/hrms/attendance/corrections?status=pending&limit=100")
      .then((data) => {
        if (!active) return;
        setPendingAttendance({
          status: "ready",
          data: data.items.filter((item) => item.status === "pending" && !item.is_own_request),
        });
      })
      .catch((error: unknown) => {
        if (active) setPendingAttendance({ status: "error", message: error instanceof Error ? error.message : "Could not load attendance requests." });
      });
    return () => { active = false; };
  }, [canApproveAttendance, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewRecruitment) return () => { active = false; };
    setRecruitment({ status: "loading" });
    api<RecruitmentSummary>("/hrms/recruitment/candidates/summary")
      .then((data) => { if (active) setRecruitment({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setRecruitment({ status: "error", message: error instanceof Error ? error.message : "Could not load recruitment pipeline." });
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
        if (active) setOnboarding({ status: "error", message: error instanceof Error ? error.message : "Could not load onboarding progress." });
      });
    return () => { active = false; };
  }, [canViewOnboarding, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewPayroll) return () => { active = false; };
    setPayroll({ status: "loading" });
    api<{ items: PayrollRun[] }>("/hrms/payroll/runs?limit=1")
      .then((data) => { if (active) setPayroll({ status: "ready", data: data.items }); })
      .catch((error: unknown) => {
        if (active) setPayroll({ status: "error", message: error instanceof Error ? error.message : "Could not load latest payroll run." });
      });
    return () => { active = false; };
  }, [canViewPayroll, reloadKey]);

  const pendingApprovals = useMemo<PendingApproval[]>(() => {
    const items: PendingApproval[] = [];
    if (canApproveLeave && leaveItems.status === "ready") {
      leaveItems.data
        .filter((item) => item.status === "pending" && item.submitted_by !== user.id)
        .forEach((item, index) => {
          const duration = dayCountLabel(item.starts_on, item.ends_on);
          items.push({
            key: `leave:${item.id}`,
            kind: "leave",
            id: item.id,
            fullName: item.full_name,
            subtitle: `${item.leave_type}${duration ? ` · ${duration}` : ""}`,
            tint: avatarTints[index % avatarTints.length],
          });
        });
    }
    if (canApproveAttendance && pendingAttendance.status === "ready") {
      pendingAttendance.data.forEach((item, index) => {
        items.push({
          key: `attendance:${item.id}`,
          kind: "attendance",
          id: item.id,
          fullName: item.full_name,
          subtitle: `Attendance regularization · ${formatShortDate(item.work_date)}`,
          tint: avatarTints[(index + 1) % avatarTints.length],
        });
      });
    }
    return items;
  }, [canApproveLeave, canApproveAttendance, leaveItems, pendingAttendance, user.id]);

  const upcomingLeave = useMemo(() => {
    if (leaveItems.status !== "ready") return [];
    return leaveItems.data
      .filter((item) => item.ends_on >= dates.today && item.starts_on <= dates.to)
      .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  }, [leaveItems, dates.today, dates.to]);

  const reviewRequest = async (item: PendingApproval, decision: "approved" | "rejected") => {
    setBusyKey(item.key);
    setActionError("");
    setNotice("");
    try {
      const path = item.kind === "leave"
        ? `/hrms/leave/requests/${item.id}/review`
        : `/hrms/attendance/corrections/${item.id}`;
      await api(path, {
        method: "PATCH",
        body: JSON.stringify({ status: decision, decision_note: null }),
      });
      setNotice(decision === "approved" ? `Approved ${item.fullName}’s request.` : `Declined ${item.fullName}’s request.`);
      retry();
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Could not update this request.");
    } finally {
      setBusyKey("");
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabButtons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    const current = tabButtons.indexOf(event.currentTarget);
    const next = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabButtons.length - 1
        : (current + (event.key === "ArrowRight" ? 1 : tabButtons.length - 1)) % tabButtons.length;
    tabButtons[next]?.focus();
    setActiveTab(tabs[next]?.id ?? "action");
  };

  const firstName = user.fullName.trim().split(/\s+/)[0] || "there";
  const todayFormatted = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date());

  const approvalsLoading =
    (canApproveLeave && leaveItems.status === "loading") ||
    (canApproveAttendance && pendingAttendance.status === "loading");
  const approvalsError =
    (canApproveLeave && leaveItems.status === "error" && leaveItems.message) ||
    (canApproveAttendance && pendingAttendance.status === "error" && pendingAttendance.message) ||
    "";

  const attendanceData = attendance.status === "ready" ? attendance.data : null;
  const presentPercent = attendanceData && attendanceData.active_employees > 0
    ? Math.max(0, Math.min(100, (attendanceData.present / attendanceData.active_employees) * 100))
    : 0;

  const latestRun = payroll.status === "ready" ? payroll.data[0] : undefined;
  const onboardingData = onboarding.status === "ready" ? onboarding.data : null;
  const dashboardData = dashboard.status === "ready" ? dashboard.data : null;
  const missingJoining = dashboardData?.missing_joining;
  const missingJoiningCount = missingJoining?.count ?? 0;
  const maxDeptCount = Math.max(1, ...(dashboardData?.department_distribution.map((d) => d.employee_count) ?? [1]));

  const todoItems = useMemo(() => {
    const list: Array<{ key: string; tone: string; title: string; detail: string; href?: string; onClick?: () => void; cta: string }> = [];
    if (canViewMasters && draftCompanyCount > 0) {
      list.push({
        key: "company",
        tone: "coral",
        title: "Complete company record",
        detail: "Legal, tax, payroll and statutory details are still incomplete.",
        href: "/settings/account",
        cta: "Review",
      });
    }
    if (missingJoiningCount > 0 && missingJoining) {
      list.push({
        key: "joining",
        tone: "gold",
        title: `${numberFormat.format(missingJoiningCount)} ${missingJoiningCount === 1 ? "employee" : "employees"} missing joining date`,
        detail: summarizeCodes(missingJoining.employee_codes),
        onClick: () => setActiveTab("people"),
        cta: "View",
      });
    }
    if (subscription && subscription.status === "trial" && subscription.end_date) {
      list.push({
        key: "trial",
        tone: "teal",
        title: `Trial ends ${formatDate(subscription.end_date)}`,
        detail: subscription.days_remaining !== null
          ? `${subscription.days_remaining} days left · manage subscription`
          : "Manage subscription",
        href: "/subscription",
        cta: "Manage",
      });
    }
    if (canViewOnboarding && onboardingData) {
      if (onboardingData.total_tasks === 0) {
        list.push({
          key: "onboarding-empty",
          tone: "navy",
          title: "No onboarding tasks configured",
          detail: "Set up first-week checklists for new joiners.",
          href: canManageOnboarding ? "/onboarding" : undefined,
          cta: "Set up",
        });
      } else if (onboardingData.overdue > 0) {
        list.push({
          key: "onboarding-overdue",
          tone: "coral",
          title: `${numberFormat.format(onboardingData.overdue)} onboarding ${onboardingData.overdue === 1 ? "task" : "tasks"} overdue`,
          detail: `${numberFormat.format(onboardingData.completed)} of ${numberFormat.format(onboardingData.total_tasks)} tasks completed.`,
          href: canManageOnboarding ? "/onboarding" : undefined,
          cta: "Review",
        });
      }
    }
    return list;
  }, [canViewMasters, draftCompanyCount, missingJoining, missingJoiningCount, subscription, canViewOnboarding, onboardingData, canManageOnboarding]);

  const recruitmentRows = useMemo(() => {
    if (recruitment.status !== "ready") {
      return [
        { label: "Applied", count: 0 },
        { label: "Interview", count: 0 },
        { label: "Offer", count: 0 },
      ];
    }
    const data = recruitment.data;
    const countFor = (stage: string) => data.by_stage.find((item) => item.stage === stage)?.count ?? 0;
    return [
      { label: "Applied", count: countFor("applied") },
      { label: "Interview", count: countFor("interview") },
      { label: "Offer", count: countFor("offer") },
    ];
  }, [recruitment]);
  const maxRecruitmentCount = Math.max(1, ...recruitmentRows.map((row) => row.count));

  return (
    <section className="hrd-dashboard" aria-label="HR Admin dashboard">
      <header className="hrd-hero">
        <div className="hrd-hero-copy">
          <span className="hrd-hero-label">{user.workspaceName || "ZefoHR workspace"} · HR Admin</span>
          <h1>{greetingForNow()}, {firstName}.</h1>
          <p>{todayFormatted} · Here’s what needs your attention today.</p>
        </div>
        <div className="hrd-quick-actions" aria-label="Quick actions">
          {canCreateEmployee && (
            <Link href="/employees/new" className="hrd-quick-link primary">
              <Plus size={14} /> Add employee
            </Link>
          )}
          {canStartPayroll && (
            <Link href="/payroll" className="hrd-quick-link">Run payroll</Link>
          )}
          {canCreateRecruitment && (
            <Link href="/recruitment" className="hrd-quick-link">Add candidate</Link>
          )}
        </div>
      </header>

      <section className="hrd-metrics" aria-label="Organization snapshot">
        <article className="hrd-metric coral">
          <span className="hrd-metric-label">Headcount</span>
          <strong className="hrd-metric-value">
            {!canCore ? "—" : dashboard.status === "loading" ? "…" : dashboardData ? numberFormat.format(dashboardData.summary.employees) : "—"}
          </strong>
          <span className="hrd-metric-note">
            {dashboardData ? `${numberFormat.format(dashboardData.summary.new_hires_this_month)} new this month` : dashboard.status === "error" ? "Unavailable" : "Employees in your organization"}
          </span>
        </article>

        <article className="hrd-metric teal">
          <span className="hrd-metric-label">Present today</span>
          <strong className="hrd-metric-value">
            {!canViewAttendance
              ? "—"
              : attendance.status === "loading"
                ? "…"
                : attendanceData
                  ? `${numberFormat.format(attendanceData.present)} / ${numberFormat.format(attendanceData.active_employees)}`
                  : "—"}
          </strong>
          <span className="hrd-metric-note">
            {attendanceData
              ? `${numberFormat.format(attendanceData.absent)} absent · ${numberFormat.format(attendanceData.on_leave)} on leave`
              : "Attendance summary"}
          </span>
        </article>

        <article className="hrd-metric gold">
          <span className="hrd-metric-label">Pending leave</span>
          <strong className="hrd-metric-value">
            {!canViewLeave && !canApproveLeave ? "—" : leaveItems.status === "loading" ? "…" : leaveItems.status === "error" ? "—" : numberFormat.format(leaveItems.data.filter((item) => item.status === "pending").length)}
          </strong>
          <span className="hrd-metric-note">
            {!canViewLeave && !canApproveLeave ? "Leave access not assigned" : leaveItems.status === "error" ? "Leave summary unavailable" : "Requests in the current calendar"}
          </span>
        </article>

        {canViewPayroll ? (
          <article className="hrd-metric navy">
            <span className="hrd-metric-label">
              {latestRun ? `Payroll · ${formatRunMonth(latestRun.period_start)}` : "Payroll"}
            </span>
            <strong className="hrd-metric-value word">
              {payroll.status === "loading"
                ? "…"
                : latestRun
                  ? latestRun.status.replace(/_/g, " ")
                  : "No runs"}
            </strong>
            <span className="hrd-metric-note">
              {latestRun
                ? `${numberFormat.format(latestRun.employee_count)} ${latestRun.employee_count === 1 ? "employee" : "employees"}`
                : payroll.status === "error" ? "Payroll summary unavailable" : "No payroll run processed yet"}
            </span>
          </article>
        ) : (
          <article className="hrd-metric navy">
            <span className="hrd-metric-label">{canViewRecruitment ? "Active candidates" : "Active workforce"}</span>
            <strong className="hrd-metric-value">
              {canViewRecruitment
                ? recruitment.status === "loading" ? "…" : recruitment.status === "error" ? "—" : numberFormat.format(recruitment.data.active_candidates)
                : dashboard.status === "loading" ? "…" : dashboard.status === "error" ? "—" : dashboardData ? numberFormat.format(dashboardData.summary.active_employees) : "—"}
            </strong>
            <span className="hrd-metric-note">
              {canViewRecruitment ? recruitment.status === "error" ? "Recruitment summary unavailable" : "Candidates currently in the pipeline" : dashboardData ? `${numberFormat.format(dashboardData.summary.departments)} ${dashboardData.summary.departments === 1 ? "department" : "departments"}` : "Organization headcount"}
            </span>
          </article>
        )}
      </section>

      <nav className="hrd-tabs" role="tablist" aria-label="HR dashboard sections">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`hrd-tab-${tab.id}`}
            type="button"
            role="tab"
            className="hrd-tab"
            aria-selected={activeTab === tab.id}
            aria-controls="hrd-section-panel"
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={handleTabKeyDown}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {notice && (
        <div className="hrd-banner is-success" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={14} /></button>
        </div>
      )}
      {actionError && (
        <div className="hrd-banner is-error" role="alert">
          <span>{actionError}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => setActionError("")}><X size={14} /></button>
        </div>
      )}

      <div id="hrd-section-panel" role="tabpanel" aria-labelledby={`hrd-tab-${activeTab}`}>
        {activeTab === "action" && (
          <div className="hrd-panel-grid">
            <section className="hrd-panel" aria-labelledby="hrd-approvals-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-approvals-title">Approvals queue</h2>
                {(canApproveLeave || canApproveAttendance) && (
                  <Link href="/manager-approvals" className="hrd-text-button">
                    Open queue <ArrowRight size={12} />
                  </Link>
                )}
              </div>

              {approvalsLoading ? (
                <PanelState title="Loading approvals" detail="Checking pending leave and attendance requests." />
              ) : approvalsError ? (
                <PanelState title="Approvals unavailable" detail={approvalsError} retry={retry} error />
              ) : pendingApprovals.length === 0 ? (
                <div className="hrd-empty">
                  <span className="hrd-empty-icon"><ClipboardCheck size={18} /></span>
                  <strong>No pending approvals</strong>
                  <p>Leave and attendance regularization requests waiting for your review will appear here.</p>
                </div>
              ) : (
                <div className="hrd-requests">
                  {pendingApprovals.slice(0, 6).map((item) => (
                    <article className="hrd-request" key={item.key}>
                      <span className={`hrd-avatar ${item.tint}`} aria-hidden="true">{initials(item.fullName)}</span>
                      <div className="hrd-request-copy">
                        <strong>{item.fullName}</strong>
                        <small>{item.subtitle}</small>
                      </div>
                      <div className="hrd-request-actions">
                        <button
                          className="approve"
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => void reviewRequest(item, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => void reviewRequest(item, "rejected")}
                        >
                          Decline
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="hrd-panel" aria-labelledby="hrd-alerts-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-alerts-title">To-do &amp; alerts</h2>
                <span className="hrd-panel-caption">{todoItems.length} {todoItems.length === 1 ? "item" : "items"}</span>
              </div>
              {todoItems.length === 0 ? (
                <div className="hrd-empty">
                  <span className="hrd-empty-icon"><Check size={18} /></span>
                  <strong>All caught up</strong>
                  <p>No setup gaps or overdue HR items need attention right now.</p>
                </div>
              ) : (
                <div className="hrd-alerts">
                  {todoItems.map((item) => (
                    <div className={`hrd-alert ${item.tone}`} key={item.key}>
                      <i className="hrd-alert-dot" aria-hidden="true" />
                      <div className="hrd-alert-copy">
                        <strong>{item.title}</strong>
                        <small>{item.detail}</small>
                      </div>
                      {item.href ? (
                        <Link href={item.href} className="hrd-text-button">
                          {item.cta} <ArrowRight size={12} />
                        </Link>
                      ) : item.onClick ? (
                        <button type="button" className="hrd-text-button" onClick={item.onClick}>
                          {item.cta} <ArrowRight size={12} />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === "people" && (
          <div className="hrd-people-grid">
            <section className="hrd-panel" aria-labelledby="hrd-recent-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-recent-title">Recent employees</h2>
                <Link href="/employees" className="hrd-text-button">Directory <ArrowRight size={12} /></Link>
              </div>
              {dashboard.status === "loading" ? (
                <PanelState title="Loading employees" detail="Fetching recent employee records." />
              ) : dashboard.status === "error" ? (
                <PanelState title="Directory unavailable" detail={dashboard.message} retry={retry} error />
              ) : dashboardData && dashboardData.recent_employees.length === 0 ? (
                <div className="hrd-empty">
                  <span className="hrd-empty-icon"><UsersRound size={18} /></span>
                  <strong>No employees yet</strong>
                  <p>Add your first employee to see recent records here.</p>
                </div>
              ) : (
                <div className="hrd-employee-list">
                  {dashboardData?.recent_employees.map((person, index) => (
                    <article className="hrd-employee" key={person.id}>
                      <span className={`hrd-avatar ${avatarTints[index % avatarTints.length]}`} aria-hidden="true">
                        {initials(person.full_name)}
                      </span>
                      <div className="hrd-employee-copy">
                        <strong>{person.full_name}</strong>
                        <small>
                          {[person.job_title || "Role not assigned", person.department_name || "Unassigned"].join(" · ")}
                        </small>
                      </div>
                      <span className="hrd-code">{person.employee_code}</span>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="hrd-panel" aria-labelledby="hrd-workforce-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-workforce-title">Workforce mix</h2>
                <span className="hrd-panel-caption">
                  {dashboardData ? `${numberFormat.format(dashboardData.summary.employees)} employees` : ""}
                </span>
              </div>
              {dashboard.status === "loading" ? (
                <PanelState title="Loading workforce mix" detail="Calculating department headcount." />
              ) : dashboard.status === "error" ? (
                <PanelState title="Workforce mix unavailable" detail={dashboard.message} retry={retry} error />
              ) : dashboardData ? (
                <>
                  {dashboardData.department_distribution.length === 0 ? (
                    <div className="hrd-empty">
                      <span className="hrd-empty-icon"><UsersRound size={18} /></span>
                      <strong>No departments yet</strong>
                      <p>Assign active employees to departments to view workforce distribution.</p>
                    </div>
                  ) : (
                    <div className="hrd-dept-list">
                      {dashboardData.department_distribution.slice(0, 5).map((dept) => (
                        <div className="hrd-dept" key={dept.name}>
                          <div className="hrd-dept-top">
                            <span>{dept.name}</span>
                            <strong>{numberFormat.format(dept.employee_count)}</strong>
                          </div>
                          <div className="hrd-track">
                            <i style={{ width: `${Math.max(6, Math.round((dept.employee_count / maxDeptCount) * 100))}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="hrd-workforce-stats">
                    <div className="hrd-workforce-stat">
                      <strong>{numberFormat.format(dashboardData.summary.active_employees)}</strong>
                      <span>Active</span>
                    </div>
                    <div className="hrd-workforce-stat">
                      <strong>{numberFormat.format(dashboardData.summary.new_hires_this_month)}</strong>
                      <span>New hires this month</span>
                    </div>
                  </div>
                </>
              ) : null}
            </section>
          </div>
        )}

        {activeTab === "attendance" && (
          <div className="hrd-attendance-grid">
            <section className="hrd-panel" aria-labelledby="hrd-attendance-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-attendance-title">Attendance snapshot · today</h2>
                {canManageAttendance && (
                  <Link href="/attendance" className="hrd-text-button">Operations <ArrowRight size={12} /></Link>
                )}
              </div>
              {!canViewAttendance ? (
                <PanelState title="Attendance not enabled" detail="Your current role or subscription does not include attendance." />
              ) : attendance.status === "loading" ? (
                <PanelState title="Loading attendance" detail="Fetching today’s attendance snapshot." />
              ) : attendance.status === "error" ? (
                <PanelState title="Attendance unavailable" detail={attendance.message} retry={retry} error />
              ) : attendanceData ? (
                <div className="hrd-attendance-content">
                  <div
                    className="hrd-ring"
                    role="img"
                    aria-label={`${attendanceData.present} of ${attendanceData.active_employees} employees present today`}
                    style={{ background: `conic-gradient(var(--hrd-teal) 0 ${presentPercent}%, #e7efeb ${presentPercent}% 100%)` }}
                  >
                    <div className="hrd-ring-copy">
                      <strong>{numberFormat.format(attendanceData.present)}</strong>
                      <span>of {numberFormat.format(attendanceData.active_employees)} in</span>
                    </div>
                  </div>
                  <div className="hrd-attendance-stats">
                    <div className="hrd-attendance-stat">
                      <strong>{numberFormat.format(attendanceData.marked)} / {numberFormat.format(attendanceData.active_employees)}</strong>
                      <span>Marked</span>
                    </div>
                    <div className="hrd-attendance-stat">
                      <strong>{numberFormat.format(attendanceData.absent)}</strong>
                      <span>Absent</span>
                    </div>
                    <div className="hrd-attendance-stat">
                      <strong>{numberFormat.format(attendanceData.half_day)}</strong>
                      <span>Half day</span>
                    </div>
                    <div className="hrd-attendance-stat">
                      <strong>{numberFormat.format(attendanceData.on_leave)}</strong>
                      <span>On leave</span>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="hrd-panel" aria-labelledby="hrd-timeoff-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-timeoff-title">Upcoming time off</h2>
                <span className="hrd-panel-caption">Next 30 days</span>
              </div>
              {!canViewLeave ? (
                <PanelState title="Leave calendar not enabled" detail="Your current role or subscription does not include leave." />
              ) : leaveItems.status === "loading" ? (
                <PanelState title="Loading time off" detail="Checking approved and pending leave." />
              ) : leaveItems.status === "error" ? (
                <PanelState title="Time off unavailable" detail={leaveItems.message} retry={retry} error />
              ) : upcomingLeave.length === 0 ? (
                <div className="hrd-empty">
                  <span className="hrd-empty-icon"><CalendarDays size={18} /></span>
                  <strong>No upcoming time off</strong>
                  <p>There are no leave requests in this window.</p>
                </div>
              ) : (
                <ul className="hrd-leave-list">
                  {upcomingLeave.slice(0, 5).map((item) => (
                    <li className="hrd-leave-row" key={item.id}>
                      <span className="hrd-leave-date">{formatShortDate(item.starts_on)}</span>
                      <span className="hrd-leave-person">
                        <strong>{item.full_name}</strong>
                        <small>{item.leave_type}{item.department_name ? ` · ${item.department_name}` : ""}</small>
                      </span>
                      <span className={`hrd-pill ${item.status}`}>{item.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {activeTab === "operations" && (
          <div className="hrd-payroll-grid">
            {canViewPayroll ? (
              <section className="hrd-panel" aria-labelledby="hrd-payroll-title">
                <div className="hrd-run-heading">
                  <h2 id="hrd-payroll-title">
                    {latestRun
                      ? `Payroll run · ${formatShortDate(latestRun.period_start)} – ${formatShortDate(latestRun.period_end)}`
                      : "Latest payroll run"}
                  </h2>
                  {latestRun && (
                    <span className={`hrd-pill ${latestRun.status.toLowerCase()}`}>
                      {latestRun.status === "locked" && <LockKeyhole size={11} />}
                      {latestRun.status.replace(/_/g, " ")}
                    </span>
                  )}
                </div>
                {payroll.status === "loading" ? (
                  <PanelState title="Loading payroll" detail="Checking the latest payroll run." />
                ) : payroll.status === "error" ? (
                  <PanelState title="Payroll unavailable" detail={payroll.message} retry={retry} error />
                ) : !latestRun ? (
                  <div className="hrd-empty">
                    <span className="hrd-empty-icon"><FileText size={18} /></span>
                    <strong>No payroll runs yet</strong>
                    <p>Run status will appear here when payroll is processed.</p>
                  </div>
                ) : (
                  <div className="hrd-payroll-steps">
                    <div className="hrd-payroll-step done">
                      <strong><Check size={13} /> Attendance</strong>
                      <span>Period linked</span>
                    </div>
                    <div className={`hrd-payroll-step ${latestRun.status === "locked" ? "done" : "review"}`}>
                      <strong><LockKeyhole size={13} /> Payroll</strong>
                      <span>
                        {titleCase(latestRun.status)} · {numberFormat.format(latestRun.employee_count)}{" "}
                        {latestRun.employee_count === 1 ? "employee" : "employees"}
                      </span>
                    </div>
                    <div className={`hrd-payroll-step ${latestRun.status === "locked" ? "review" : "neutral"}`}>
                      <strong><FileText size={13} /> Payslips</strong>
                      <span>{latestRun.status === "locked" ? "Available to employees" : "Pending lock"}</span>
                    </div>
                  </div>
                )}
              </section>
            ) : (
              <section className="hrd-panel" aria-labelledby="hrd-onboarding-title">
                <div className="hrd-panel-title">
                  <h2 id="hrd-onboarding-title">Onboarding progress</h2>
                  {canManageOnboarding && (
                    <Link href="/onboarding" className="hrd-text-button">Tasks <ArrowRight size={12} /></Link>
                  )}
                </div>
                {!canViewOnboarding ? (
                  <PanelState title="Payroll access is separate" detail="Payroll runs are restricted to Payroll Admin and Super Admin roles." />
                ) : onboarding.status === "loading" ? (
                  <PanelState title="Loading onboarding" detail="Checking current onboarding task progress." />
                ) : onboarding.status === "error" ? (
                  <PanelState title="Onboarding unavailable" detail={onboarding.message} retry={retry} error />
                ) : !onboardingData || onboardingData.total_tasks === 0 ? (
                  <div className="hrd-empty">
                    <span className="hrd-empty-icon"><ClipboardCheck size={18} /></span>
                    <strong>No onboarding tasks yet</strong>
                    <p>Task progress will appear once onboarding checklists are configured.</p>
                  </div>
                ) : (
                  <>
                    <div className="hrd-onboarding-track" role="img" aria-label={`${onboardingData.completed} completed, ${onboardingData.in_progress} in progress, ${onboardingData.not_started} not started, ${onboardingData.overdue} overdue`}>
                      <span className="is-completed" style={{ flexGrow: onboardingData.completed }} />
                      <span className="is-progress" style={{ flexGrow: onboardingData.in_progress }} />
                      <span className="is-not-started" style={{ flexGrow: onboardingData.not_started }} />
                      <span className="is-overdue" style={{ flexGrow: onboardingData.overdue }} />
                    </div>
                    <div className="hrd-onboarding-stats">
                      <div className="hrd-attendance-stat"><strong>{numberFormat.format(onboardingData.completed)}</strong><span>Completed</span></div>
                      <div className="hrd-attendance-stat"><strong>{numberFormat.format(onboardingData.in_progress)}</strong><span>In progress</span></div>
                      <div className="hrd-attendance-stat"><strong>{numberFormat.format(onboardingData.not_started)}</strong><span>Not started</span></div>
                      <div className="hrd-attendance-stat"><strong>{numberFormat.format(onboardingData.overdue)}</strong><span>Overdue</span></div>
                    </div>
                  </>
                )}
              </section>
            )}

            <section className="hrd-panel" aria-labelledby="hrd-pipeline-title">
              <div className="hrd-panel-title">
                <h2 id="hrd-pipeline-title">Recruitment pipeline</h2>
                {canViewRecruitment && (
                  <Link href="/recruitment" className="hrd-text-button">Recruitment <ArrowRight size={12} /></Link>
                )}
              </div>
              {!canViewRecruitment ? (
                <PanelState title="Recruitment not enabled" detail="Your current role or subscription does not include recruitment." />
              ) : recruitment.status === "loading" ? (
                <PanelState title="Loading recruitment" detail="Fetching candidate pipeline totals." />
              ) : recruitment.status === "error" ? (
                <PanelState title="Recruitment unavailable" detail={recruitment.message} retry={retry} error />
              ) : (
                <>
                  <div className="hrd-pipeline">
                    {recruitmentRows.map((row, index) => (
                      <div key={row.label}>
                        <div className="hrd-pipeline-row">
                          <span>{row.label}</span>
                          <strong>{numberFormat.format(row.count)}</strong>
                        </div>
                        <div className={`hrd-pipeline-bar tone-${index % 3}`}>
                          <i style={{ width: row.count > 0 ? `${Math.max(8, Math.round((row.count / maxRecruitmentCount) * 100))}%` : "6px" }} />
                        </div>
                      </div>
                    ))}
                  </div>
                  {recruitment.data.total_candidates === 0 && (
                    <p className="hrd-pipeline-note">Candidate totals appear when records are added.</p>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </section>
  );
}
