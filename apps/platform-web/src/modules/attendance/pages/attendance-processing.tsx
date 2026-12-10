import { useEffect, useState } from "react";
import { CalendarCheck2, LockKeyhole, Play, RefreshCw } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type DayResult = {
  employee_id?: string;
  employee_code?: string;
  full_name?: string;
  employee?: { id?: string; employee_id?: string; employee_code?: string; full_name?: string };
  status?: string;
  day_status?: string;
  work_date: string;
  payable_days: string | number;
  lop_days: string | number;
  overtime_hours: string | number;
  shift_name: string | null;
};
type AttendanceSummary = {
  processed: number; unconfigured: number; absent: number; half_day: number;
  late: number; weekly_off: number; holidays: number;
};
type RangeData = {
  work_date?: string;
  from_date: string;
  to_date: string;
  summary: AttendanceSummary;
  items: DayResult[];
  has_more?: boolean;
};
type ProcessRangeResult = {
  from_date: string;
  to_date: string;
  summary: AttendanceSummary;
  days: Array<{ work_date: string; processed: number; unconfigured: number; absent: number; half_day: number; late: number; weekly_off: number; holidays: number }>;
};
type EmployeeTotal = {
  employee_id: string; employee_code: string; full_name: string;
  payable_days: string | number; lop_days: string | number; overtime_hours: string | number;
};
type CloseData = {
  period: string;
  locked: boolean;
  closure?: {
    id: string; employee_count: number; payable_days: string | number;
    lop_days: string | number; overtime_hours: string | number; locked_at: string;
  };
  employees?: EmployeeTotal[];
  preview?: {
    processed: number; unconfigured: number; payable_days: string | number;
    lop_days: string | number; overtime_hours: string | number;
    pending: { corrections: number; leaves: number; requests: number };
  };
};
const localDate = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const priorMonth = () => {
  const [year, month] = localDate().slice(0, 7).split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 2, 1));
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
  }).format(date);
};
const number = (value: string | number | null | undefined) => Number(value ?? 0);
const dateLabel = (value: string) => new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeZone: "UTC",
}).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
const inclusiveDays = (from: string, to: string) => {
  if (!from || !to) return 0;
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.floor((end - start) / 86_400_000) + 1;
};

export function AttendanceProcessingPage() {
  const [fromDate, setFromDate] = useState(localDate());
  const [toDate, setToDate] = useState(localDate());
  const [period, setPeriod] = useState(priorMonth());
  const [range, setRange] = useState<RangeData | null>(null);
  const [close, setClose] = useState<CloseData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const rangeDays = inclusiveDays(fromDate, toDate);
  const rangeError = !fromDate || !toDate
    ? "Choose both a From date and a To date."
    : rangeDays < 1
      ? "To date must be the same as or later than From date."
      : rangeDays > 31
        ? "Choose a range of 31 calendar days or fewer, inclusive."
        : "";
  const rangeMatches = range?.from_date === fromDate && range?.to_date === toDate;

  const loadRange = async (from = fromDate, to = toDate) => {
    const result = await api<RangeData>(
      `/hrms/attendance/processed-day?from_date=${encodeURIComponent(from)}&to_date=${encodeURIComponent(to)}&limit=5000`,
    );
    setRange(result);
  };
  const loadClose = async (month = period) => {
    const result = await api<CloseData>(`/hrms/attendance/month-close?period=${encodeURIComponent(month)}`);
    setClose(result);
  };
  const load = async () => {
    setLoading(true); setError("");
    try { await Promise.all([loadRange(), loadClose()]); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load attendance processing."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const processRange = async () => {
    if (rangeError) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<ProcessRangeResult>(
        "/hrms/attendance/process-range",
        { method: "POST", body: JSON.stringify({ from_date: fromDate, to_date: toDate }) },
      );
      const processed = result.summary?.processed ?? 0;
      const unconfigured = result.summary?.unconfigured ?? 0;
      setNotice(`Processed ${processed} employee-day records from ${dateLabel(fromDate)} to ${dateLabel(toDate)}. ${unconfigured} need setup review. Results recalculated; this does not lock attendance.`);
      await Promise.all([loadRange(fromDate, toDate), loadClose()]);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not process this date range."); }
    finally { setBusy(false); }
  };

  const refreshRange = async () => {
    if (rangeError) return;
    setRefreshing(true); setError(""); setNotice("");
    try {
      await loadRange();
      setNotice(`Results refreshed for ${dateLabel(fromDate)} to ${dateLabel(toDate)}.`);
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not refresh attendance results."); }
    finally { setRefreshing(false); }
  };

  const lockMonth = async () => {
    if (!window.confirm(
      `Lock attendance for ${period}? This saves the payable-day, LOP, and overtime totals for payroll and prevents changes to attendance, leave, and requests for this month.`,
    )) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ already_locked: boolean }>("/hrms/attendance/month-close", {
        method: "POST", body: JSON.stringify({ period }),
      });
      setNotice(result.already_locked ? `${period} was already locked.` : `${period} attendance is locked for payroll.`);
      await loadClose();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not lock this month."); }
    finally { setBusy(false); }
  };

  return <div className="hrms-page">
    <PageHeading title="Attendance processing" description="Calculate attendance outcomes across a date range before payroll. Monthly close remains a separate, explicit lock." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}

    <section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>Process attendance range</h2><p>Uses shift rosters, weekly offs, holidays, approved leave, requests, and recorded attendance. Processing recalculates results; it never locks the month.</p></div><CalendarCheck2 size={19} /></div>
      <div className="hr-toolbar attendance-range-toolbar">
        <label htmlFor="attendance-from-date">From date<input id="attendance-from-date" type="date" value={fromDate} aria-invalid={Boolean(rangeError)} aria-describedby="attendance-range-help attendance-range-error" onChange={(event) => setFromDate(event.target.value)} /></label>
        <label htmlFor="attendance-to-date">To date<input id="attendance-to-date" type="date" value={toDate} aria-invalid={Boolean(rangeError)} aria-describedby="attendance-range-help attendance-range-error" onChange={(event) => setToDate(event.target.value)} /></label>
        <div className="attendance-range-actions">
          <button className="primary-button" disabled={busy || refreshing || Boolean(rangeError)} onClick={() => void processRange()}><Play size={14} />{busy ? "Processing range…" : "Process range"}</button>
          <button className="secondary-button" disabled={busy || refreshing || Boolean(rangeError)} onClick={() => void refreshRange()}><RefreshCw size={14} className={refreshing ? "spin" : undefined} />{refreshing ? "Refreshing…" : "Refresh results"}</button>
        </div>
      </div>
      <p id="attendance-range-help" className="attendance-range-help">Inclusive date range · maximum 31 calendar days.</p>
      <p id="attendance-range-error" className="attendance-range-error" role="alert" aria-live="polite">{rangeError}</p>
      {loading ? <LoadingState label="Loading processed attendance…" /> : !rangeMatches
        ? <EmptyState title="Results not loaded for this range">Refresh results or process this date range to view attendance outcomes.</EmptyState>
        : !range?.items?.length
          ? <EmptyState title="No processed results in this range">Process the range to calculate attendance outcomes for these dates.</EmptyState>
        : <>
          <div className="hr-stat-grid attendance-stats">
            <div className="hr-stat-card"><span>Processed employee-days</span><strong>{range.summary.processed}</strong></div>
            <div className="hr-stat-card"><span>Late</span><strong>{range.summary.late}</strong></div>
            <div className="hr-stat-card"><span>Half-day</span><strong>{range.summary.half_day}</strong></div>
            <div className="hr-stat-card"><span>Absent</span><strong>{range.summary.absent}</strong></div>
            <div className="hr-stat-card"><span>Unconfigured</span><strong>{range.summary.unconfigured}</strong></div>
            <div className="hr-stat-card"><span>Weekly off</span><strong>{range.summary.weekly_off}</strong></div>
            <div className="hr-stat-card"><span>Holidays</span><strong>{range.summary.holidays}</strong></div>
          </div>
          <div className="payroll-entry-table-wrap"><table className="hr-table">
            <thead><tr><th>Work date</th><th>Employee</th><th>Shift</th><th>Result</th><th>Payable</th><th>LOP</th><th>OT hours</th></tr></thead>
            <tbody>{range.items.map((item, index) => {
              const employeeId = item.employee_id ?? item.employee?.id ?? item.employee?.employee_id ?? `${item.work_date}-${item.employee_code ?? item.employee?.employee_code ?? index}`;
              const fullName = item.full_name ?? item.employee?.full_name ?? "Employee";
              const employeeCode = item.employee_code ?? item.employee?.employee_code ?? "—";
              const status = item.day_status ?? item.status ?? "unknown";
              return <tr key={`${item.work_date}-${employeeId}`}>
              <td>{dateLabel(item.work_date)}</td>
              <td><strong>{fullName}</strong><span>{employeeCode}</span></td>
              <td>{item.shift_name ?? "—"}</td>
              <td><span className={`hr-status ${status}`}>{status.replaceAll("_", " ")}</span></td>
              <td>{number(item.payable_days).toFixed(2)}</td>
              <td>{number(item.lop_days).toFixed(2)}</td>
              <td>{number(item.overtime_hours).toFixed(2)}</td>
            </tr>;
            })}</tbody>
          </table></div>
          {range.has_more && <p className="policy-help">Some results are not shown because the response reached the 5,000-row limit. Narrow the date range to review all rows.</p>}
        </>}
    </section>

    <section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>Monthly attendance close</h2><p>Lock a completed month to save the final payroll figures.</p></div><LockKeyhole size={19} /></div>
      <div className="hr-toolbar">
        <label>Payroll month<input type="month" value={period} onChange={(event) => {
          setPeriod(event.target.value);
          void loadClose(event.target.value);
        }} /></label>
        <button className="secondary-button" disabled={busy || loading} onClick={() => void loadClose()}><RefreshCw size={14} />Refresh month</button>
        {!close?.locked && <button className="primary-button" disabled={busy || loading || !period}
          onClick={() => void lockMonth()}><LockKeyhole size={14} />Lock for payroll</button>}
      </div>
      {loading ? <LoadingState label="Loading monthly totals…" /> : close?.locked && close.closure
        ? <>
          <p className="success-banner">Locked on {new Date(close.closure.locked_at).toLocaleString()} · payroll values are read-only.</p>
          <div className="hr-stat-grid attendance-stats">
            <div className="hr-stat-card"><span>Employees</span><strong>{close.closure.employee_count}</strong></div>
            <div className="hr-stat-card"><span>Payable days</span><strong>{number(close.closure.payable_days).toFixed(2)}</strong></div>
            <div className="hr-stat-card"><span>LOP days</span><strong>{number(close.closure.lop_days).toFixed(2)}</strong></div>
            <div className="hr-stat-card"><span>OT hours</span><strong>{number(close.closure.overtime_hours).toFixed(2)}</strong></div>
          </div>
          <div className="payroll-entry-table-wrap"><table className="hr-table">
            <thead><tr><th>Employee</th><th>Payable days</th><th>LOP days</th><th>OT hours</th></tr></thead>
            <tbody>{close.employees?.map((item) => <tr key={item.employee_id}>
              <td><strong>{item.full_name}</strong><span>{item.employee_code}</span></td>
              <td>{number(item.payable_days).toFixed(2)}</td>
              <td>{number(item.lop_days).toFixed(2)}</td>
              <td>{number(item.overtime_hours).toFixed(2)}</td>
            </tr>)}</tbody>
          </table></div>
        </>
        : close?.preview ? <>
          <p className="schedule-note">Locking recalculates every calendar day in the month and freezes the resulting totals. Resolve pending requests and unconfigured attendance days first.</p>
          <div className="hr-stat-grid attendance-stats">
            <div className="hr-stat-card"><span>Previously processed</span><strong>{close.preview.processed}</strong></div>
            <div className="hr-stat-card"><span>Unconfigured days</span><strong>{close.preview.unconfigured}</strong></div>
            <div className="hr-stat-card"><span>Payable days</span><strong>{number(close.preview.payable_days).toFixed(2)}</strong></div>
            <div className="hr-stat-card"><span>LOP days</span><strong>{number(close.preview.lop_days).toFixed(2)}</strong></div>
            <div className="hr-stat-card"><span>OT hours</span><strong>{number(close.preview.overtime_hours).toFixed(2)}</strong></div>
          </div>
          <p className="policy-help">Pending: {close.preview.pending.corrections} corrections · {close.preview.pending.leaves} leave applications · {close.preview.pending.requests} attendance requests</p>
        </> : <EmptyState title="Choose a payroll month">Monthly totals appear here after processing or locking.</EmptyState>}
    </section>
  </div>;
}
