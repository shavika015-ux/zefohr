import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { formatDate, formatMoney, titleCase, type Payment, type Subscription } from "../../../lib/types";
import "./admin-charts.css";

type PendingKinds = { leave: number; regularization: number; on_duty: number; overtime: number; timesheet: number };
export type Figures = {
  headcount: Array<{ month: string; employees: number }>;
  logins: Array<{ month: string; users: number }>;
  attendance: Array<{ date: string; staff: number; present: number; on_leave: number }>;
  pending: { kinds: PendingKinds | Array<{ label: string; value: number; tone: string }>; total?: number; ages: number[] };
  /** Null without payroll access, "unreadable" when the saved amounts cannot be decrypted. */
  payroll: Array<{ month: string; gross: number }> | "unreadable" | null;
  statutory: Array<{ name: string; percent: number }>;
  activity: Array<{ text: string; actor: string; at: string }>;
  upcoming: Array<{ date: string; title: string; note: string; href: string }>;
  trends: { users: number[]; invites: number[]; stuck: number[]; setup?: number[]; gaps?: number[] };
  bank_missing: number | null;
  probation_due: number;
  storage_bytes: number | null;
  storage_limit_bytes?: number;
  statutory_note?: string;
  /** Fixed axis labels, top first. Left out, each chart works out its own. */
  axes?: { pending: string[]; attendance: string[]; payroll: string[] };
};

const day = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${value.length === 7 ? `${value}-01` : value}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", ...options });
const number = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 1 });
const count = (value: number, word: string) => `${number(value)} ${word}${value === 1 ? "" : "s"}`;
const niceStep = (least: number) => {
  for (let scale = 1; ; scale *= 10) {
    const step = [1, 2, 3, 4, 5, 6, 8, 10].find((value) => value * scale >= least);
    if (step) return step * scale;
  }
};
/** Labels from 0 up in three equal steps, top first. */
const axisFor = (highest: number, fixed?: string[]) => {
  if (fixed) return { top: Number(fixed[0]), labels: fixed };
  const step = niceStep(highest / 3);
  return { top: step * 3, labels: [3, 2, 1, 0].map((times) => number(times * step)) };
};
/** A line can start above 0, so that a large team's growth stays readable. */
const lineAxis = (lowest: number, highest: number) => {
  const step = niceStep((highest - Math.min(lowest, highest * .9)) / 4 || 1);
  const base = Math.max(0, Math.floor((lowest - 1) / step) * step);
  const steps = Math.max(1, Math.ceil((highest - base) / step));
  return { base, top: base + steps * step, labels: Array.from({ length: steps + 1 }, (_, index) => number(base + (steps - index) * step)) };
};

export function Panel({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return <section className={`adm-card is-${id}`} aria-labelledby={`adm-${id}-title`}>
    <header className="adm-card-head"><h2 id={`adm-${id}-title`}>{title}</h2>{action}</header>
    {children}
  </section>;
}
const Empty = ({ children }: { children: ReactNode }) => <p className="adm-chart-empty">{children}</p>;

export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2 || !values.some(Boolean)) return null;
  const top = Math.max(...values), low = Math.min(...values);
  return <svg className="adm-spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path d={values.map((value, index) => `${index ? "L" : "M"}${index / (values.length - 1) * 100} ${top === low ? 50 : 96 - (value - low) / (top - low) * 92}`).join("")} />
  </svg>;
}

export function Donut({ label, centre, note, parts }: { label: string; centre: string; note?: string; parts: Array<{ name: string; value: number; tone: string }> }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const shown = parts.filter((part) => part.value > 0);
  let start = 0;
  return <div className="adm-donut" role="img" aria-label={label}>
    <svg viewBox="0 0 42 42" aria-hidden="true">
      <circle className="is-track" cx="21" cy="21" r="17" pathLength={100} />
      {shown.map((part) => {
        const share = part.value / total * 100;
        const from = start;
        start += share;
        return <circle key={part.name} className={`is-${part.tone}`} cx="21" cy="21" r="17" pathLength={100}
          strokeDasharray={`${Math.max(.8, share)} 100`} strokeDashoffset={-from}><title>{`${part.name}: ${number(part.value)}`}</title></circle>;
      })}
    </svg>
    <div><strong>{centre}</strong>{note && <small>{note}</small>}</div>
  </div>;
}

/** Shared frame for charts over time: axis, labels, and a readout by pointer or arrow keys. */
function Plot({ label, axis, ticks, readout, children }: {
  label: string; axis: string[]; ticks: string[]; readout: (index: number) => ReactNode; children: (active: number | null) => ReactNode;
}) {
  const [active, setActive] = useState<number | null>(null);
  const total = ticks.length;
  const centre = (index: number) => (index + .5) / total * 100;
  const onKey = (event: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move) { event.preventDefault(); setActive((now) => Math.min(total - 1, Math.max(0, (now ?? total - 1) + move))); }
    if (event.key === "Escape") setActive(null);
  };
  return <div className="adm-plot">
    <div className="adm-axis" aria-hidden="true">{axis.map((text, index) => <span key={index}>{text}</span>)}</div>
    <div className="adm-area" role="group" tabIndex={0} aria-label={`${label}. Use the left and right arrow keys to read each value.`}
      onKeyDown={onKey} onFocus={() => setActive((now) => now ?? total - 1)} onBlur={() => setActive(null)}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        setActive(Math.min(total - 1, Math.max(0, Math.floor((event.clientX - box.left) / box.width * total))));
      }} onPointerLeave={() => setActive(null)}>
      {axis.map((_, index) => <i key={index} className="adm-line" style={{ top: `${index / (axis.length - 1) * 100}%` }} />)}
      {children(active)}
      {active !== null && <div className="adm-tip" role="status" style={{ left: `${centre(active)}%`, transform: `translateX(-${centre(active)}%)` }}>{readout(active)}</div>}
    </div>
    <div className="adm-ticks" aria-hidden="true">{ticks.map((text, index) => text && <span key={index} style={{ left: `${centre(index)}%` }}>{text}</span>)}</div>
  </div>;
}
const Legend = ({ items }: { items: ReadonlyArray<readonly [tone: string, label: string]> }) =>
  <ul className="adm-legend">{items.map(([tone, label]) => <li key={label}><i className={`is-${tone}`} />{label}</li>)}</ul>;
const Reading = ({ tone, value, label }: { tone: string; value: string; label: string }) =>
  <span><i className={`is-${tone}`} /><strong>{value}</strong> {label}</span>;

/** Columns made of one or more parts, first part at the bottom. */
function Columns({ data, top, wide, active }: { data: Array<Array<{ tone: string; value: number }>>; top: number; wide?: boolean; active: number | null }) {
  return <div className={`adm-columns${wide ? " is-wide" : ""}`}>{data.map((parts, index) => <div key={index} className={active !== null && active !== index ? "is-dim" : undefined}>
    <div style={{ height: `${parts.reduce((sum, part) => sum + part.value, 0) / top * 100}%` }}>
      {[...parts].reverse().map((part) => part.value > 0 && <i key={part.tone} className={`is-${part.tone}`} style={{ flexGrow: part.value }} />)}
    </div>
  </div>)}</div>;
}

export function HeadcountPanel({ figures }: { figures: Figures }) {
  const users = new Map(figures.logins.map((row) => [row.month, row.users]));
  const data = figures.headcount.map((row) => ({ ...row, users: users.get(row.month) ?? 0 }));
  const values = data.flatMap((row) => [row.employees, row.users]);
  const { base, top, labels } = lineAxis(Math.min(...values), Math.max(1, ...values));
  const year = data[0]?.month.slice(0, 4);
  const period = data.at(-1)?.month.slice(0, 4) === year ? year : "last 12 months";
  const x = (index: number) => (index + .5) / data.length * 100;
  const y = (value: number) => 100 - (value - base) / (top - base) * 100;
  const path = (key: "employees" | "users") => data.map((row, index) => `${index ? "L" : "M"}${x(index)} ${y(row[key])}`).join("");
  const last = data.length - 1;
  return <Panel id="headcount" title={`Headcount and active logins, ${period}`} action={<Link href="/employees">Employees</Link>}>
    {!data.some((row) => row.employees || row.users) ? <Empty>Add employees to see your team grow.</Empty> : <>
      <Plot label="Headcount and active logins by month" axis={labels} ticks={data.map((row) => day(row.month, { month: "short" }).slice(0, 3))}
        readout={(index) => <><Reading tone="blue" value={number(data[index]!.employees)} label="Headcount" /><Reading tone="green" value={number(data[index]!.users)} label="Active logins" />
          <small>{day(data[index]!.month, { month: "long", year: "numeric" })}</small></>}>
        {(active) => <>
          {active !== null && <i className="adm-cross" style={{ left: `${x(active)}%` }} />}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path className="is-wash" d={`${path("employees")}L${x(last)} 100L${x(0)} 100Z`} />
            <path className="is-line is-blue" d={path("employees")} /><path className="is-line is-green" d={path("users")} />
          </svg>
          <i className="adm-dot is-blue" style={{ left: `${x(active ?? last)}%`, top: `${y(data[active ?? last]!.employees)}%` }} />
          <i className="adm-dot is-green" style={{ left: `${x(active ?? last)}%`, top: `${y(data[active ?? last]!.users)}%` }} />
        </>}
      </Plot>
      <Legend items={[["blue", "Headcount"], ["green", "Active logins"]]} />
    </>}
  </Panel>;
}

const kinds = [["leave", "Leave", "blue"], ["regularization", "Attendance regularization", "green"], ["on_duty", "On duty and work from home", "gold"],
  ["overtime", "Overtime and comp off", "violet"], ["timesheet", "Timesheets", "red"]] as const;
const ages = ["< 1 day", "1 to 3 d", "3 to 7 d", "> 7 days"];
export function PendingPanel({ pending, modules, axis }: { pending: Figures["pending"]; modules: string[]; axis?: string[] }) {
  const saved = pending.kinds;
  const shown = Array.isArray(saved) ? saved : kinds.filter(([key]) => key === "timesheet" || modules.includes(key === "leave" ? "leave" : "attendance"))
    .map(([key, label, tone]) => ({ label, tone, value: saved[key] }));
  const highest = Math.max(1, ...shown.map((row) => row.value));
  const total = pending.total ?? pending.ages.reduce((sum, value) => sum + value, 0);
  const { top, labels } = axisFor(Math.max(1, ...pending.ages), axis);
  return <Panel id="pending" title={`Pending approvals, ${number(total)}`} action={<Link href="/manager-approvals">Open</Link>}>
    <ul className="adm-bars">{shown.map((row) => <li key={row.label}><span>{row.label}<b>{number(row.value)}</b></span>
      <div><i className={`is-${row.tone}`} style={{ width: `${row.value / highest * 100}%` }} /></div></li>)}</ul>
    <h3>By age</h3>
    <Plot label="Pending approvals by age" axis={labels} ticks={ages} readout={(index) => <><strong>{number(pending.ages[index]!)}</strong> waiting<small>{ages[index]}</small></>}>
      {(active) => <Columns wide top={top} active={active} data={pending.ages.map((value) => [{ tone: "blue", value }])} />}
    </Plot>
  </Panel>;
}

export function AttendancePanel({ data, axis }: { data: Figures["attendance"]; axis?: string[] }) {
  const away = (row: Figures["attendance"][number]) => Math.max(0, row.staff - row.present - row.on_leave);
  const { top, labels } = axisFor(Math.max(1, ...data.map((row) => row.staff)), axis);
  return <Panel id="attendance" title="Attendance, last 14 days" action={<Link href="/attendance">Attendance</Link>}>
    {!data.some((row) => row.present || row.on_leave) ? <Empty>No attendance has been recorded in the last 14 days.</Empty> : <>
      <Plot label="Attendance by day" axis={labels} ticks={data.map((row) => day(row.date, { day: "numeric" }))}
        readout={(index) => <><Reading tone="green" value={number(data[index]!.present)} label="Present" /><Reading tone="blue" value={number(data[index]!.on_leave)} label="On leave" />
          <Reading tone="red" value={number(away(data[index]!))} label="Absent or off" /><small>{day(data[index]!.date, { weekday: "short", day: "numeric", month: "short" })}</small></>}>
        {(active) => <Columns top={top} active={active} data={data.map((row) => [{ tone: "green", value: row.present }, { tone: "blue", value: row.on_leave }, { tone: "red", value: away(row) }])} />}
      </Plot>
      <Legend items={[["green", "Present"], ["blue", "On leave"], ["red", "Absent or off"]]} />
    </>}
  </Panel>;
}

export function PayrollPanel({ data, axis }: { data: Figures["payroll"]; axis?: string[] }) {
  const runs = Array.isArray(data) ? data : [];
  const highest = Math.max(1, ...runs.map((row) => row.gross));
  const [unit, size] = highest >= 1e7 ? ["₹ crore", 1e7] : highest >= 1e5 ? ["₹ lakh", 1e5] : highest >= 1e3 ? ["₹ thousand", 1e3] : ["₹", 1];
  const { top, labels } = axisFor(highest / size, axis);
  return <Panel id="payroll" title={runs.length ? `Payroll cost, ${unit}` : "Payroll cost"} action={<Link href="/payroll">Payroll</Link>}>
    {runs.length ? <Plot label="Gross pay by month" axis={labels} ticks={runs.map((row) => day(row.month, { month: "short" }).slice(0, 3))}
      readout={(index) => <><strong>{formatMoney(runs[index]!.gross * 100)}</strong> gross pay<small>{day(runs[index]!.month, { month: "long", year: "numeric" })}</small></>}>
      {(active) => <Columns wide top={top} active={active} data={runs.map((row) => [{ tone: "navy", value: row.gross / size }])} />}
    </Plot>
      : <Empty>{data === "unreadable" ? "Saved payroll amounts could not be read. Check the payroll encryption key on the server." : data === null ? "Your role cannot view payroll amounts." : "No payroll run has been approved yet."}</Empty>}
  </Panel>;
}

export function StatutoryPanel({ data, note }: { data: Figures["statutory"]; note?: string }) {
  const shown = [...data].sort((a, b) => a.percent - b.percent).slice(0, 5);
  return <Panel id="statutory" title="Statutory setup by location" action={<Link href="/company-setup?step=3">Fix gaps</Link>}>
    {shown.length ? <><ul className="adm-bars">{shown.map((row) => <li key={row.name}><span>{row.name}<b>{row.percent}%</b></span>
      <div><i className={`is-${row.percent === 100 ? "green" : "gold"}`} style={{ width: `${row.percent}%` }} /></div></li>)}</ul>
      <p className="adm-note">{note ?? "PT, ESI, PF and holiday calendar complete"}{data.length > shown.length ? `. ${data.length - shown.length} more ${data.length - shown.length === 1 ? "location" : "locations"} not shown` : ""}</p></>
      : <Empty>Add a location to track its registrations.</Empty>}
  </Panel>;
}

const fileSize = (bytes: number) => bytes >= 1024 ** 3 ? `${number(bytes / 1024 ** 3)} GB` : bytes >= 1024 ** 2 ? `${number(bytes / 1024 ** 2)} MB` : `${number(Math.ceil(bytes / 1024))} KB`;
export function PlanPanel({ subscription: plan, latest, storage, storageLimit }: { subscription: Subscription; latest?: Payment; storage: number | null; storageLimit?: number }) {
  const limit = plan.user_limit;
  const renews = plan.auto_renew && !plan.cancel_at_period_end;
  const row = (label: string, value: ReactNode) => <div><dt>{label}</dt><dd>{value}</dd></div>;
  return <Panel id="plan" title="Plan and billing">
    <dl>
      {row("Plan", <Link href="/subscription">{plan.plan.name}</Link>)}
      {row("Seats used", limit === null ? number(plan.active_users) : `${number(plan.active_users)} / ${number(limit)}`)}
      {limit !== null && <div className="adm-meter"><i className="is-blue" style={{ width: `${Math.min(100, plan.active_users / Math.max(1, limit) * 100)}%` }} /></div>}
      {storage !== null && row("Storage", storageLimit ? `${fileSize(storage)} / ${fileSize(storageLimit)}` : fileSize(storage))}
      {storage !== null && storageLimit && <div className="adm-meter"><i className="is-violet" style={{ width: `${Math.min(100, storage / storageLimit * 100)}%` }} /></div>}
      {row("Seats left", limit === null ? "No limit" : number(Math.max(0, limit - plan.active_users)))}
      {row(renews ? "Renews" : "Ends", formatDate(plan.end_date))}
      {row("Last invoice", latest ? `${formatMoney(latest.total_minor, latest.currency).replace(/\.00$/, "").replace(/^₹/, "₹ ")} · ${titleCase(latest.status)}` : "None yet")}
      {row("Payment method", latest?.method ? latest.method.charAt(0).toUpperCase() + latest.method.slice(1).replace(/_/g, " ") : "Not set")}
    </dl>
  </Panel>;
}

const since = (value: string) => {
  if (Number.isNaN(Date.parse(value))) return value;
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
  if (minutes < 60) return minutes < 1 ? "just now" : `${count(minutes, "minute")} ago`;
  if (minutes < 1440) return `${count(Math.floor(minutes / 60), "hour")} ago`;
  return minutes < 2880 ? "yesterday" : minutes < 43_200 ? `${Math.floor(minutes / 1440)} days ago` : formatDate(value);
};
export function ActivityPanel({ data, action }: { data: Figures["activity"]; action: ReactNode }) {
  return <Panel id="activity" title="Recent activity" action={action}>
    {data.length ? <ul className="adm-activity">{data.map((row, index) => <li key={index}><i className={`is-${["blue", "violet", "gold", "green"][index % 4]}`} />
      <div><strong>{row.text}</strong><small>{row.actor} · {since(row.at)}</small></div></li>)}</ul> : <Empty>Changes made in your workspace appear here.</Empty>}
  </Panel>;
}

export function UpcomingPanel({ data, subscription }: { data: Figures["upcoming"]; subscription: Subscription }) {
  const end = subscription.end_date;
  const items = [...data, ...(end && new Date(end).getTime() > Date.now() ? [{
    date: new Date(end).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), href: "/subscription", note: `${subscription.plan.name} plan`,
    title: subscription.auto_renew && !subscription.cancel_at_period_end ? "Plan renewal" : "Plan ends",
  }] : [])].filter((row, index, all) => all.findIndex((other) => other.title === row.title) === index).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  return <Panel id="upcoming" title="Coming up" action={<Link href="/company-setup">Filings</Link>}>
    {items.length ? <ul className="adm-upcoming">{items.map((row) => <li key={row.title}><time dateTime={row.date}><b>{day(row.date, { day: "numeric" })}</b>{day(row.date, { month: "short" }).slice(0, 3)}</time>
      <div><Link href={row.href}>{row.title}</Link><small>{row.note}</small></div></li>)}</ul> : <Empty>No dates are coming up.</Empty>}
  </Panel>;
}
