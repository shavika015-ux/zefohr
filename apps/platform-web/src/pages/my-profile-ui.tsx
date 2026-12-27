import type { ReactNode } from "react";
import { dayOf } from "../lib/dates";
import { words } from "../modules/core/pages/employee-wall-parts";

/* Small building blocks shared by the My profile tabs. */

const asDate = (date: string) => new Date(`${dayOf(date)}T00:00:00`);
export const shortDay = (date: string) => asDate(date).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
export const shortRange = (from: string, to: string) => {
  if (from.slice(0, 10) === to.slice(0, 10)) return shortDay(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${asDate(from).getDate()}–${shortDay(to)}` : `${shortDay(from)} – ${shortDay(to)}`;
};
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000) + 1;
export const addDays = (date: string, days: number) => new Date(Date.parse(date.slice(0, 10)) + days * 86_400_000).toISOString().slice(0, 10);
export const hoursLabel = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(Math.round(minutes) % 60).padStart(2, "0")}m`;
export const weekday = (date: string) => asDate(date).toLocaleDateString("en-GB", { weekday: "short" });
export const clockHours = (minutes: number) => minutes ? `${Math.floor(minutes / 60)}:${String(Math.round(minutes) % 60).padStart(2, "0")}` : "—";
export const whenLabel = (value: string) => {
  const date = new Date(value); const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
};

export function Status({ value, label }: { value: string; label?: string }) {
  return <span className={`employee-record-status ${value}`}>{label ?? words(value)}</span>;
}

export function Pills<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  return <div className="my-pills" role="group" aria-label={label}>{options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}</div>;
}

export function Stats({ items }: { items: Array<{ label: string; value: ReactNode; note: string; tone?: string }> }) {
  return <div className="my-stats">{items.map((item) => <div key={item.label} className="employee-wall-card my-stat">
    <span>{item.label}</span><strong className={item.tone ? `is-${item.tone}` : undefined}>{item.value}</strong><small>{item.note}</small></div>)}</div>;
}

export function Table({ head, rows, empty }: { head: string[]; rows: Array<{ key: string; cells: ReactNode[] }>; empty?: ReactNode }) {
  if (!rows.length) return <>{empty}</>;
  return <div className="my-table-wrap"><table className="my-table"><thead><tr>{head.map((name) => <th key={name}>{name}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row.key}>{row.cells.map((cell, index) => <td key={head[index]} data-label={head[index]}>{cell}</td>)}</tr>)}</tbody></table></div>;
}
