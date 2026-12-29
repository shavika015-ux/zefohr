import type { ReactNode } from "react";
import { initials } from "../../core/pages/employee-wall-parts";
import "./leave.css";

export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";
export const statusName: Record<LeaveStatus, string> = { pending: "Pending", approved: "Approved", rejected: "Declined", cancelled: "Cancelled" };

const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const dateLabel = (value: string) => dateFormat.format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
export const dateRange = (from: string, to: string) =>
  from.slice(0, 10) === to.slice(0, 10) ? dateLabel(from) : `${dateLabel(from)} – ${dateLabel(to)}`;
export const typeLabel = (types: Array<{ code: string; name: string }>, code: string) =>
  types.find((type) => type.code === code)?.name ?? code.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export function LeaveHeading({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return <header className="lv-heading"><div><h1>{title}</h1><p>{description}</p></div>{children && <div className="lv-actions">{children}</div>}</header>;
}

export function LeaveMessages({ notice, error }: { notice: string; error: string }) {
  return <>
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
  </>;
}

export type Metric = { label: string; value: ReactNode; note?: string; tone?: "blue" | "green" | "gold" | "red" | "violet" };
export function LeaveMetrics({ items }: { items: Metric[] }) {
  return <div className="lv-metrics">{items.map(({ label, value, note, tone = "blue" }) =>
    <div className={`lv-metric is-${tone}`} key={label}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>)}</div>;
}

export function LeaveCard({ title, hint, action, className = "", children }: {
  title: string; hint?: ReactNode; action?: ReactNode; className?: string; children: ReactNode;
}) {
  return <section className={`lv-card ${className}`}>
    <div className="lv-card-head"><div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>{action}</div>
    {children}
  </section>;
}

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return <span className={`lv-status is-${status}`}>{label ?? statusName[status as LeaveStatus] ?? status}</span>;
}

export function Person({ name, detail }: { name: string; detail: string }) {
  return <div className="lv-person"><span aria-hidden="true">{initials(name)}</span><div><strong>{name}</strong><small>{detail}</small></div></div>;
}

/** One leave request. The actions come last because their history opens across the whole row. */
export function LeaveRow({ lead, when, detail, reason, note, status, children }: {
  lead: ReactNode; when: string; detail?: string; reason: string; note?: string | null; status: string; children: ReactNode;
}) {
  return <article className="lv-row">
    {lead}
    <div className="lv-when"><strong>{when}</strong>{detail && <small>{detail}</small>}</div>
    <div className="lv-reason"><p>{reason}</p>{note && <small>Decision note: {note}</small>}</div>
    <StatusPill status={status} />
    {children}
  </article>;
}
