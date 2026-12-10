import { useEffect, useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import { EmptyState, LoadingState } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";
import { api, downloadBlob } from "../lib/api";
import { formatDate, titleCase } from "../lib/types";
import { useSession } from "../lib/session";

type Tab = "roster" | "attendance" | "leave" | "payroll";
type Employee = { id: string; employee_code: string; full_name: string; work_email: string | null; status: string; department_name: string | null; job_title: string | null };
type Leave = { id: string; employee_code: string; full_name: string; leave_type: string; starts_on: string; ends_on: string; status: string; department_name: string | null };
type Payroll = { id: string; period_start: string; period_end: string; status: string; employee_count: number; locked_at: string | null };
type Attendance = { work_date: string; active_employees: number; present: number; absent: number; half_day: number; on_leave: number; marked: number };
const tabs: { id: Tab; label: string }[] = [{ id: "roster", label: "Employee roster" }, { id: "attendance", label: "Attendance" }, { id: "leave", label: "Leave requests" }, { id: "payroll", label: "Payroll runs" }];
const localToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const csvCell = (value: unknown) => {
  let text = value == null ? "" : String(value);
  if (/^[\t\r=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};
async function fetchEmployeeRoster() {
  const items: Employee[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 200; page++) {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("cursor", cursor);
    const result = await api<{ items: Employee[]; next_cursor: string | null }>(`/hrms/core/employees?${params}`);
    items.push(...result.items);
    if (!result.next_cursor) return items;
    cursor = result.next_cursor;
  }
  throw new Error("This roster exceeds the 20,000 employee report limit.");
}

export function ReportsPage() {
  const session = useSession();
  const enabledModules = session.user?.enabledModules ?? [];
  const visibleTabs = tabs.filter((item) =>
    item.id === "roster" ? enabledModules.includes("hrms_core") :
      item.id === "attendance" ? enabledModules.includes("attendance") :
        item.id === "leave" ? enabledModules.includes("leave") :
          enabledModules.includes("payroll"),
  );
  const visibleTabKey = visibleTabs.map((item) => item.id).join("|");
  const [tab, setTab] = useState<Tab>("roster");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leave, setLeave] = useState<Leave[]>([]);
  const [payroll, setPayroll] = useState<Payroll[]>([]);
  const [attendance, setAttendance] = useState<Attendance | null>(null);
  const [date, setDate] = useState(localToday());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = async (forTab = tab, forDate = date) => {
    setLoading(true); setError("");
    try {
      if (forTab === "roster") setEmployees(await fetchEmployeeRoster());
      if (forTab === "attendance") setAttendance(await api<Attendance>(`/hrms/attendance/summary?work_date=${encodeURIComponent(forDate)}`));
       if (forTab === "leave") setLeave((await api<{ items: Leave[] }>("/hrms/leave/requests?limit=100")).items);
      if (forTab === "payroll") setPayroll((await api<{ items: Payroll[] }>("/hrms/payroll/runs?limit=100")).items);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load this report."); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    if (!visibleTabs.some((item) => item.id === tab)) {
      if (visibleTabs[0]) setTab(visibleTabs[0].id);
      return;
    }
    void load(tab, date);
  }, [tab, visibleTabKey]);
  const changeDate = (value: string) => { setDate(value); void load("attendance", value); };
  const exportCurrent = () => {
    let headers: string[];
    let rows: unknown[][];
    if (tab === "roster") {
      headers = ["Employee code", "Name", "Work email", "Department", "Job title", "Status"];
      rows = employees.map(item => [item.employee_code, item.full_name, item.work_email, item.department_name, item.job_title, item.status]);
    } else if (tab === "attendance") {
      headers = ["Work date", "Active employees", "Present", "Absent", "Half day", "On leave", "Marked"];
      rows = attendance ? [[attendance.work_date, attendance.active_employees, attendance.present, attendance.absent, attendance.half_day, attendance.on_leave, attendance.marked]] : [];
    } else if (tab === "leave") {
      headers = ["Employee code", "Name", "Leave type", "Starts on", "Ends on", "Department", "Status"];
      rows = leave.map(item => [item.employee_code, item.full_name, item.leave_type, item.starts_on, item.ends_on, item.department_name, item.status]);
    } else {
      headers = ["Period start", "Period end", "Employees", "Status", "Locked on"];
      rows = payroll.map(item => [item.period_start, item.period_end, item.employee_count, item.status, item.locked_at]);
    }
    const csv = [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
    const datePart = tab === "attendance" ? `-${date}` : "";
    downloadBlob(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }), `zefohr-${tab}-report${datePart}.csv`);
  };
  const exportCount = tab === "roster" ? employees.length : tab === "attendance" ? Number(Boolean(attendance)) : tab === "leave" ? leave.length : payroll.length;
  return <>
    <PageHeading title="Reports" description="Operational snapshots from your employee, attendance, leave and payroll records." action={<div className="report-actions"><button className="secondary-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14}/>Refresh report</button><button className="primary-button" onClick={exportCurrent} disabled={loading || exportCount === 0}><BarChart3 size={14}/>Download CSV</button></div>} />
     <div className="report-tabs" role="tablist" aria-label="Report type">{visibleTabs.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>{item.label}</button>)}</div>
    {error && <p className="error-banner" role="alert">{error} <button className="text-link" onClick={() => void load()}>Retry</button></p>}
    {tab === "attendance" && <div className="hr-toolbar"><label>Work date<input type="date" value={date} onChange={event => changeDate(event.target.value)} /></label></div>}
    {loading ? <LoadingState label="Building report…" /> : <>
      {tab === "roster" && (employees.length ? <><p className="hr-list-heading"><strong>{employees.length} employees</strong><span> · complete roster</span></p><div className="table-scroll hr-table-scroll"><table className="hr-table"><thead><tr><th>Employee</th><th>Department</th><th>Job title</th><th>Status</th></tr></thead><tbody>{employees.map(item => <tr key={item.id}><td><strong>{item.full_name}</strong><span>{item.employee_code}{item.work_email ? ` · ${item.work_email}` : ""}</span></td><td>{item.department_name ?? "—"}</td><td>{item.job_title ?? "—"}</td><td><span className={`hr-status ${item.status}`}>{titleCase(item.status)}</span></td></tr>)}</tbody></table></div></> : <section className="panel"><EmptyState title="No employee records">The employee roster will appear once records are added.</EmptyState></section>)}
      {tab === "attendance" && (attendance ? <><div className="hr-stat-grid attendance-stats"><div className="hr-stat-card"><span>Active employees</span><strong>{attendance.active_employees}</strong></div><div className="hr-stat-card"><span>Present</span><strong>{attendance.present}</strong></div><div className="hr-stat-card"><span>Absent</span><strong>{attendance.absent}</strong></div><div className="hr-stat-card"><span>Half day</span><strong>{attendance.half_day}</strong></div><div className="hr-stat-card"><span>On leave</span><strong>{attendance.on_leave}</strong></div><div className="hr-stat-card"><span>Marked</span><strong>{attendance.marked}</strong></div></div><p className="notice-banner"><BarChart3 size={15}/> Attendance summary for {formatDate(attendance.work_date)}.</p></> : <section className="panel"><EmptyState title="No attendance summary">Choose a work date to view its attendance snapshot.</EmptyState></section>)}
      {tab === "leave" && (leave.length ? <div className="table-scroll hr-table-scroll"><table className="hr-table"><thead><tr><th>Employee</th><th>Leave type</th><th>Dates</th><th>Department</th><th>Status</th></tr></thead><tbody>{leave.map(item => <tr key={item.id}><td><strong>{item.full_name}</strong><span>{item.employee_code}</span></td><td>{titleCase(item.leave_type)}</td><td>{formatDate(item.starts_on)} – {formatDate(item.ends_on)}</td><td>{item.department_name ?? "—"}</td><td><span className={`hr-status ${item.status}`}>{titleCase(item.status)}</span></td></tr>)}</tbody></table></div> : <section className="panel"><EmptyState title="No leave requests">Leave requests will appear here when submitted.</EmptyState></section>)}
      {tab === "payroll" && (payroll.length ? <div className="table-scroll hr-table-scroll"><table className="hr-table"><thead><tr><th>Period</th><th>Employees</th><th>Status</th><th>Locked on</th></tr></thead><tbody>{payroll.map(item => <tr key={item.id}><td><strong>{formatDate(item.period_start)} – {formatDate(item.period_end)}</strong></td><td>{item.employee_count}</td><td><span className={`hr-status ${item.status}`}>{titleCase(item.status)}</span></td><td>{item.locked_at ? formatDate(item.locked_at) : "Not locked"}</td></tr>)}</tbody></table></div> : <section className="panel"><EmptyState title="No payroll runs">Payroll run status will appear once a run is created.</EmptyState></section>)}
    </>}
  </>;
}
