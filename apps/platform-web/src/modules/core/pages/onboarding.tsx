import { useEffect, useState, type FormEvent } from "react";
import { ClipboardCheck, Plus, Search } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type Employee = { id: string; employee_code: string; full_name: string; status: string };
type Task = {
  id: string;
  employee_id?: string;
  employee_code?: string;
  full_name?: string;
  title: string;
  description: string | null;
  due_date: string | null;
  status: "not_started" | "in_progress" | "completed";
  completed_at: string | null;
};
type TaskForm = { employee_id: string; title: string; description: string; due_date: string };
const emptyForm: TaskForm = { employee_id: "", title: "", description: "", due_date: "" };
const statusLabels: Record<Task["status"], string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};
const taskStatus = (status: string): Task["status"] =>
  status === "completed" || status === "in_progress" ? status : "not_started";

export function OnboardingPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<TaskForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async (employeeSearch = search) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (employeeSearch.trim()) params.set("search", employeeSearch.trim());
      const [taskResult, employeeResult] = await Promise.all([
        api<{ items: Task[] }>("/hrms/core/onboarding/tasks"),
        api<{ items: Employee[] }>(`/hrms/core/employees?${params}`),
      ]);
      setTasks(taskResult.items);
      setEmployees(employeeResult.items);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load onboarding tasks.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(""); }, []);

  const createTask = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/hrms/core/onboarding/tasks", {
        method: "POST",
        body: JSON.stringify({
          employee_id: form.employee_id,
          title: form.title.trim(),
          description: form.description.trim() || null,
          due_date: form.due_date || null,
        }),
      });
      setForm(emptyForm);
      setNotice("Onboarding step added.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not add the onboarding step.");
    } finally {
      setBusy(false);
    }
  };

  const updateTask = async (task: Task, status: Task["status"]) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/core/onboarding/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice(`Updated “${task.title}”.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update the onboarding step.");
    } finally {
      setBusy(false);
    }
  };

  return <>
    <PageHeading title="Onboarding" description="Assign and track the steps that help each new employee get started." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <section className="panel onboarding-create-panel">
      <div className="section-heading">
        <div><h2>Create an onboarding step</h2><p>Steps are private to this workspace and assigned to one employee.</p></div>
        <span className="onboarding-icon"><ClipboardCheck size={18} /></span>
      </div>
      <div className="onboarding-employee-search">
        <label htmlFor="onboarding-employee-search">Find an employee</label>
        <div><Search size={16} /><input id="onboarding-employee-search" value={search} placeholder="Search by name, ID or email" onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void load(search); } }} /><button className="secondary-button compact-button" type="button" onClick={() => void load(search)}>Search</button></div>
      </div>
      <form className="hr-form-grid onboarding-form" onSubmit={event => void createTask(event)}>
        <label>Employee<select required value={form.employee_id} onChange={event => setForm({ ...form, employee_id: event.target.value })}><option value="">Choose an employee</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.full_name} · {employee.employee_code}</option>)}</select></label>
        <label>Step title<input required maxLength={160} value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} placeholder="For example, review the employee handbook" /></label>
        <label>Due date<input type="date" value={form.due_date} onChange={event => setForm({ ...form, due_date: event.target.value })} /></label>
        <label className="hr-full-field">Instructions<textarea rows={3} maxLength={1500} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="Add any details the employee needs to complete this step." /></label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy || !employees.length}><Plus size={15} />Add step</button>{!employees.length && <span className="hr-form-hint">Search for an employee before creating a step.</span>}</div>
      </form>
    </section>
    <section className="panel onboarding-list-panel">
      <div className="section-heading"><div><h2>Assigned onboarding steps</h2><p>Track each employee’s progress and update a step when needed.</p></div><span className="onboarding-count">{tasks.length} shown</span></div>
      {loading ? <LoadingState label="Loading onboarding steps…" /> : tasks.length === 0 ? <EmptyState title="No onboarding steps yet">Add the first step above. Each assignment will appear here for HR to track.</EmptyState> :
        <div className="onboarding-task-list">{tasks.map(task => <article className="onboarding-task-card" key={task.id}>
          <div className="onboarding-task-copy">
            <div className="onboarding-task-heading"><h3>{task.title}</h3><span className={`hr-status onboarding-${task.status}`}>{statusLabels[task.status]}</span></div>
            <p className="onboarding-task-person">{task.full_name} · {task.employee_code}</p>
            {task.description && <p className="onboarding-task-description">{task.description}</p>}
            <small>{task.due_date ? `Due ${new Date(`${task.due_date}T00:00:00`).toLocaleDateString()}` : "No due date"}{task.completed_at ? ` · Completed ${new Date(task.completed_at).toLocaleDateString()}` : ""}</small>
          </div>
          <label className="onboarding-status-control">Progress<select aria-label={`Progress for ${task.title}`} value={task.status} disabled={busy} onChange={event => void updateTask(task, taskStatus(event.target.value))}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </article>)}</div>}
    </section>
  </>;
}

export function MyOnboardingPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employeeName, setEmployeeName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ employee: { full_name: string }; items: Task[] }>("/hrms/core/onboarding/my-tasks");
      setEmployeeName(result.employee.full_name);
      setTasks(result.items);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load your onboarding steps.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const updateTask = async (task: Task, status: Task["status"]) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/core/onboarding/my-tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice(`Progress saved for “${task.title}”.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save your progress.");
    } finally {
      setBusy(false);
    }
  };

  return <>
    <PageHeading title="My onboarding" description={employeeName ? `Your getting-started steps, ${employeeName}.` : "Review and update your assigned getting-started steps."} />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <section className="panel onboarding-list-panel">
      <div className="section-heading"><div><h2>Your checklist</h2><p>Update each step as you make progress. Your HR team can see the status.</p></div><span className="onboarding-icon"><ClipboardCheck size={18} /></span></div>
      {loading ? <LoadingState label="Loading your onboarding steps…" /> : tasks.length === 0 ? <EmptyState title="No steps assigned yet">Your HR team has not assigned onboarding steps yet. Check back here later.</EmptyState> :
        <div className="onboarding-task-list">{tasks.map(task => <article className="onboarding-task-card" key={task.id}>
          <div className="onboarding-task-copy">
            <div className="onboarding-task-heading"><h3>{task.title}</h3><span className={`hr-status onboarding-${task.status}`}>{statusLabels[task.status]}</span></div>
            {task.description && <p className="onboarding-task-description">{task.description}</p>}
            <small>{task.due_date ? `Due ${new Date(`${task.due_date}T00:00:00`).toLocaleDateString()}` : "No due date"}{task.completed_at ? ` · Completed ${new Date(task.completed_at).toLocaleDateString()}` : ""}</small>
          </div>
          <label className="onboarding-status-control">Update progress<select aria-label={`Progress for ${task.title}`} value={task.status} disabled={busy} onChange={event => void updateTask(task, taskStatus(event.target.value))}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </article>)}</div>}
    </section>
  </>;
}
