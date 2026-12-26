import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, ClipboardCheck, Plus, UserRoundX } from "lucide-react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { useSession } from "../../../lib/session";

type Employee = {
  id: string;
  employee_code: string;
  full_name: string;
  work_email: string | null;
  status: "active" | "on_leave" | "terminated";
  hire_date: string | null;
};
type Task = {
  id: string;
  title: string;
  due_date: string | null;
  status: "not_started" | "in_progress" | "completed";
  completed_at: string | null;
};
type OffboardingCase = {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  work_email: string | null;
  employee_status: Employee["status"];
  separation_reason_name?:string|null;
  last_working_day: string;
  status: "in_progress" | "completed" | "cancelled";
  completed_at: string | null;
  tasks: Task[];
};
type CasePage = { items: OffboardingCase[] };
type EmployeePage = { items: Employee[]; next_cursor: string | null };
type SeparationReason={id:string;name:string};
type ChecklistDraft = { title: string; due_date: string };
const initialTasks: ChecklistDraft[] = [
  { title: "Transfer work and document current responsibilities", due_date: "" },
  { title: "Return company-issued equipment", due_date: "" },
  { title: "Complete HR handover", due_date: "" },
];
const taskStatuses: Record<Task["status"], string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};
const caseStatuses: Record<OffboardingCase["status"], string> = {
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};
const dateLabel = (value: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN") : "No due date";

async function fetchEmployees(status: "active" | "on_leave") {
  const items: Employee[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 200; page++) {
    const params = new URLSearchParams({ limit: "100", status });
    if (cursor) params.set("cursor", cursor);
    const result = await api<EmployeePage>(`/hrms/core/employees?${params}`);
    items.push(...result.items);
    if (!result.next_cursor) return items;
    cursor = result.next_cursor;
  }
  throw new Error("The employee list exceeds 20,000 records and could not be loaded.");
}

export function OffboardingPage() {
  const session = useSession();
  const [cases, setCases] = useState<OffboardingCase[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [separationReasonId,setSeparationReasonId]=useState("");
  const [separationReasons,setSeparationReasons]=useState<SeparationReason[]>([]);
  const [tasks, setTasks] = useState<ChecklistDraft[]>(initialTasks);
  const [taskDrafts, setTaskDrafts] = useState<Record<string, ChecklistDraft>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const reasonQuery=new URLSearchParams({page:"1",page_size:"100",status:"active",sort:"name",direction:"asc"});
      const [caseResult, active, onLeave,reasonResult] = await Promise.all([
        api<CasePage>("/hrms/core/offboarding/cases"),
        fetchEmployees("active"),
        fetchEmployees("on_leave"),
        api<{items:SeparationReason[]}>(`/hrms/masters/separation-reasons?${reasonQuery}`).catch(()=>({items:[]})),
      ]);
      setCases(caseResult.items);
      setEmployees([...active, ...onLeave].sort((a, b) => a.full_name.localeCompare(b.full_name)));
      setSeparationReasons(reasonResult.items);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load offboarding.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const createCase = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/hrms/core/offboarding/cases", {
        method: "POST",
        body: JSON.stringify({
          employee_id: employeeId,
          separation_reason_id:separationReasonId||null,
          last_working_day: lastWorkingDay,
          tasks: tasks.map(task => ({ title: task.title.trim(), due_date: task.due_date || null })),
        }),
      });
      setEmployeeId("");
      setLastWorkingDay("");
      setSeparationReasonId("");
      setTasks(initialTasks);
      setNotice("Offboarding case created. The employee remains active until the checklist is complete and the case is closed.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not create the offboarding case.");
    } finally {
      setBusy(false);
    }
  };

  const updateTask = async (offboardingCase: OffboardingCase, task: Task, status: Task["status"]) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/core/offboarding/cases/${offboardingCase.id}/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update the checklist item.");
    } finally {
      setBusy(false);
    }
  };

  const addTask = async (offboardingCase: OffboardingCase) => {
    const draft = taskDrafts[offboardingCase.id] ?? { title: "", due_date: "" };
    if (!draft.title.trim()) {
      setError("Enter a checklist item before adding it.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/core/offboarding/cases/${offboardingCase.id}/tasks`, {
        method: "POST",
        body: JSON.stringify({ title: draft.title.trim(), due_date: draft.due_date || null }),
      });
      setTaskDrafts(current => ({ ...current, [offboardingCase.id]: { title: "", due_date: "" } }));
      setNotice("Checklist item added.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not add the checklist item.");
    } finally {
      setBusy(false);
    }
  };

  const completeCase = async (offboardingCase: OffboardingCase) => {
    const confirmed = window.confirm(
      `Complete offboarding for ${offboardingCase.full_name}? This marks the employee as terminated and blocks HRMS self-service access. The employee record and history are retained.`,
    );
    if (!confirmed) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/core/offboarding/cases/${offboardingCase.id}/complete`, { method: "POST" });
      setNotice(`${offboardingCase.full_name} is now marked terminated. Their employee record and history remain available to HR.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not complete offboarding.");
    } finally {
      setBusy(false);
    }
  };

  const cancelCase = async (offboardingCase: OffboardingCase) => {
    if (!window.confirm(`Cancel the open offboarding case for ${offboardingCase.full_name}? Its checklist history will be retained.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/core/offboarding/cases/${offboardingCase.id}/cancel`, { method: "POST" });
      setNotice("Offboarding case cancelled. Employee records were not changed.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not cancel the offboarding case.");
    } finally {
      setBusy(false);
    }
  };

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return <>
    <PageHeading title="Offboarding" description="Plan the last working day, track handover tasks, and close access without deleting employment history." />
    <div className="offboarding-access-note">
      <UserRoundX size={17} />
      <p>Closing a case marks the employee as terminated and blocks HRMS self-service. The workspace owner controls full sign-in deactivation{session.user?.role === "owner" ? <> in <Link href="/team">Users and roles</Link></> : " in Users and roles"}.</p>
    </div>
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <section className="panel offboarding-create-panel">
      <div className="section-heading">
        <div><h2>Start an offboarding case</h2><p>Set a last working day and create a checklist for HR to track.</p></div>
        <span className="offboarding-icon"><ClipboardCheck size={18} /></span>
      </div>
      <form className="hr-form-grid offboarding-form" onSubmit={event => void createCase(event)}>
        <label>Employee
          <select required value={employeeId} onChange={event => setEmployeeId(event.target.value)}>
            <option value="">Choose an active employee</option>
            {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.full_name} · {employee.employee_code}{employee.status === "on_leave" ? " · On leave" : ""}</option>)}
          </select>
        </label>
        <label>Last working day<input required type="date" min={employees.find(employee => employee.id === employeeId)?.hire_date ?? undefined} value={lastWorkingDay} onChange={event => setLastWorkingDay(event.target.value)} /></label>
        <label>Separation reason <span className="muted-copy">Optional</span>
          <select value={separationReasonId} onChange={event=>setSeparationReasonId(event.target.value)}>
            <option value="">Not provided</option>{separationReasons.map(reason=><option key={reason.id} value={reason.id}>{reason.name}</option>)}
          </select>
        </label>
        <fieldset className="offboarding-checklist-draft hr-full-field">
          <legend>Checklist</legend>
          <p>Add at least one item. You can update each item as work progresses.</p>
          {tasks.map((task, index) => <div className="offboarding-draft-row" key={index}>
            <label className="sr-only" htmlFor={`offboarding-draft-title-${index}`}>Checklist item {index + 1}</label>
            <input id={`offboarding-draft-title-${index}`} required maxLength={160} value={task.title} placeholder="Checklist item" onChange={event => setTasks(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, title: event.target.value } : item))} />
            <label className="sr-only" htmlFor={`offboarding-draft-date-${index}`}>Due date for item {index + 1}</label>
            <input id={`offboarding-draft-date-${index}`} type="date" value={task.due_date} onChange={event => setTasks(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, due_date: event.target.value } : item))} />
            <button className="icon-button" type="button" aria-label={`Remove checklist item ${index + 1}`} disabled={tasks.length <= 1} onClick={() => setTasks(current => current.filter((_, itemIndex) => itemIndex !== index))}>×</button>
          </div>)}
          <button className="secondary-button compact-button" type="button" disabled={tasks.length >= 30} onClick={() => setTasks(current => [...current, { title: "", due_date: "" }])}><Plus size={14} />Add checklist item</button>
        </fieldset>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy || !employees.length}><Plus size={15} />Start case</button>{!employees.length && <span className="hr-form-hint">There are no active or on-leave employees to offboard.</span>}</div>
      </form>
    </section>
    <section className="panel offboarding-list-panel">
      <div className="section-heading"><div><h2>Offboarding cases</h2><p>Open cases keep employee status unchanged until the checklist is complete and the last day has arrived.</p></div><span className="offboarding-count">{cases.length} shown</span></div>
      {loading ? <LoadingState label="Loading offboarding cases…" /> : cases.length === 0 ? <EmptyState title="No offboarding cases yet">Start a case above when an employee is preparing to leave.</EmptyState> :
        <div className="offboarding-case-list">{cases.map(offboardingCase => {
          const completedCount = offboardingCase.tasks.filter(task => task.status === "completed").length;
          const canComplete = offboardingCase.status === "in_progress" &&
            offboardingCase.tasks.length > 0 &&
            completedCount === offboardingCase.tasks.length &&
            offboardingCase.last_working_day.slice(0, 10) <= today;
          const draft = taskDrafts[offboardingCase.id] ?? { title: "", due_date: "" };
          return <article className="offboarding-case-card" key={offboardingCase.id}>
            <div className="offboarding-case-heading">
              <div><h3>{offboardingCase.full_name}</h3><p>{offboardingCase.employee_code}{offboardingCase.work_email ? ` · ${offboardingCase.work_email}` : ""}</p></div>
              <span className={`hr-status offboarding-${offboardingCase.status}`}>{caseStatuses[offboardingCase.status]}</span>
            </div>
            <div className="offboarding-case-meta"><span>Last working day</span><strong>{dateLabel(offboardingCase.last_working_day)}</strong>{offboardingCase.separation_reason_name&&<><span>Reason</span><strong>{offboardingCase.separation_reason_name}</strong></>}<span>Checklist</span><strong>{completedCount} of {offboardingCase.tasks.length} completed</strong></div>
            {offboardingCase.status === "in_progress" ? <>
              <ul className="offboarding-task-list">{offboardingCase.tasks.map(task => <li key={task.id}>
                <div className="offboarding-task-copy"><strong>{task.title}</strong><small>{dateLabel(task.due_date)}{task.completed_at ? ` · Completed ${dateLabel(task.completed_at)}` : ""}</small></div>
                <label className="onboarding-status-control">Progress
                  <select aria-label={`Progress for ${task.title}`} disabled={busy} value={task.status} onChange={event => void updateTask(offboardingCase, task, event.target.value as Task["status"])}>
                    {Object.entries(taskStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </li>)}</ul>
              <div className="offboarding-add-task">
                <input aria-label={`New checklist item for ${offboardingCase.full_name}`} maxLength={160} placeholder="Add another checklist item" value={draft.title} onChange={event => setTaskDrafts(current => ({ ...current, [offboardingCase.id]: { ...draft, title: event.target.value } }))} />
                <input aria-label={`Due date for new checklist item for ${offboardingCase.full_name}`} type="date" value={draft.due_date} onChange={event => setTaskDrafts(current => ({ ...current, [offboardingCase.id]: { ...draft, due_date: event.target.value } }))} />
                <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => void addTask(offboardingCase)}><Plus size={14} />Add</button>
              </div>
              <div className="offboarding-case-actions">
                <span>{canComplete ? "Ready to close" : offboardingCase.last_working_day.slice(0, 10) > today ? "Complete on or after the last working day." : "Complete every checklist item to close."}</span>
                <div>
                  <button className="secondary-button compact-button" type="button" disabled={busy} onClick={() => void cancelCase(offboardingCase)}>Cancel case</button>
                  <button className="primary-button compact-button" type="button" disabled={busy || !canComplete} onClick={() => void completeCase(offboardingCase)}><CheckCircle2 size={14} />Complete offboarding</button>
                </div>
              </div>
            </> : <p className="offboarding-retained-note">{offboardingCase.status === "completed" ? "Employee status is terminated. The employee record and employment history are retained." : "This case was cancelled. Employee status and history were not changed."}</p>}
          </article>;
        })}</div>}
    </section>
  </>;
}
