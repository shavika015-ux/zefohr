import { dayOf } from "../../../lib/dates";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { EmptyState, LoadingState } from "../../../components/ui";
import "./employee-wall.css";

/* Pieces shared by the employee profile and the signed-in person's own profile. */

export type WallPerson = { id: string; employee_code: string; full_name: string };
export type WallHistory = { id: string; title: string; created_at: string; created_by_name: string | null };
export type WallDocument = { id: string; document_type_name: string | null; file_name: string; created_at: string };
export type WallLeave = {
  id: string; leave_type: string; starts_on: string; ends_on: string; status: string;
  created_at: string; decided_at: string | null;
};
export type WallAttendance = {
  id: string; work_date: string; status: string; check_in_at: string | null; check_out_at: string | null;
};
export type ActivityFilter = "all" | "leave" | "attendance" | "approvals" | "files";
export type WallActivity = { id: string; at: string; mark: string; tone: string; filters: ActivityFilter[]; text: ReactNode };

const MAX_ACTIVITIES = 50;
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
export const words = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
export const localDate = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
export const dayLabel = (value: string) => new Date(`${dayOf(value)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const rangeLabel = (from: string, to: string) => dayOf(from) === dayOf(to) ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`;
export const leaveLabel = (value: string) => /leave$/i.test(value) ? words(value) : `${value.length < 4 ? value.toUpperCase() : words(value)} leave`;
export const messageOf = (problem: unknown, fallback: string) => problem instanceof Error ? problem.message : fallback;
const groupLabel = (value: string) => {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const day = localDate(new Date(value));
  return day === localDate(today) ? "Today" : day === localDate(yesterday) ? "Yesterday" : dayLabel(day);
};
export const checkInState = (record: Pick<WallAttendance, "status" | "check_in_at" | "check_out_at"> | undefined) => {
  if (record?.check_in_at) return record.check_out_at ? { text: "Checked out", tone: "out" } : { text: "Checked in", tone: "in" };
  if (record && record.status !== "present") return { text: words(record.status), tone: "out" };
  return { text: "Yet to check-in", tone: "none" };
};

/** Closes a <details> menu on an outside click or Escape. */
export function useDismissibleMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeMenu = (event: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", closeMenu);
    document.addEventListener("keydown", closeMenu);
    return () => {
      document.removeEventListener("pointerdown", closeMenu);
      document.removeEventListener("keydown", closeMenu);
    };
  }, []);
  return ref;
}

export function buildActivities({ history = [], leave, attendance, documents }: {
  history?: WallHistory[]; leave: WallLeave[]; attendance: WallAttendance[]; documents: WallDocument[];
}): WallActivity[] {
  const items: WallActivity[] = history.map((item) => ({
    id: `history-${item.id}`, at: item.created_at, mark: "R", tone: "record", filters: ["all"],
    text: <><strong>{item.title}</strong>{item.created_by_name ? ` by ${item.created_by_name}` : ""}</>,
  }));
  for (const item of leave) {
    const request = <><strong>{leaveLabel(item.leave_type)}</strong> request for {rangeLabel(item.starts_on, item.ends_on)}</>;
    const pending = item.status === "pending";
    items.push({
      id: `leave-${item.id}`, at: item.created_at, mark: "L", tone: "leave", filters: pending ? ["all", "leave", "approvals"] : ["all", "leave"],
      text: <>{request} {pending ? "is waiting for approval" : "was submitted"}</>,
    });
    if (item.decided_at && !pending) items.push({
      id: `decision-${item.id}`, at: item.decided_at, mark: "A", tone: "approval", filters: ["all", "leave", "approvals"],
      text: <>{request} was {words(item.status).toLowerCase()}</>,
    });
  }
  for (const item of attendance) {
    if (item.check_in_at) items.push({ id: `in-${item.id}`, at: item.check_in_at, mark: "I", tone: "attendance", filters: ["all", "attendance"], text: <><strong>Checked in</strong> for {dayLabel(item.work_date)}</> });
    if (item.check_out_at) items.push({ id: `out-${item.id}`, at: item.check_out_at, mark: "O", tone: "attendance", filters: ["all", "attendance"], text: <><strong>Checked out</strong> for {dayLabel(item.work_date)}</> });
  }
  for (const item of documents) items.push({
    id: `file-${item.id}`, at: item.created_at, mark: "F", tone: "file", filters: ["all", "files"],
    text: <><strong>{item.file_name}</strong> was uploaded{item.document_type_name ? ` as ${item.document_type_name}` : ""}</>,
  });
  return items;
}

export function RecentActivity({ activities, showLeave, showAttendance, showFiles, busy, error, onRetry, emptyText }: {
  activities: WallActivity[];
  showLeave: boolean; showAttendance: boolean; showFiles: boolean;
  busy: boolean; error: string; onRetry: () => void; emptyText: string;
}) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const matching = useMemo(() => activities
    .filter((item) => item.filters.includes(filter) && !Number.isNaN(Date.parse(item.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [activities, filter]);
  const groups: Array<{ label: string; items: WallActivity[] }> = [];
  for (const item of matching.slice(0, MAX_ACTIVITIES)) {
    const label = groupLabel(item.at);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item); else groups.push({ label, items: [item] });
  }
  const filters = ([
    ["all", "All", true], ["leave", "Leave", showLeave], ["attendance", "Attendance", showAttendance],
    ["approvals", "Approvals", showLeave], ["files", "Files", showFiles],
  ] as Array<[ActivityFilter, string, boolean]>).filter(([, , shown]) => shown);

  return <>
    <header className="employee-wall-heading">
      <h2>Recent activity</h2>
      <div role="group" aria-label="Filter activity">
        {filters.map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
    </header>
    {error && <p className="employee-wall-error" role="alert">{error} <button type="button" className="employee-wall-more-link" onClick={onRetry}>Retry</button></p>}
    {busy ? <LoadingState label="Loading activity…" />
      : !groups.length ? <EmptyState title="No recent activity">{emptyText}</EmptyState>
        : groups.map((group) => <section key={group.label} className="employee-wall-group">
          <h3>{group.label}</h3>
          <ul>{group.items.map((item) => <li key={item.id}>
            <span className={`employee-wall-mark is-${item.tone}`} aria-hidden="true">{item.mark}</span>
            <p>{item.text}</p>
            <time dateTime={item.at}>{new Date(item.at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</time>
          </li>)}</ul>
        </section>)}
    {!busy && matching.length > MAX_ACTIVITIES && <p className="employee-wall-muted">Showing the latest {MAX_ACTIVITIES} activities.</p>}
  </>;
}

export function Reportees({ title = "Reportees", people, error, emptyText, stateOf, linked = true }: {
  title?: string;
  /** null while loading. */
  people: WallPerson[] | null;
  error: string;
  emptyText: string;
  stateOf?: (person: WallPerson) => { text: string; tone: string };
  linked?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? people : people?.slice(0, 3);
  const hidden = (people?.length ?? 0) - (visible?.length ?? 0);
  return <div className="employee-wall-card employee-wall-reportees">
    <h2>{title}</h2>
    {error ? <p className="employee-wall-error" role="alert">{error}</p>
      : !visible ? <p className="employee-wall-muted">Loading reportees…</p>
        : !visible.length ? <p className="employee-wall-muted">{emptyText}</p>
          : <ul>{visible.map((person) => {
            const state = stateOf?.(person);
            const content = <>
              <span className="employee-wall-initials" aria-hidden="true">{initials(person.full_name)}</span>
              <span><strong>{person.employee_code} · {person.full_name}</strong>
                {state && <small className={`employee-wall-state is-${state.tone}`}>{state.text}</small>}</span>
            </>;
            return <li key={person.id}>{linked ? <Link href={`/employees/${encodeURIComponent(person.id)}`}>{content}</Link> : <div>{content}</div>}</li>;
          })}</ul>}
    {hidden > 0 && <button type="button" className="employee-wall-more-link" onClick={() => setShowAll(true)}>+{hidden} More</button>}
  </div>;
}
