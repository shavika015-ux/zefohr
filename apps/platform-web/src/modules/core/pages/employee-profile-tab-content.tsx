import { dayOf } from "../../../lib/dates";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import type { EmployeeDetailSectionKey } from "./employee-detail-section-editor";

export type EmployeeProfileTab =
  | "activities"
  | "profile"
  | "career_history"
  | "department"
  | "peers"
  | "leave"
  | "attendance"
  | "time_logs"
  | "timesheets"
  | "jobs"
  | "files"
  | "related_data";

type EmployeeForTab = {
  id: string;
  company_id: string | null;
  employee_code: string;
  full_name: string;
  work_email: string | null;
  employment_type: string;
  status: string;
  hire_date: string | null;
  confirmation_date?: string;
  job_title: string | null;
  department_id: string | null;
  department_name: string | null;
  designation_name?: string | null;
  skill_name?: string | null;
  location_name?: string | null;
  manager_name: string | null;
};

type Peer = {
  id: string;
  employee_code: string;
  full_name: string;
  work_email: string | null;
  job_title: string | null;
  designation_name: string | null;
  department_name: string | null;
  location_name: string | null;
};

type LeaveRecord = {
  id: string;
  leave_type: string;
  starts_on: string;
  ends_on: string;
  status: string;
  decision_note: string | null;
};

type AttendanceRecord = {
  id: string;
  work_date: string;
  status: string;
  check_in_at: string | null;
  check_out_at: string | null;
  note: string | null;
};
type RelatedSection = { key: EmployeeDetailSectionKey; label: string };
type RelatedSectionData = { data?: Record<string, unknown>; saved?: boolean; error?: string };

const dateLabel = (value: string | null | undefined) => {
  if (!value) return "Not recorded";
  const date = new Date(`${dayOf(value)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const localDate = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
const display = (value: string | null | undefined) => value?.trim() || "Not recorded";
const titleCase = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const timeLabel = (value: string | null) => value ? new Date(value).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "Not recorded";
const privateKey = (key: string) => /(pan|aadhaar|aadhar|uan|pf.?number|esi.?number|account.?number|government.?id)/i.test(key);
const humanizeKey = (key: string) => key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const relatedValue = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    return value.map((entry) => {
      if (entry && typeof entry === "object") return Object.entries(entry as Record<string, unknown>)
        .filter(([key, item]) => !privateKey(key) && item !== null && item !== undefined && item !== "")
        .map(([key, item]) => `${humanizeKey(key)}: ${relatedValue(item)}`).join(" · ");
      return relatedValue(entry);
    }).filter(Boolean).join(" | ");
  }
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>)
    .filter(([key, item]) => !privateKey(key) && item !== null && item !== undefined && item !== "")
    .map(([key, item]) => `${humanizeKey(key)}: ${relatedValue(item)}`).join(" · ");
  return String(value);
};

/** Compact label and value pairs. Missing values show as a muted dash. */
export function EmployeeFields({ fields }: { fields: Array<{ label: string; value: ReactNode }> }) {
  return <dl className="employee-fields">
    {fields.map(({ label, value }) => <div key={label}><dt>{label}</dt>
      {value === "Not recorded" ? <dd className="is-empty" aria-label="Not recorded">—</dd> : <dd>{value}</dd>}</div>)}
  </dl>;
}

function FieldGrid({ fields }: { fields: Array<[string, string]> }) {
  return <EmployeeFields fields={fields.map(([label, value]) => ({ label, value }))} />;
}

function ContentError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="employee-tab-error" role="alert"><span>{message}</span><button type="button" className="secondary-button compact-button" onClick={onRetry}>Retry</button></div>;
}

export function EmployeeProfileTabContent({
  tab,
  employee,
  companyName,
  employeeCategoryName,
  relatedSections,
  canEditRelatedData,
  editDisabled = false,
  onEditSection,
  editingSection = null,
  editor,
  refreshKey = 0,
}: {
  tab: EmployeeProfileTab;
  employee: EmployeeForTab;
  companyName: string;
  employeeCategoryName: string;
  relatedSections: RelatedSection[];
  canEditRelatedData: boolean;
  editDisabled?: boolean;
  onEditSection: (section: EmployeeDetailSectionKey) => void;
  /** The related section being edited, and its form. */
  editingSection?: EmployeeDetailSectionKey | null;
  editor?: ReactNode;
  /** Change this to reload saved data. */
  refreshKey?: number;
}) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [leave, setLeave] = useState<LeaveRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [relatedData, setRelatedData] = useState<Record<string, RelatedSectionData>>({});
  const [hasMoreAttendance, setHasMoreAttendance] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!["peers", "leave", "attendance", "time_logs", "related_data"].includes(tab)) return;
    let active = true;
    setLoading(true);
    setError("");
    const request = async () => {
      if (tab === "peers") {
        if (!employee.department_id) {
          setPeers([]);
          return;
        }
        const params = new URLSearchParams({ department_id: employee.department_id, status: "active", page: "1", limit: "100", sort: "name", direction: "asc" });
        const result = await api<{ items: Peer[] }>(`/hrms/core/employees?${params}`);
        if (active) setPeers(result.items.filter((person) => person.id !== employee.id));
        return;
      }
      if (tab === "leave") {
        const params = new URLSearchParams({ employee_id: employee.id, limit: "100" });
        const result = await api<{ items: LeaveRecord[] }>(`/hrms/leave/requests?${params}`);
        if (active) setLeave(result.items);
        return;
      }
      if (tab === "related_data") {
        const safeSections = relatedSections.filter(({ key }) => ["bank_details", "family_details", "nominee_details", "pf_tax_location", "previous_details", "qualification_details"].includes(key));
        const results = await Promise.all(safeSections.map(async ({ key }) => {
          try {
            return [key, await api<RelatedSectionData>(`/hrms/core/employees/${employee.id}/details/${key}`)] as const;
          } catch (problem) {
            return [key, { error: problem instanceof Error ? problem.message : "Could not load this section." }] as const;
          }
        }));
        if (active) setRelatedData(Object.fromEntries(results));
        return;
      }
      const now = new Date();
      const from = new Date(now);
      from.setDate(from.getDate() - 180);
      const params = new URLSearchParams({
        employee_id: employee.id,
        from_date: localDate(from),
        to_date: localDate(now),
        limit: "1000",
      });
      const result = await api<{ items: AttendanceRecord[]; has_more: boolean }>(`/hrms/attendance/records?${params}`);
      if (active) {
        setAttendance(result.items);
        setHasMoreAttendance(result.has_more);
      }
    };
    void request()
      .catch((problem) => {
        if (active) setError(problem instanceof Error ? problem.message : "Could not load this employee section.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [tab, employee.id, employee.department_id, reload, refreshKey, relatedSections]);

  if (tab === "department") {
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>Department</h2></div>
      <FieldGrid fields={[
        ["Department", display(employee.department_name)],
        ["Designation", display(employee.designation_name)],
        ["Company", companyName],
        ["Location", display(employee.location_name)],
        ["Reporting manager", display(employee.manager_name)],
        ["Employee category", employeeCategoryName],
        ["Skill category", display(employee.skill_name)],
      ]} />
    </section>;
  }

  if (tab === "jobs") {
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>Jobs</h2></div>
      <FieldGrid fields={[
        ["Job title", display(employee.job_title)],
        ["Designation", display(employee.designation_name)],
        ["Department", display(employee.department_name)],
        ["Employment type", titleCase(employee.employment_type)],
        ["Employment status", titleCase(employee.status)],
        ["Joined", dateLabel(employee.hire_date)],
        ["Confirmation date", dateLabel(employee.confirmation_date)],
      ]} />
      <p className="employee-tab-note">This workspace stores the employee’s current job assignment; it does not have a separate job-posting record for this profile.</p>
    </section>;
  }

  if (tab === "timesheets") {
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>Timesheets</h2></div>
      <EmptyState title="No timesheets are available">Recorded check-in and check-out times are available in the Time Logs tab.</EmptyState>
    </section>;
  }

  if (loading) return <LoadingState label={`Loading ${titleCase(tab)}…`} />;
  if (error) return <ContentError message={error} onRetry={() => setReload((current) => current + 1)} />;

  if (tab === "peers") {
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>Peers</h2><strong>{peers.length} peers</strong></div>
      {!employee.department_id ? <EmptyState title="No department assigned">Peers are grouped by the employee’s current department.</EmptyState> :
        peers.length ? <div className="employee-peer-list">{peers.map((peer) => <Link key={peer.id} href={`/employees/${encodeURIComponent(peer.id)}`} className="employee-peer">
          <span className="employee-peer-avatar" aria-hidden="true">{peer.full_name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
          <span className="employee-peer-copy"><strong>{peer.full_name}</strong><small>{peer.employee_code} · {display(peer.designation_name ?? peer.job_title)}</small></span>
          {peer.location_name && <span className="employee-peer-location">{peer.location_name}</span>}
        </Link>)}</div> : <EmptyState title="No peers found">No other active employees are assigned to this department.</EmptyState>}
    </section>;
  }

  if (tab === "leave") {
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>Leave</h2><strong>{leave.length} requests</strong></div>
      {leave.length ? <div className="employee-record-list">{leave.map((item) => <article key={item.id}>
        <span className={`employee-record-status ${item.status}`}>{titleCase(item.status)}</span>
        <strong>{titleCase(item.leave_type)}</strong>
        <span>{dateLabel(item.starts_on)} – {dateLabel(item.ends_on)}</span>
        {item.decision_note && <small>Decision note: {item.decision_note}</small>}
      </article>)}</div> : <EmptyState title="No leave requests recorded">Leave requests for this employee will appear here.</EmptyState>}
    </section>;
  }

  if (tab === "related_data") {
    const sections = relatedSections.filter(({ key }) => ["bank_details", "family_details", "nominee_details", "pf_tax_location", "previous_details", "qualification_details"].includes(key));
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>Related Data</h2></div>
      <div className="employee-related-data-grid">{sections.map(({ key, label }) => {
        const section = relatedData[key];
        const values = Object.entries(section?.data ?? {}).filter(([field, value]) => !privateKey(field) && value !== null && value !== undefined && value !== "" && (!Array.isArray(value) || value.length > 0));
        const message = typeof section?.error === "string" ? section.error : section?.saved === false || !values.length ? "No saved details." : "";
        return <article className="employee-related-data-card" key={key}>
          <header><h3>{label}</h3>{canEditRelatedData&&editingSection!==key&&<button type="button" className="secondary-button compact-button" disabled={editDisabled} onClick={() => onEditSection(key)}>Edit</button>}</header>
          {editingSection === key ? editor : message ? <p className={section?.error ? "employee-tab-inline-error" : "muted-copy"}>{message}</p> : <EmployeeFields fields={values.map(([field, value]) => ({ label: humanizeKey(field), value: relatedValue(value) }))} />}
        </article>;
      })}</div>
    </section>;
  }

  if (tab === "attendance" || tab === "time_logs") {
    const isTimeLog = tab === "time_logs";
    const visibleRecords = isTimeLog ? attendance.filter((item) => item.check_in_at || item.check_out_at) : attendance;
    return <section className="employee-tab-content">
      <div className="employee-tab-heading"><h2>{isTimeLog ? "Time Logs" : "Attendance"}</h2><strong>{visibleRecords.length} records in the last 180 days</strong></div>
      {hasMoreAttendance && <p className="employee-tab-note">Showing the latest 1,000 records in the selected date range.</p>}
      {visibleRecords.length ? <div className="employee-record-list">{visibleRecords.map((item) => <article key={item.id}>
        <strong>{dateLabel(item.work_date)}</strong>
        <span className={`employee-record-status ${item.status}`}>{titleCase(item.status)}</span>
        {isTimeLog ? <>
          <span>In {timeLabel(item.check_in_at)} · Out {timeLabel(item.check_out_at)}</span>
          {item.note && <small>{item.note}</small>}
        </> : <span>{item.check_in_at ? `In ${timeLabel(item.check_in_at)}` : "No check-in"}{item.check_out_at ? ` · Out ${timeLabel(item.check_out_at)}` : ""}</span>}
      </article>)}</div> : <EmptyState title={isTimeLog ? "No time logs recorded" : "No attendance records found"}>{isTimeLog ? "Saved check-in and check-out times will appear here." : "Attendance records for this employee will appear here."}</EmptyState>}
    </section>;
  }

  return null;
}
