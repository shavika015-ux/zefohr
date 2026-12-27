import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Edit3, MoreHorizontal } from "lucide-react";
import { api } from "../../../lib/api";
import type { EmployeeProfileTab } from "./employee-profile-tab-content";
import {
  buildActivities, checkInState, initials, localDate, messageOf, RecentActivity, Reportees, useDismissibleMenu,
  type WallAttendance, type WallDocument, type WallHistory, type WallLeave,
} from "./employee-wall-parts";

type WallEmployee = {
  id: string; employee_code: string; full_name: string; work_email: string | null;
  job_title: string | null; designation_name?: string | null; manager_id: string | null;
};
type AttendanceItem = WallAttendance & { employee_id: string };

export function EmployeeWall({
  employee, history, documents, tabs, section, onSection, loadActiveEmployees,
  canViewAttendance, canViewLeave, canViewFiles,
  showEdit, editEnabled, editBusy, onEdit, onBack, children,
}: {
  employee: WallEmployee;
  history: WallHistory[];
  documents: WallDocument[];
  tabs: Array<{ id: EmployeeProfileTab; label: string }>;
  section: EmployeeProfileTab;
  onSection: (section: EmployeeProfileTab) => void;
  loadActiveEmployees: () => Promise<WallEmployee[]>;
  canViewAttendance: boolean;
  canViewLeave: boolean;
  canViewFiles: boolean;
  showEdit: boolean;
  editEnabled: boolean;
  editBusy: boolean;
  onEdit: () => void;
  onBack: () => void;
  children?: ReactNode;
}) {
  const [reportees, setReportees] = useState<WallEmployee[] | null>(null);
  const [reporteesError, setReporteesError] = useState("");
  const [today, setToday] = useState<AttendanceItem[] | null>(null);
  const [todayError, setTodayError] = useState("");
  const [recent, setRecent] = useState<AttendanceItem[]>([]);
  const [leave, setLeave] = useState<WallLeave[]>([]);
  const [activityBusy, setActivityBusy] = useState(true);
  const [activityError, setActivityError] = useState("");
  const [reload, setReload] = useState(0);
  const actionsRef = useDismissibleMenu();

  useEffect(() => {
    let active = true;
    setReportees(null); setReporteesError("");
    loadActiveEmployees()
      .then((people) => { if (active) setReportees(people.filter((person) => person.manager_id === employee.id)); })
      .catch((problem) => { if (active) setReporteesError(messageOf(problem, "Could not load reportees.")); });
    return () => { active = false; };
  }, [employee.id]);

  useEffect(() => {
    if (!canViewAttendance) return;
    let active = true;
    setTodayError("");
    // Without dates the API answers for the workspace's own current work date.
    Promise.all([
      api<{ items: AttendanceItem[] }>(`/hrms/attendance/records?employee_id=${employee.id}&limit=1`),
      api<{ items: AttendanceItem[] }>("/hrms/attendance/records?limit=1000"),
    ])
      .then(([own, everyone]) => { if (active) setToday([...own.items, ...everyone.items]); })
      .catch((problem) => { if (active) setTodayError(messageOf(problem, "Could not load check-in status.")); });
    return () => { active = false; };
  }, [employee.id, canViewAttendance, reload]);

  useEffect(() => {
    let active = true;
    setActivityBusy(true); setActivityError("");
    const to = new Date();
    const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 30);
    const range = new URLSearchParams({ employee_id: employee.id, from_date: localDate(from), to_date: localDate(to), limit: "100" });
    void Promise.allSettled([
      canViewLeave ? api<{ items: WallLeave[] }>(`/hrms/leave/requests?employee_id=${employee.id}&limit=100`) : Promise.resolve({ items: [] as WallLeave[] }),
      canViewAttendance ? api<{ items: AttendanceItem[] }>(`/hrms/attendance/records?${range}`) : Promise.resolve({ items: [] as AttendanceItem[] }),
    ]).then(([leaveResult, attendanceResult]) => {
      if (!active) return;
      setLeave(leaveResult.status === "fulfilled" ? leaveResult.value.items : []);
      setRecent(attendanceResult.status === "fulfilled" ? attendanceResult.value.items : []);
      const missing = [leaveResult.status === "rejected" && "leave", attendanceResult.status === "rejected" && "attendance"].filter(Boolean);
      if (missing.length) setActivityError(`Could not load ${missing.join(" and ")} activity.`);
      setActivityBusy(false);
    });
    return () => { active = false; };
  }, [employee.id, canViewLeave, canViewAttendance, reload]);

  const todayRecord = today?.find((record) => record.employee_id === employee.id);

  const activities = useMemo(() => buildActivities({ history, leave, attendance: recent, documents }), [history, leave, recent, documents]);
  const state = checkInState(todayRecord);

  return <section className="employee-wall" aria-label={`${employee.full_name} employee profile`}>
    <div className="employee-wall-bar">
      <button type="button" className="employee-wall-action" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />Back</button>
      <div className="employee-wall-actions">
        {showEdit && <button type="button" className="employee-wall-action" disabled={!editEnabled || editBusy}
          title={editEnabled ? undefined : "Choose Edit employee from the employee list to make changes"} onClick={onEdit}>
          <Edit3 size={15} aria-hidden="true" />Edit profile
        </button>}
        {employee.work_email && <details className="employee-wall-menu" ref={actionsRef}>
          <summary className="employee-wall-action" aria-label="More actions"><MoreHorizontal size={17} /></summary>
          <div><a href={`mailto:${employee.work_email}`}>Send email</a></div>
        </details>}
      </div>
    </div>

    <div className="employee-wall-grid">
      <aside className="employee-wall-side">
        <div className="employee-wall-card employee-wall-identity">
          <span className="employee-wall-avatar" aria-hidden="true">{initials(employee.full_name)}</span>
          <h1><span>{employee.employee_code} · </span>{employee.full_name}</h1>
          <p>{employee.job_title || employee.designation_name || "Role not set"}</p>
          {canViewAttendance && (todayError ? <p className="employee-wall-error" role="alert">{todayError}</p>
            : <p className={`employee-wall-state is-${state.tone}`}>{today ? state.text : "Loading status…"}</p>)}
        </div>

        <Reportees key={employee.id} people={reportees} error={reporteesError} emptyText="No one reports to this employee."
          stateOf={canViewAttendance && today ? (person) => checkInState(today.find((record) => record.employee_id === person.id)) : undefined} />
      </aside>

      <div className="employee-wall-main">
        <div className="employee-wall-card employee-wall-tabs">
          <div role="tablist" aria-label="Employee profile sections">
            {tabs.map((tab) => <button type="button" role="tab" key={tab.id} aria-selected={section === tab.id} onClick={() => onSection(tab.id)}>{tab.label}</button>)}
          </div>
        </div>

        <div className="employee-wall-card employee-wall-content">
          {section === "activities" && <RecentActivity key={employee.id} activities={activities}
            showLeave={canViewLeave} showAttendance={canViewAttendance} showFiles={canViewFiles}
            busy={activityBusy} error={activityError} onRetry={() => setReload((value) => value + 1)}
            emptyText="Leave, attendance, file and record changes for this employee will appear here." />}
          {children}
        </div>
      </div>
    </div>
  </section>;
}
