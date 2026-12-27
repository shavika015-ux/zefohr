import { useState } from "react";
import { api } from "../lib/api";
import { EmptyState } from "../components/ui";
import { dayLabel, localDate, messageOf } from "../modules/core/pages/employee-wall-parts";
import { minutesOf } from "./my-activity";
import { InlineForm } from "./my-inline-form";
import { useLoaded, type MyProfileData } from "./my-profile-data";
import { addDays, clockHours, hoursLabel, shortDay, Stats, Status, Table, weekday } from "./my-profile-ui";
import { Section } from "./my-section";

type Entry = { id: string; project_id: string; project_name: string; work_date: string; minutes: number; task: string; is_billable: boolean };
export type MyTimesheet = { id: string; week_start: string; total_minutes: number; status: "submitted" | "approved" | "rejected"; comment: string | null; submitted_at: string; decided_at: string | null };
export type MyTime = {
  today: string; approver: string | null; can_manage_projects: boolean; entries: Entry[];
  projects: Array<{ id: string; name: string; is_billable: boolean }>; timesheets: MyTimesheet[];
};
export const useMyTime = (off: string) => useLoaded<MyTime>("/hrms/workspace/my/time", off);

const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
export const weekNumber = (monday: string) => {
  const thursday = addDays(monday, 3);
  return Math.floor((Date.parse(thursday) - Date.parse(`${thursday.slice(0, 4)}-01-01`)) / 604_800_000) + 1;
};
const total = (entries: Entry[]) => entries.reduce((sum, item) => sum + item.minutes, 0);
const sheetLabel = { submitted: "Waiting for approval", approved: "Approved", rejected: "Sent back" };

export function TimeLogsTab({ data, off }: { data: MyProfileData; off: string }) {
  const time = useMyTime(off);
  const [period, setPeriod] = useState<"week" | "month" | "all">("week");
  const [form, setForm] = useState<"" | "time" | "project">("");
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");
  const value = time.value;
  const today = value?.today ?? localDate(new Date());
  const monday = mondayOf(today);
  const entries = value?.entries ?? [];
  const week = entries.filter((item) => item.work_date >= monday);
  const billable = total(week.filter((item) => item.is_billable));
  const target = (data.schedule.value?.days ?? []).reduce((sum, day) => {
    if (day.type !== "working" || !day.starts_at || !day.ends_at) return sum;
    const length = minutesOf(day.ends_at) - minutesOf(day.starts_at);
    return sum + Math.max(0, (length <= 0 ? length + 1440 : length) - (day.break_minutes ?? 0));
  }, 0);
  const checkedIn = (data.attendance.value?.records ?? []).filter((record) => record.work_date.slice(0, 10) >= monday).reduce((sum, record) => sum + (record.worked_minutes ?? 0), 0);
  const locked = new Set((value?.timesheets ?? []).filter((sheet) => sheet.status !== "rejected").map((sheet) => sheet.week_start));
  const shown = period === "week" ? week : period === "month" ? entries.filter((item) => item.work_date.startsWith(today.slice(0, 7))) : entries;
  const remove = async (item: Entry) => {
    setRemoving(item.id); setError("");
    try { await api(`/hrms/workspace/my/time/${encodeURIComponent(item.id)}`, { method: "DELETE" }); await time.reload(); }
    catch (problem) { setError(messageOf(problem, "Could not remove this time log.")); }
    finally { setRemoving(""); }
  };
  const share = (minutes: number) => `${total(week) ? Math.round(minutes / total(week) * 100) : 0}% of logged time`;
  return <>
    {value && <Stats items={[
      { label: "Logged this week", value: hoursLabel(total(week)), note: target ? `of ${Math.round(target / 6) / 10} h target` : "project hours" },
      { label: "Billable", value: hoursLabel(billable), tone: "present", note: share(billable) },
      { label: "Non-billable", value: hoursLabel(total(week) - billable), note: share(total(week) - billable) },
    ]} />}
    <section className="employee-wall-card my-card">
      <div className="my-card-head"><div><h2>Time logs</h2>{checkedIn > 0 && <p>Checked in this week: {hoursLabel(checkedIn)}</p>}</div><div>
        <select aria-label="Period" value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}><option value="week">This week</option><option value="month">This month</option><option value="all">Last 100 days</option></select>
        {value?.can_manage_projects && <button type="button" className="my-button" aria-expanded={form === "project"} onClick={() => setForm(form === "project" ? "" : "project")}>Add project</button>}
        <button type="button" className="my-button is-primary" disabled={!value?.projects.length} title={value && !value.projects.length ? "HR has not added any projects yet" : undefined} aria-expanded={form === "time"} onClick={() => setForm(form === "time" ? "" : "time")}>Log time</button></div></div>
      {form === "project" && <InlineForm key="project" label="Add project" submit="Add project" onClose={() => setForm("")} fields={[
        { name: "name", label: "Project name", required: true, maxLength: 120 }, { name: "billable", label: "Type", type: "select", value: "yes", options: [["yes", "Billable"], ["no", "Non-billable"]] }]}
        onSubmit={async (values) => { await api("/hrms/workspace/projects", { method: "POST", body: JSON.stringify({ name: values.name, is_billable: values.billable === "yes" }) }); await time.reload(); }} />}
      {form === "time" && value && <InlineForm key="time" label="Log time" submit="Save time" onClose={() => setForm("")} fields={[
        { name: "date", label: "Date", type: "date", value: today, max: today, required: true },
        { name: "project", label: "Project", type: "select", required: true, options: [["", "Choose a project"], ...value.projects.map((item): [string, string] => [item.id, item.name])] },
        { name: "task", label: "Task", required: true, maxLength: 200 }, { name: "hours", label: "Hours", type: "number", required: true, min: 0.25, max: 24, step: 0.25 },
        { name: "type", label: "Type", type: "select", value: "project", options: [["project", "Same as project"], ["yes", "Billable"], ["no", "Non-billable"]] }]}
        onSubmit={async (values) => {
          const project = value.projects.find((item) => item.id === values.project);
          await api("/hrms/workspace/my/time", { method: "POST", body: JSON.stringify({ project_id: values.project, work_date: values.date, task: values.task, minutes: Math.round(Number(values.hours) * 60), is_billable: values.type === "project" ? Boolean(project?.is_billable) : values.type === "yes" }) });
          await time.reload();
        }} />}
      {error && <p className="employee-wall-error" role="alert">{error}</p>}
      <Section source={time}><Table head={["Date", "Project", "Task", "Hours", "Type", ""]} empty={<EmptyState title="No time logged yet">{value?.projects.length ? "Select Log time to add your first entry." : "Time can be logged once HR has added a project."}</EmptyState>}
        rows={shown.map((item) => ({ key: item.id, cells: [`${weekday(item.work_date)}, ${shortDay(item.work_date)}`, item.project_name, item.task, <strong>{clockHours(item.minutes)}</strong>,
          <Status value={item.is_billable ? "approved" : "off"} label={item.is_billable ? "Billable" : "Non-billable"} />,
          !locked.has(mondayOf(item.work_date)) && <button type="button" className="employee-wall-more-link" aria-label={`Remove ${item.task}, ${shortDay(item.work_date)}`} disabled={removing === item.id} onClick={() => void remove(item)}>Remove</button>] }))} /></Section>
    </section>
  </>;
}

export function TimesheetsTab({ off }: { off: string }) {
  const time = useMyTime(off);
  const value = time.value;
  const current = mondayOf(value?.today ?? localDate(new Date()));
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const monday = picked || current;
  const weekOf = (start: string) => (value?.entries ?? []).filter((item) => mondayOf(item.work_date) === start);
  const sheetOf = (start: string) => value?.timesheets.find((sheet) => sheet.week_start === start);
  const entries = weekOf(monday);
  const sheet = sheetOf(monday);
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const cells = (items: Entry[]) => [...days.map((day) => clockHours(total(items.filter((item) => item.work_date === day)))), <strong>{clockHours(total(items))}</strong>];
  const projects = [...new Map(entries.map((item) => [item.project_id, item.project_name]))];
  const open = !sheet || sheet.status === "rejected";
  const submit = async () => {
    setBusy(true); setError("");
    try { await api("/hrms/workspace/my/timesheets", { method: "POST", body: JSON.stringify({ week_start: monday }) }); await time.reload(); }
    catch (problem) { setError(messageOf(problem, "Could not submit this timesheet.")); }
    finally { setBusy(false); }
  };
  return <>
    <section className="employee-wall-card my-card">
      <div className="my-card-head"><div><h2>Timesheet · Week {weekNumber(monday)} ({shortDay(monday)} – {dayLabel(addDays(monday, 6))})</h2><p>Approver: {value?.approver || "HR team"}</p></div>
        {value && <div><Status value={sheet ? sheet.status === "submitted" ? "pending" : sheet.status : "off"} label={sheet ? sheetLabel[sheet.status] : "Not submitted"} />
          {open && <button type="button" className="my-button is-primary" disabled={busy || !entries.length} title={entries.length ? undefined : "Log project time for this week first"} onClick={() => void submit()}>{busy ? "Submitting…" : sheet ? "Submit again" : "Submit for approval"}</button>}</div>}</div>
      {error && <p className="employee-wall-error" role="alert">{error}</p>}
      {sheet?.status === "rejected" && <p className="employee-wall-muted">{sheet.comment ? `Reason: ${sheet.comment}` : "Your approver sent this week back. Change it on Time Logs and submit it again."}</p>}
      <Section source={time}><Table head={["Project / task", ...days.map((day) => `${weekday(day)} ${Number(day.slice(8))}`), "Total"]} empty={<EmptyState title="No time logged for this week">Add your project hours on the Time Logs tab.</EmptyState>}
        rows={projects.length ? [...projects.map(([id, name]) => {
          const items = entries.filter((item) => item.project_id === id);
          return { key: id, cells: [<><strong>{name}</strong><small>{[...new Set(items.map((item) => item.task))].join(", ")}</small></>, ...cells(items)] };
        }), { key: "total", cells: [<strong>Total</strong>, ...cells(entries)] }] : []} /></Section>
    </section>
    {value && <section className="employee-wall-card my-card my-previous"><span>Weeks</span><div>{[0, -7, -14, -21].map((offset) => {
      const start = addDays(current, offset); const past = sheetOf(start);
      return <button key={offset} type="button" className="my-button" aria-pressed={start === monday} onClick={() => { setPicked(start); setError(""); }}><span><strong>Week {weekNumber(start)}</strong> · {clockHours(total(weekOf(start)))}{past ? ` · ${sheetLabel[past.status]}` : ""}</span></button>;
    })}</div></section>}
  </>;
}
