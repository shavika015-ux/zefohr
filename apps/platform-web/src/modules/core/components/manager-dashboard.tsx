import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, CalendarDays, CircleAlert, UsersRound } from "lucide-react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import type { User } from "../../../lib/types";
import "./manager-dashboard.css";

type AttendanceStatus = "present" | "absent" | "half_day" | "work_from_home" | "on_leave" | null;
type TeamItem = {
  employee_id: string;
  employee_code: string;
  full_name: string;
  job_title: string | null;
  department_name: string | null;
  attendance_id: string | null;
  status: AttendanceStatus;
  check_in_at: string | null;
  check_out_at: string | null;
  note: string | null;
};
type TeamAttendance = {
  work_date: string;
  timezone: string;
  manager: { full_name: string };
  summary: {
    active_employees: number;
    marked: number;
    present: number;
    absent: number;
    half_day: number;
    on_leave: number;
  };
  items: TeamItem[];
};
type LeaveItem = {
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
  submitted_by?: string | null;
  created_at?: string | null;
};
type LeaveCalendar = { from: string; to: string; timezone: string; items: LeaveItem[] };
type AttendanceCorrection = {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  work_date: string;
  requested_status: string;
  check_in_at: string | null;
  check_out_at: string | null;
  reason: string;
  status: string;
  is_own_request?: boolean;
  created_at?: string | null;
};
type AttendanceRequestType = "on_duty" | "work_from_home" | "comp_off" | "overtime";
type AttendanceWorkRequest = {
  id: string;
  employee_id?: string;
  employee_code?: string;
  full_name?: string;
  request_type: AttendanceRequestType;
  work_date: string;
  hours: string | number | null;
  reason: string;
  status: string;
  created_at?: string | null;
  submitted_by?: string | null;
};
type AttendanceSubmission = {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  job_title: string | null;
  department_name: string | null;
  work_date: string;
  status: AttendanceStatus;
  worked_minutes: number;
  approval_status: string;
  submitted_at: string | null;
  session_count?: number;
};
type ManagerApprovalItem = {
  key: string;
  id: string;
  kind: "submission" | "correction" | "request";
  full_name: string;
  employee_id?: string;
  employee_code: string;
  job_title?: string | null;
  department_name?: string | null;
  category: string;
  categoryTone: "gold" | "teal" | "slate";
  work_date: string;
  created_at?: string | null;
  chips: string[];
  reason: string;
};
type TabKey = "today" | "attendance" | "approvals";
type AsyncResult<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

const numberFormat = new Intl.NumberFormat("en-IN");
const shortDateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const fullDateYearFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const heroDateFormat = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long" });
const requestTypeLabels: Record<AttendanceRequestType, string> = {
  on_duty: "On-duty",
  work_from_home: "Work from home",
  comp_off: "Comp-off",
  overtime: "Overtime",
};

function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseDateOnly(value: string | null | undefined) {
  if (!value) return null;
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function showDate(value: string | null | undefined) {
  const parsed = parseDateOnly(value);
  return parsed ? shortDateFormat.format(parsed) : "Date not provided";
}

function showFullDate(value: string | null | undefined) {
  const parsed = parseDateOnly(value);
  return parsed ? fullDateYearFormat.format(parsed) : "Date not provided";
}

function showDateRange(start: string, end: string) {
  const from = parseDateOnly(start);
  const to = parseDateOnly(end);
  if (!from) return "Date not provided";
  if (!to || start.slice(0, 10) === end.slice(0, 10)) return fullDateYearFormat.format(from);
  if (from.getFullYear() === to.getFullYear() && from.getMonth() === to.getMonth()) {
    return `${from.getDate()} – ${fullDateYearFormat.format(to)}`;
  }
  return `${shortDateFormat.format(from)} – ${fullDateYearFormat.format(to)}`;
}

function inclusiveDayCount(start: string, end: string) {
  const from = parseDateOnly(start);
  const to = parseDateOnly(end);
  if (!from || !to) return null;
  const diff = Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  if (diff < 1) return null;
  return `${diff} ${diff === 1 ? "day" : "days"}`;
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "?";
}

function avatarTone(seed: string) {
  let sum = 0;
  for (let index = 0; index < seed.length; index += 1) sum += seed.charCodeAt(index);
  return sum % 2 === 0 ? "teal" : "gold";
}

function statusName(status: AttendanceStatus) {
  if (!status) return "Not marked";
  if (status === "work_from_home") return "Remote";
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function attendanceTone(status: Exclude<AttendanceStatus, null>) {
  if (status === "work_from_home") return "remote";
  if (status === "half_day") return "half-day";
  if (status === "absent") return "absent";
  if (status === "on_leave") return "leave";
  return "approved";
}

function leaveTypeTone(value: string) {
  const normalized = value.toLowerCase();
  if (normalized.includes("sick")) return "gold";
  if (normalized.includes("earned") || normalized.includes("privilege")) return "slate";
  return "teal";
}

function formatLeaveType(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatTime(value: string | null, timezone: string) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(parsed);
}

function formatWorkedHours(minutes: number) {
  const safe = Math.max(0, Math.floor(minutes));
  return `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, "0")}m`;
}

function PanelState({ title, detail, retry, error = false }: {
  title: string; detail: string; retry?: () => void; error?: boolean;
}) {
  return <div className={`md-state${error ? " error" : ""}`} role={error ? "alert" : undefined}>
    {error ? <CircleAlert size={19} aria-hidden="true" /> : <span className="md-skeleton-mark" aria-hidden="true" />}
    <div className="md-state-copy"><strong>{title}</strong><p>{detail}</p></div>
    {retry && <button type="button" onClick={retry}>Try again</button>}
  </div>;
}

function AttendanceRing({ team }: { team: TeamAttendance }) {
  const categories = [
    { key: "present", label: "Present", count: team.items.filter((item) => item.status === "present").length, color: "#367f75" },
    { key: "home", label: "Working remotely", count: team.items.filter((item) => item.status === "work_from_home").length, color: "#688296" },
    { key: "half", label: "Half day", count: team.summary.half_day, color: "#d0a14f" },
    { key: "leave", label: "On leave", count: team.summary.on_leave, color: "#6e7e99" },
    { key: "absent", label: "Absent", count: team.summary.absent, color: "#b6614d" },
    { key: "unmarked", label: "Not marked", count: Math.max(0, team.summary.active_employees - team.summary.marked), color: "#d9e1df" },
  ];
  const total = categories.reduce((sum, item) => sum + item.count, 0);
  const circumference = 2 * Math.PI * 45;
  let offset = 0;

  return <>
    <div className="md-attendance-summary">
      <div className="md-attendance-big">
        <strong>{numberFormat.format(team.summary.present)}</strong>
        <span>present today</span>
        <small>{numberFormat.format(team.summary.marked)} of {numberFormat.format(team.summary.active_employees)} team members marked</small>
      </div>
      <div className="md-ring-wrap">
        <svg className="md-ring" viewBox="0 0 112 112" role="img" aria-label={`Team attendance distribution: ${categories.map((item) => `${item.label} ${item.count}`).join(", ")}`}>
          <circle className="md-ring-track" cx="56" cy="56" r="45" />
          {categories.filter((item) => item.count > 0 && total > 0).map((item) => {
            const length = circumference * item.count / total;
            const visibleLength = Math.max(0, length - (categories.filter((entry) => entry.count > 0).length > 1 ? 2 : 0));
            const dash = `${visibleLength} ${circumference - visibleLength}`;
            const circle = <circle key={item.key} className="md-ring-segment" cx="56" cy="56" r="45" stroke={item.color}
              strokeDasharray={dash} strokeDashoffset={-offset} />;
            offset += length;
            return circle;
          })}
        </svg>
        <div className="md-ring-center"><strong>{numberFormat.format(team.summary.active_employees)}</strong><span>team members</span></div>
      </div>
    </div>
    <div className="md-attendance-legend" role="list" aria-label="Attendance status counts">
      {categories.map((item) => <div className="md-legend-item" role="listitem" key={item.key}>
        <span className={`md-legend-dot md-${item.key}`} aria-hidden="true" /><span>{item.label}</span>
        <strong>{numberFormat.format(item.count)}</strong>
      </div>)}
    </div>
  </>;
}

export function ManagerDashboard({ user }: { user: User }) {
  const enabledModules = user.enabledModules ?? [];
  const permissions = user.permissionCodes ?? [];
  const canViewAttendance = enabledModules.includes("attendance") && permissions.includes("hrms.attendance.view");
  const canViewLeave = enabledModules.includes("leave") && permissions.includes("hrms.leave.view");
  const canReviewLeave = enabledModules.includes("leave") && permissions.some((code) => ["hrms.leave.approve", "hrms.leave.manage"].includes(code));
  const canApproveAttendance = enabledModules.includes("attendance") && permissions.includes("hrms.attendance.approve");

  const [reloadKey, setReloadKey] = useState(0);
  const [activeTab, setActiveTab] = useState<TabKey>("today");
  const [attendance, setAttendance] = useState<AsyncResult<TeamAttendance | null>>({ status: "loading" });
  const [leave, setLeave] = useState<AsyncResult<LeaveItem[]>>({ status: "loading" });
  const [approvals, setApprovals] = useState<AsyncResult<ManagerApprovalItem[]>>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [busyKey, setBusyKey] = useState("");
  const [comments, setComments] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);
  const dates = useMemo(() => {
    const from = localDate(new Date());
    const end = new Date();
    end.setDate(end.getDate() + 30);
    return { from, to: localDate(end) };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewAttendance) {
      setAttendance({ status: "ready", data: null });
      return () => { active = false; };
    }
    setAttendance({ status: "loading" });
    api<TeamAttendance>("/hrms/attendance/team")
      .then((data) => { if (active) setAttendance({ status: "ready", data }); })
      .catch((error: unknown) => {
        if (active) setAttendance({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewAttendance, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewLeave) {
      setLeave({ status: "ready", data: [] });
      return () => { active = false; };
    }
    setLeave({ status: "loading" });
    api<LeaveCalendar>(`/hrms/leave/calendar?from=${encodeURIComponent(dates.from)}&to=${encodeURIComponent(dates.to)}`)
      .then((data) => {
        if (!active) return;
        const upcoming = data.items
          .filter((item) => item.ends_on.slice(0, 10) >= dates.from)
          .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
        setLeave({ status: "ready", data: upcoming });
      })
      .catch((error: unknown) => {
        if (active) setLeave({ status: "error", message: error instanceof Error ? error.message : "Please try again." });
      });
    return () => { active = false; };
  }, [canViewLeave, dates.from, dates.to, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!canViewAttendance && !canApproveAttendance) {
      setApprovals({ status: "ready", data: [] });
      return () => { active = false; };
    }
    setApprovals({ status: "loading" });
    const tz = attendance.status === "ready" && attendance.data?.timezone ? attendance.data.timezone : "Asia/Kolkata";
    const calls: Promise<unknown>[] = [
      canViewAttendance
        ? api<{ items: AttendanceSubmission[] }>("/hrms/attendance/submissions?status=submitted&limit=100")
        : Promise.resolve({ items: [] }),
      canViewAttendance
        ? api<{ items: AttendanceCorrection[] }>("/hrms/attendance/corrections?status=pending&limit=100")
        : Promise.resolve({ items: [] }),
      canApproveAttendance
        ? api<{ items: AttendanceWorkRequest[] }>("/hrms/attendance/requests?status=pending&limit=100")
        : Promise.resolve({ items: [] }),
    ];
    Promise.allSettled(calls).then(([submissionResult, correctionResult, requestResult]) => {
      if (!active) return;
      const items: ManagerApprovalItem[] = [];
      const failures: string[] = [];

      if (submissionResult.status === "fulfilled") {
        const list = (submissionResult.value as { items: AttendanceSubmission[] }).items;
        for (const item of list) {
          const derived = item.status === "absent" && item.worked_minutes > 0
            ? "Short hours / Absent"
            : statusName(item.status);
          const chips = [showFullDate(item.work_date), formatWorkedHours(item.worked_minutes), derived];
          if (item.session_count && item.session_count > 1) chips.push(`${item.session_count} sessions`);
          items.push({
            key: `submission:${item.id}`,
            id: item.id,
            kind: "submission",
            full_name: item.full_name,
            employee_id: item.employee_id,
            employee_code: item.employee_code,
            job_title: item.job_title,
            department_name: item.department_name,
            category: "Daily attendance",
            categoryTone: "teal",
            work_date: item.work_date,
            created_at: item.submitted_at,
            chips,
            reason: "",
          });
        }
      } else if (canViewAttendance) {
        failures.push(submissionResult.reason instanceof Error ? submissionResult.reason.message : "Could not load attendance submissions.");
      }

      if (correctionResult.status === "fulfilled") {
        const list = (correctionResult.value as { items: AttendanceCorrection[] }).items
          .filter((item) => item.status === "pending" && !item.is_own_request);
        for (const item of list) {
          const chips = [showFullDate(item.work_date), statusName(item.requested_status as AttendanceStatus)];
          if (item.check_out_at) chips.push(`Requested out ${formatTime(item.check_out_at, tz)}`);
          else if (item.check_in_at) chips.push(`Requested in ${formatTime(item.check_in_at, tz)}`);
          items.push({
            key: `correction:${item.id}`,
            id: item.id,
            kind: "correction",
            full_name: item.full_name,
            employee_id: item.employee_id,
            employee_code: item.employee_code,
            category: "Attendance regularization",
            categoryTone: "gold",
            work_date: item.work_date,
            created_at: item.created_at,
            chips,
            reason: item.reason,
          });
        }
      } else if (canViewAttendance) {
        failures.push(correctionResult.reason instanceof Error ? correctionResult.reason.message : "Could not load attendance corrections.");
      }

      if (requestResult.status === "fulfilled") {
        const list = (requestResult.value as { items: AttendanceWorkRequest[] }).items
          .filter((item) => item.status === "pending" && (!user.id || item.submitted_by !== user.id));
        for (const item of list) {
          const chips = [showFullDate(item.work_date)];
          if (item.hours != null && Number(item.hours) > 0) chips.push(`${item.hours} hrs`);
          else chips.push("1 day");
          items.push({
            key: `request:${item.id}`,
            id: item.id,
            kind: "request",
            full_name: item.full_name || "Team member",
            employee_id: item.employee_id,
            employee_code: item.employee_code || "",
            category: requestTypeLabels[item.request_type] || formatLeaveType(item.request_type),
            categoryTone: item.request_type === "comp_off" ? "slate" : "teal",
            work_date: item.work_date,
            created_at: item.created_at,
            chips,
            reason: item.reason,
          });
        }
      } else if (canApproveAttendance) {
        failures.push(requestResult.reason instanceof Error ? requestResult.reason.message : "Could not load attendance requests.");
      }

      if (failures.length && !items.length) {
        setApprovals({ status: "error", message: failures.join(" ") });
      } else {
        items.sort((a, b) => b.work_date.localeCompare(a.work_date));
        setApprovals({ status: "ready", data: items });
      }
    });
    return () => { active = false; };
  }, [canViewAttendance, canApproveAttendance, reloadKey, user.id]);

  const team = attendance.status === "ready" ? attendance.data : null;
  const teamById = useMemo(() => {
    const map = new Map<string, TeamItem>();
    for (const member of team?.items ?? []) map.set(member.employee_id, member);
    return map;
  }, [team]);

  const visibleTeam = useMemo(() => {
    if (!team) return [];
    const normalized = query.trim().toLowerCase();
    return team.items.filter((item) => {
      const matchesText = !normalized || `${item.full_name} ${item.employee_code} ${item.job_title ?? ""} ${item.department_name ?? ""}`.toLowerCase().includes(normalized);
      const matchesStatus = statusFilter === "all" || (statusFilter === "unmarked" ? !item.status : item.status === statusFilter);
      return matchesText && matchesStatus;
    });
  }, [team, query, statusFilter]);

  const pendingLeaves = useMemo(
    () => (leave.status === "ready" ? leave.data.filter((item) => item.status === "pending") : []),
    [leave],
  );
  const reviewableLeaves = useMemo(
    () => pendingLeaves.filter((item) => !user.id || item.submitted_by !== user.id),
    [pendingLeaves, user.id],
  );
  const approvedLeavesCount = leave.status === "ready" ? leave.data.filter((item) => item.status === "approved").length : 0;
  const pendingAttendanceApprovals = approvals.status === "ready" ? approvals.data : [];
  const totalPendingApprovals = reviewableLeaves.length + pendingAttendanceApprovals.length;
  const todayText = heroDateFormat.format(new Date());
  const firstName = user.fullName.trim().split(/\s+/)[0] || "there";

  const tabs = useMemo(() => {
    const list: Array<{ key: TabKey; label: string; count?: number }> = [{ key: "today", label: "Today" }];
    if (canViewAttendance) list.push({ key: "attendance", label: "Team attendance" });
    if (canViewLeave || canReviewLeave || canApproveAttendance) {
      list.push({ key: "approvals", label: "Leave & approvals", count: totalPendingApprovals });
    }
    return list;
  }, [canViewAttendance, canViewLeave, canReviewLeave, canApproveAttendance, totalPendingApprovals]);

  useEffect(() => {
    if (!tabs.some((tab) => tab.key === activeTab)) setActiveTab(tabs[0]?.key ?? "today");
  }, [tabs, activeTab]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: TabKey) => {
    const index = tabs.findIndex((tab) => tab.key === current);
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length : -1;
    if (next >= 0) {
      event.preventDefault();
      const target = tabs[next];
      setActiveTab(target.key);
      document.getElementById(`manager-tab-${target.key}`)?.focus();
    }
  };

  const decideLeave = async (item: LeaveItem, status: "approved" | "rejected") => {
    const key = `leave:${item.id}`;
    setBusyKey(key); setActionError(""); setNotice("");
    try {
      await api(`/hrms/leave/requests/${encodeURIComponent(item.id)}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status, decision_note: null }),
      });
      setNotice(status === "approved" ? `Approved leave request for ${item.full_name}.` : `Rejected leave request for ${item.full_name}.`);
      retry();
    } catch (problem) {
      setActionError(problem instanceof Error ? problem.message : "Could not update this leave request.");
    } finally { setBusyKey(""); }
  };

  const decideAttendanceApproval = async (item: ManagerApprovalItem, status: "approved" | "rejected") => {
    setBusyKey(item.key); setActionError(""); setNotice("");
    const comment = comments[item.key]?.trim() || null;
    try {
      const path = item.kind === "submission"
        ? `/hrms/attendance/submissions/${encodeURIComponent(item.id)}`
        : item.kind === "correction"
          ? `/hrms/attendance/corrections/${encodeURIComponent(item.id)}`
          : `/hrms/attendance/requests/${encodeURIComponent(item.id)}/review`;
      await api(path, {
        method: "PATCH",
        body: JSON.stringify(item.kind === "submission" ? { status, comment } : { status, decision_note: comment }),
      });
      setComments((current) => {
        const next = { ...current };
        delete next[item.key];
        return next;
      });
      setNotice(status === "approved" ? `Approved ${item.category.toLowerCase()} for ${item.full_name}.` : `Rejected ${item.category.toLowerCase()} for ${item.full_name}.`);
      retry();
    } catch (problem) {
      setActionError(problem instanceof Error ? problem.message : "Could not update this request.");
    } finally { setBusyKey(""); }
  };

  if (!canViewAttendance && !canViewLeave) {
    return <section className="manager-dashboard" aria-label="Manager dashboard">
      <header className="md-hero">
        <div className="md-hero-copy">
          <span className="md-hero-eyebrow"><i aria-hidden="true" />MANAGER WORKSPACE</span>
          <h2>Good to see you, <strong>{firstName}.</strong></h2>
          <p>Your daily team view will appear when attendance or leave access is assigned.</p>
        </div>
        <div className="md-hero-actions">
          <span className="md-date-pill">{todayText}</span>
        </div>
      </header>
      <div className="md-panel"><div className="md-empty-box"><UsersRound size={20} aria-hidden="true" /><strong>No team modules assigned</strong><span>Ask your workspace administrator to grant team attendance or leave viewing access.</span></div></div>
    </section>;
  }

  const unmarkedCount = team ? Math.max(0, team.summary.active_employees - team.summary.marked) : 0;

  return <section className="manager-dashboard" aria-label="Manager daily workspace">
    <header className="md-hero">
      <div className="md-hero-orbits" aria-hidden="true"><span className="md-orbit-outer" /><span className="md-orbit-inner" /></div>
      <div className="md-hero-copy">
        <span className="md-hero-eyebrow"><i aria-hidden="true" />MANAGER WORKSPACE</span>
        <h2>Good to see you, <strong>{firstName}.</strong></h2>
        <p>A focused view of your team today. Start with what needs your attention.</p>
      </div>
      <div className="md-hero-actions">
        <span className="md-date-pill">{todayText}</span>
        {canViewAttendance && <Link className="md-hero-action" href="/team-attendance">Team attendance <ArrowUpRight size={14} aria-hidden="true" /></Link>}
      </div>
    </header>

    {actionError && <div className="md-banner error" role="alert"><span>{actionError}</span><button type="button" aria-label="Dismiss message" onClick={() => setActionError("")}>×</button></div>}
    {notice && <div className="md-banner success" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}

    <div className="md-metrics" aria-label="Team summary">
      {canViewAttendance ? attendance.status === "ready" && team ? <>
        <article className="md-kpi teal"><span>Team members</span><strong>{numberFormat.format(team.summary.active_employees)}</strong><small>In your reporting team</small></article>
        <article className="md-kpi navy"><span>Present today</span><strong>{numberFormat.format(team.summary.present)}</strong><small>Attendance recorded as present</small></article>
        <article className="md-kpi rust"><span>Not marked</span><strong>{numberFormat.format(unmarkedCount)}</strong><small>Awaiting an attendance mark</small></article>
      </> : <>
        <div className="md-skeleton md-skeleton-metric" aria-label="Loading team members" />
        <div className="md-skeleton md-skeleton-metric" aria-label="Loading present count" />
        <div className="md-skeleton md-skeleton-metric" aria-label="Loading unmarked count" />
      </> : null}
      {canViewLeave ? leave.status === "ready" ? (
        <article className="md-kpi gold"><span>Pending leave</span><strong>{numberFormat.format(pendingLeaves.length)}</strong><small>Requests in the next 30 days</small></article>
      ) : <div className="md-skeleton md-skeleton-metric" aria-label="Loading pending leave" /> : null}
    </div>

    <div className="md-tabs" role="tablist" aria-label="Manager dashboard sections" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          id={`manager-tab-${tab.key}`}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.key}
          aria-controls="manager-workspace-panel"
          tabIndex={activeTab === tab.key ? 0 : -1}
          onClick={() => setActiveTab(tab.key)}
          onKeyDown={(event) => onTabKeyDown(event, tab.key)}
        >
          <span>{tab.label}</span>
          {typeof tab.count === "number" && tab.count > 0 && <span className="md-tab-badge">{numberFormat.format(tab.count)}</span>}
        </button>
      ))}
    </div>

    <div className="md-tab-panel" id="manager-workspace-panel" role="tabpanel" aria-labelledby={`manager-tab-${activeTab}`} tabIndex={0}>
      {activeTab === "today" && <div className="md-main-grid">
        {canViewAttendance && <section className="md-panel" aria-labelledby="md-attendance-title">
          <div className="md-panel-heading">
            <div>
              <h3 id="md-attendance-title">Attendance snapshot</h3>
              <p>{team ? `Reporting team · ${showDate(team.work_date)}` : "Today’s team status"}</p>
            </div>
          </div>
          {attendance.status === "loading" ? <PanelState title="Loading team attendance" detail="Fetching the latest reporting-team snapshot." /> :
            attendance.status === "error" ? <PanelState title="Attendance is unavailable" detail={attendance.message} retry={retry} error /> :
              team ? team.items.length ? <AttendanceRing team={team} /> : (
                <div className="md-empty-box"><UsersRound size={19} aria-hidden="true" /><strong>No team members yet</strong><span>Employees assigned to your reporting team will appear here.</span></div>
              ) : null}
        </section>}

        {canViewLeave && <section className="md-panel md-leave-panel" aria-labelledby="md-leave-title">
          <div className="md-panel-heading">
            <div>
              <h3 id="md-leave-title">Upcoming time off</h3>
              <p>Approved and pending leave for your team · next 30 days</p>
            </div>
          </div>
          {leave.status === "loading" ? <PanelState title="Loading upcoming leave" detail="Checking the team leave calendar." /> :
            leave.status === "error" ? <PanelState title="Leave information is unavailable" detail={leave.message} retry={retry} error /> :
              <>
                <div className="md-leave-counts">
                  <span className="md-count-pill pending">{numberFormat.format(pendingLeaves.length)} pending</span>
                  <span className="md-count-pill approved">{numberFormat.format(approvedLeavesCount)} approved</span>
                </div>
                {!leave.data.length ? (
                  <div className="md-empty-box">
                    <strong>No upcoming team leave</strong>
                    <span>Nothing in this window.</span>
                  </div>
                ) : (
                  <ul className="md-leave-list">
                    {leave.data.slice(0, 5).map((item) => <li key={item.id}>
                      <span className="md-leave-date">{showDate(item.starts_on)}</span>
                      <span className={`md-avatar ${avatarTone(item.full_name)}`} aria-hidden="true">{initials(item.full_name)}</span>
                      <span className="md-leave-person"><strong>{item.full_name}</strong><small>{formatLeaveType(item.leave_type)}{item.department_name ? ` · ${item.department_name}` : ""}</small></span>
                      <span className={`md-status ${item.status}`}>{item.status === "pending" ? "Pending" : "Approved"}</span>
                    </li>)}
                  </ul>
                )}
                {canReviewLeave && <Link className="md-panel-link" href="/team-leave">Open leave calendar <ArrowUpRight size={13} aria-hidden="true" /></Link>}
              </>}
        </section>}
      </div>}

      {activeTab === "attendance" && canViewAttendance && <section className="md-panel" aria-labelledby="md-team-title">
        <div className="md-panel-heading">
          <div>
            <h3 id="md-team-title">Team attendance</h3>
            <p>People in your reporting tree · today’s check-in status</p>
          </div>
        </div>
        <div className="md-team-toolbar">
          <input
            className="md-search"
            type="search"
            aria-label="Search team members"
            placeholder="Search people"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <label>
            <span className="sr-only">Filter attendance status</span>
            <select className="md-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All statuses</option>
              <option value="present">Present</option>
              <option value="work_from_home">Remote</option>
              <option value="half_day">Half day</option>
              <option value="on_leave">On leave</option>
              <option value="absent">Absent</option>
              <option value="unmarked">Not marked</option>
            </select>
          </label>
        </div>
        {attendance.status === "loading" ? <div className="md-skeleton md-skeleton-panel" aria-label="Loading attendance list" /> :
          attendance.status === "error" ? <PanelState title="Team list unavailable" detail={attendance.message} retry={retry} error /> :
            team && <>
              {team.items.length > 0 ? <>
                <div className="md-team-table" role="table" aria-label="Team attendance for today">
                  <div className="md-team-header" role="row">
                    <span role="columnheader">Team member</span>
                    <span role="columnheader">Department</span>
                    <span role="columnheader">Check-in</span>
                    <span role="columnheader">Status</span>
                  </div>
                  {visibleTeam.length ? visibleTeam.slice(0, 12).map((item) => <div className="md-team-row" role="row" key={item.employee_id}>
                    <div className="md-team-member" role="cell">
                      <span className={`md-avatar ${avatarTone(item.full_name)}`} aria-hidden="true">{initials(item.full_name)}</span>
                      <span className="md-team-person"><strong>{item.full_name}</strong><small>{item.job_title || item.employee_code}</small></span>
                    </div>
                    <span className="md-team-department" role="cell">{item.department_name || "Department not set"}</span>
                    <span className="md-team-time" role="cell">{formatTime(item.check_in_at, team.timezone)}</span>
                    <span role="cell">
                      {item.status
                        ? <span className={`md-status ${attendanceTone(item.status)}`}>{statusName(item.status)}</span>
                        : <span className="md-status unmarked">Not marked</span>}
                    </span>
                  </div>) : <div className="md-no-results" role="row">No team members match those filters.</div>}
                </div>
                {team.items.length > 12 && <p className="md-panel-caption">Showing 12 of {numberFormat.format(team.items.length)} team members.</p>}
                <Link className="md-panel-link" href="/team-attendance">View full attendance <ArrowUpRight size={13} aria-hidden="true" /></Link>
              </> : (
                <div className="md-empty-box"><UsersRound size={19} aria-hidden="true" /><strong>Your reporting team is empty</strong><span>Team attendance will appear here when employees are assigned.</span></div>
              )}
            </>}
      </section>}

      {activeTab === "approvals" && <div className="md-approvals-grid">
        {(canViewLeave || canReviewLeave) && <section className="md-panel" aria-labelledby="md-pending-leave-title">
          <div className="md-panel-heading">
            <div>
              <div className="md-title-row">
                <h3 id="md-pending-leave-title">Pending leave requests</h3>
                <span className="md-count-pill pending">{numberFormat.format(reviewableLeaves.length)} pending</span>
              </div>
              <p>Awaiting your approval</p>
            </div>
          </div>
          {leave.status === "loading" ? <PanelState title="Loading leave requests" detail="Checking pending leave from your reporting team." /> :
            leave.status === "error" ? <PanelState title="Leave requests unavailable" detail={leave.message} retry={retry} error /> :
              !reviewableLeaves.length ? (
                <div className="md-empty-box">
                  <CalendarDays size={19} aria-hidden="true" />
                  <strong>No pending leave requests</strong>
                  <span>Leave requests submitted by your reporting team will appear here.</span>
                </div>
              ) : (
                <div className="md-approval-list">
                  {reviewableLeaves.map((item) => {
                    const member = teamById.get(item.employee_id);
                    const sublineParts = [member?.job_title || item.employee_code, item.department_name || member?.department_name, item.created_at ? `applied ${showDate(item.created_at)}` : null].filter(Boolean);
                    const days = inclusiveDayCount(item.starts_on, item.ends_on);
                    const key = `leave:${item.id}`;
                    const isBusy = busyKey === key;
                    return <article className="md-approval-card" key={item.id}>
                      <span className={`md-avatar ${avatarTone(item.full_name)}`} aria-hidden="true">{initials(item.full_name)}</span>
                      <div className="md-approval-body">
                        <div className="md-approval-head">
                          <strong>{item.full_name}</strong>
                          <span className={`md-type-pill ${leaveTypeTone(item.leave_type)}`}>{formatLeaveType(item.leave_type)}</span>
                        </div>
                        <small className="md-approval-sub">{sublineParts.join(" · ")}</small>
                        <div className="md-approval-chips">
                          <span>{showDateRange(item.starts_on, item.ends_on)}</span>
                          {days && <span>{days}</span>}
                        </div>
                        {item.reason && <p className="md-approval-reason">“{item.reason}”</p>}
                        {canReviewLeave && <div className="md-approval-actions">
                          <button type="button" className="md-approve-btn" disabled={Boolean(busyKey)} onClick={() => void decideLeave(item, "approved")}>{isBusy ? "Saving…" : "Approve"}</button>
                          <button type="button" className="md-reject-btn" disabled={Boolean(busyKey)} onClick={() => void decideLeave(item, "rejected")}>Reject</button>
                        </div>}
                      </div>
                    </article>;
                  })}
                </div>
              )}
          {canReviewLeave && <Link className="md-panel-link" href="/manager-approvals">Open manager approvals <ArrowUpRight size={13} aria-hidden="true" /></Link>}
        </section>}

        {(canViewAttendance || canApproveAttendance) && <section className="md-panel" aria-labelledby="md-manager-approvals-title">
          <div className="md-panel-heading">
            <div>
              <div className="md-title-row">
                <h3 id="md-manager-approvals-title">Manager approvals</h3>
                <span className="md-count-pill pending">{numberFormat.format(pendingAttendanceApprovals.length)} pending</span>
              </div>
              <p>Attendance and work requests</p>
            </div>
          </div>
          {approvals.status === "loading" ? <PanelState title="Loading attendance requests" detail="Checking pending corrections and work requests." /> :
            approvals.status === "error" ? <PanelState title="Attendance requests unavailable" detail={approvals.message} retry={retry} error /> :
              !pendingAttendanceApprovals.length ? (
                <div className="md-empty-box">
                  <CalendarDays size={19} aria-hidden="true" />
                  <strong>No pending attendance requests</strong>
                  <span>Regularization, work-from-home, comp-off, and overtime requests will appear here.</span>
                </div>
              ) : (
                <div className="md-approval-list">
                  {pendingAttendanceApprovals.map((item) => {
                    const member = item.employee_id ? teamById.get(item.employee_id) : undefined;
                    const sublineParts = [item.job_title || member?.job_title || item.employee_code, item.department_name || member?.department_name, item.created_at ? `${item.kind === "submission" ? "submitted" : "raised"} ${showDate(item.created_at)}` : null].filter(Boolean);
                    const isBusy = busyKey === item.key;
                    return <article className="md-approval-card" key={item.key}>
                      <span className={`md-avatar ${avatarTone(item.full_name)}`} aria-hidden="true">{initials(item.full_name)}</span>
                      <div className="md-approval-body">
                        <div className="md-approval-head">
                          <strong>{item.full_name}</strong>
                          <span className={`md-type-pill ${item.categoryTone}`}>{item.category}</span>
                        </div>
                        {sublineParts.length > 0 && <small className="md-approval-sub">{sublineParts.join(" · ")}</small>}
                        <div className="md-approval-chips">
                          {item.chips.map((chip, index) => <span key={`${item.key}-chip-${index}`}>{chip}</span>)}
                        </div>
                        {item.reason && <p className="md-approval-reason">“{item.reason}”</p>}
                        {canApproveAttendance && <>
                          <input
                            className="md-approval-comment"
                            type="text"
                            maxLength={500}
                            aria-label={`Optional comment for ${item.full_name}`}
                            placeholder="Optional comment"
                            value={comments[item.key] ?? ""}
                            onChange={(event) => setComments((current) => ({ ...current, [item.key]: event.target.value }))}
                          />
                          <div className="md-approval-actions">
                            <button type="button" className="md-approve-btn" disabled={Boolean(busyKey)} onClick={() => void decideAttendanceApproval(item, "approved")}>{isBusy ? "Saving…" : "Approve"}</button>
                            <button type="button" className="md-reject-btn" disabled={Boolean(busyKey)} onClick={() => void decideAttendanceApproval(item, "rejected")}>Reject</button>
                          </div>
                        </>}
                      </div>
                    </article>;
                  })}
                </div>
              )}
          {canApproveAttendance && <Link className="md-panel-link" href="/manager-approvals">Open manager approvals <ArrowUpRight size={13} aria-hidden="true" /></Link>}
        </section>}
      </div>}
    </div>
  </section>;
}
