import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../../lib/api";

export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string }>({ path: null, data: null, error: "" });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void api<T>(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ path, data, error: "" }); })
      .catch((problem: unknown) => {
        if (!controller.signal.aborted) setState({ path, data: null, error: errorText(problem, "Could not load this page.") });
      });
    return () => controller.abort();
  }, [path, version]);
  const current = state.path === path;
  return {
    data: current ? state.data : null,
    error: current ? state.error : "",
    loading: Boolean(path) && !current,
    reload: useCallback(() => setVersion((value) => value + 1), []),
  };
}
export function errorText(problem: unknown, fallback: string) {
  return problem instanceof Error ? problem.message : fallback;
}
export function formatDate(value: string | null | undefined, withTime = false) {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(date);
}
export function money(minor: string | number | null | undefined, currency = "INR") {
  if (minor === null || minor === undefined || !Number.isFinite(Number(minor))) return "Not set";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(minor) / 100);
}
export function words(value: string | null | undefined) {
  if (!value) return "—";
  const text = value.replaceAll(".", " ").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function Heading({ title, children }: { title: string; children: ReactNode }) {
  return <div className="oa-heading"><h2>{title}</h2><p>{children}</p></div>;
}
export function Tabs<T extends string>({ label, items, value, onChange }: {
  label: string; items: { value: T; label: string; count?: number | string }[]; value: T; onChange: (value: T) => void;
}) {
  return <div className="oa-tabs" role="tablist" aria-label={label}>
    {items.map((item) => <button key={item.value} type="button" role="tab" aria-selected={value === item.value} onClick={() => onChange(item.value)}>
      {item.label}{item.count !== undefined && <span> · {item.count}</span>}
    </button>)}
  </div>;
}
export function Split({ children, side }: { children: ReactNode; side: ReactNode }) {
  return <div className="oa-split"><div className="oa-column">{children}</div><div className="oa-column">{side}</div></div>;
}
export function Card({ title, subtitle, action, foot, children }: {
  title: string; subtitle?: string; action?: ReactNode; foot?: ReactNode; children: ReactNode;
}) {
  return <section className="oa-card">
    <header className="oa-card-head"><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div>{action}</header>
    {children}
    {foot && <footer className="oa-card-foot">{foot}</footer>}
  </section>;
}
export function Table({ head, children, empty, loading }: {
  head: string[]; children: ReactNode; empty?: string | false; loading?: boolean;
}) {
  return <>
    <div className="oa-table-wrap"><table className="oa-table">
      <thead><tr>{head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table></div>
    {loading ? <p className="oa-empty" role="status">Loading…</p> : empty && <p className="oa-empty">{empty}</p>}
  </>;
}
export function Badge({ tone = "muted", children }: { tone?: "good" | "warn" | "bad" | "info" | "muted"; children: ReactNode }) {
  return <span className={`oa-badge ${tone}`}>{children}</span>;
}
export function statusTone(status: string | null | undefined) {
  if (["active", "published", "success", "trial_converted"].includes(status ?? "")) return "good" as const;
  if (["trial", "draft", "pending", "pending_approval", "created", "provisioning"].includes(status ?? "")) return "warn" as const;
  if (["past_due", "suspended", "failed"].includes(status ?? "")) return "bad" as const;
  if (status === "approved") return "info" as const;
  return "muted" as const;
}
export function Note({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "good"; children: ReactNode }) {
  return <div className={`oa-note ${tone}`} role={tone === "bad" ? "alert" : undefined}>{children}</div>;
}
export function Stat({ label, value, foot, tone }: { label: string; value: ReactNode; foot: string; tone?: "warn" | "bad" }) {
  return <article className="oa-stat"><span>{label}</span><strong className={tone}>{value}</strong><small>{foot}</small></article>;
}
export function Rows({ items }: { items: [string, ReactNode][] }) {
  return <dl className="oa-rows">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
export function Switch({ checked, label, disabled, onChange }: {
  checked: boolean; label: string; disabled?: boolean; onChange?: (checked: boolean) => void;
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="oa-switch"
    disabled={disabled} onClick={() => onChange?.(!checked)}><span /></button>;
}
