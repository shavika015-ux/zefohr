import { useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import type { Payment, Subscription, User } from "../../../lib/types";
import { buildGettingStartedSteps, buildGoLiveChecks, loadSnapshot, type GoLiveCheck } from "../../../pages/setup-journey";
import { TeamUsersPage } from "../../../pages/team-users";
import { ApprovalWorkflowsPage } from "../pages/approval-workflows";
import {
  ActivityPanel, AttendancePanel, Donut, HeadcountPanel, Panel, PayrollPanel, PendingPanel, PlanPanel, Sparkline, StatutoryPanel, UpcomingPanel, type Figures,
} from "./admin-charts";
import { sampleDashboard, showsSample } from "./admin-dashboard-sample";
import "./admin-dashboard.css";

type Office = { name: string; staff: number };
export type Summary = {
  role_counts: { super_admin: number; hr: number; payroll: number; managers: number; employees: number };
  invites: { count: number; roles: string[]; oldest_days: number | null };
  locations: number;
  missing_ptrc: Office[];
  missing_esi: Office[];
  missing_calendar: Office[];
  no_approver: { requests: number; staff: number };
  salary_pending: number | null;
  /** Missing until the API is updated. */
  profile_changes?: number;
  figures?: Figures;
};
type Setup = { steps: ReturnType<typeof buildGettingStartedSteps>; checks: GoLiveCheck[] };
export type Row = { item: string; area: string; problem: string; affects: string; action: string; href: string };

const roleNames: Record<string, string> = {
  owner: "Super Admin", admin: "Super Admin", hr_admin: "HR", payroll_admin: "payroll", manager: "manager", employee: "employee",
};
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;
const staff = (offices: Office[]) => `${offices.reduce((sum, office) => sum + office.staff, 0).toLocaleString("en-IN")} staff`;
const officeText = (offices: Office[], single: (name: string) => string, many: string) =>
  offices.length === 1 ? single(offices[0]!.name) : `${offices.length} offices ${many}`;
const inviteRoles = (roles: string[]) => {
  const names = [...new Set(roles.map((role) => roleNames[role] ?? "team"))];
  const text = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function attentionRows(data: Summary, modules: string[]): Row[] {
  const rows: Row[] = [];
  const payroll = modules.includes("payroll");
  if (payroll && data.missing_ptrc.length) rows.push({
    item: "PTRC number missing", area: "Statutory",
    problem: officeText(data.missing_ptrc, (name) => `${name} has no PT registration number`, "have no PT registration number"),
    affects: staff(data.missing_ptrc), action: "Fix", href: "/company-setup?step=3",
  });
  if (payroll && data.missing_esi.length) rows.push({
    item: "ESI branch code missing", area: "Statutory",
    problem: officeText(data.missing_esi, (name) => `${name} cannot file ESI`, "cannot file ESI"),
    affects: staff(data.missing_esi), action: "Fix", href: "/company-setup?step=3",
  });
  if (data.no_approver.requests) rows.push({
    item: `${plural(data.no_approver.staff, "employee has", "employees have")} no approver`, area: "Workflows",
    problem: `${plural(data.no_approver.requests, "request stalls", "requests stall")} without a reporting manager`,
    affects: `${data.no_approver.staff} staff`, action: "Assign", href: "/reporting-structure",
  });
  if (data.profile_changes) rows.push({
    item: `${plural(data.profile_changes, "profile change")} to approve`, area: "Employees",
    problem: `${plural(data.profile_changes, "bank, PAN or address request waits", "bank, PAN or address requests wait")} for HR`,
    affects: plural(data.profile_changes, "request"), action: "Review", href: "/profile?tab=approvals",
  });
  if (data.invites.count) rows.push({
    item: `${plural(data.invites.count, "invite")} not accepted`, area: "Users",
    problem: `${inviteRoles(data.invites.roles)} ${data.invites.count === 1 ? "invite" : "invites"} sent ${
      data.invites.oldest_days ? `${plural(data.invites.oldest_days, "day")} ago` : "today"}`,
    affects: plural(data.invites.count, "user"), action: "Resend", href: "/team",
  });
  if (modules.includes("attendance") && data.missing_calendar.length) rows.push({
    item: "Holiday calendar not set", area: "Attendance",
    problem: officeText(data.missing_calendar, (name) => `${name} has no holiday calendar`, "have no holiday calendar"),
    affects: staff(data.missing_calendar), action: "Set", href: "/company-setup?step=3",
  });
  if (payroll && data.salary_pending) rows.push({
    item: "Salary template pending", area: "Payroll",
    problem: `${plural(data.salary_pending, "employee has", "employees have")} no salary template`,
    affects: `${data.salary_pending} staff`, action: "Assign", href: "/salary-details",
  });
  const bank = data.figures?.bank_missing;
  if (payroll && bank) rows.push({
    item: "Bank details missing", area: "Payroll",
    problem: `${plural(bank, "employee", "employees")} cannot be paid by bank transfer`,
    affects: `${bank} staff`, action: "Fix", href: "/employees",
  });
  const probation = data.figures?.probation_due;
  if (probation) rows.push({
    item: "Probation reviews due", area: "HRMS",
    problem: `${plural(probation, "confirmation falls", "confirmations fall")} due in the next 45 days`,
    affects: `${probation} staff`, action: "Open", href: "/employees",
  });
  return rows;
}

function Metric({ tone, label, value, note, children }: { tone: string; label: string; value: string; note: string; children?: ReactNode }) {
  return <article className={`adm-metric is-${tone}`}><span>{label}</span><strong>{value}</strong><div><small>{note}</small>{children}</div></article>;
}
const Share = ({ percent }: { percent: number }) => <span className="adm-share" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>;
const settled = (value: string) => value === "Done" || value === "Run" ? "is-good" : /gap/.test(value) ? "is-bad" : value === "Not run" ? "is-wait" : undefined;

type AdminTab = "dashboard" | "users-roles" | "workflows";

export function AdminDashboard({ user, ...own }: { user: User; subscription: Subscription; latest?: Payment }) {
  const [sample] = useState(() => showsSample() ? sampleDashboard : null);
  const { subscription, latest } = sample ?? own;
  const [activeTab, setActiveTab] = useState<AdminTab>("dashboard");
  const [summary, setSummary] = useState<Summary | null>(sample?.summary ?? null);
  const [failed, setFailed] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [hasRun, setHasRun] = useState<boolean | null>(null);
  const [reload, setReload] = useState(0);
  const modules = subscription.modules;
  const payroll = modules.includes("payroll");

  useEffect(() => {
    if (sample) return;
    let active = true;
    setFailed(false);
    api<Summary>("/hrms/core/admin-dashboard")
      .then((data) => { if (active) setSummary(data); })
      .catch(() => { if (active) setFailed(true); });
    void loadSnapshot().then((snapshot) => {
      if (active) setSetup({
        steps: buildGettingStartedSteps(snapshot, user.fullName, modules),
        checks: buildGoLiveChecks(snapshot, modules),
      });
    });
    if (payroll) api<{ items: unknown[] }>("/hrms/payroll/runs?limit=1")
      .then((data) => { if (active) setHasRun(data.items.length > 0); })
      .catch(() => { if (active) setHasRun(null); });
    return () => { active = false; };
  }, [user.id, reload]);

  const blank = failed ? "—" : "…";
  const rows = sample?.rows ?? (summary ? attentionRows(summary, modules) : []);
  const gaps = summary && payroll ? summary.missing_ptrc.length + summary.missing_esi.length : null;
  const done = setup?.steps.filter((step) => step.status === "done").length ?? 0;
  const total = setup?.steps.length ?? 0;
  const percent = sample?.setup.percent ?? (total ? Math.round(done / total * 100) : 0);
  const left = sample?.setup.left ?? total - done;
  const ready = Boolean(sample || setup);
  const groupStatus = (labels: string[]) => {
    if (!setup) return "…";
    const checks = setup.checks.filter((check) => labels.includes(check.label));
    if (!checks.length) return "Not included";
    const open = checks.filter((check) => check.status === "todo").length;
    if (open) return plural(open, "gap");
    return checks.every((check) => check.status === "done") ? "Done" : "Not verified";
  };
  const locationStatus = () => {
    const saved = groupStatus(["Work locations"]);
    if (saved !== "Done") return saved;
    if (!summary) return blank;
    return gaps ? plural(gaps, "gap") : "Done";
  };
  const setupRows = sample?.setup.rows ?? [
    ["Company", groupStatus(["Company details", "Tax registrations"])],
    ["Locations", locationStatus()],
    ["Salary rules", groupStatus(["Pay components and salary structure", "PF and ESI rules"])],
    ["First payroll", !payroll ? "Not included" : hasRun === null ? "Not verified" : hasRun ? "Run" : "Not run"],
  ];
  const roles = summary?.role_counts;
  const users = roles ? roles.employees + roles.managers + roles.hr + roles.payroll + roles.super_admin : 0;
  const roleParts = [["Employees", roles?.employees, "blue"], ["Managers", roles?.managers, "violet"], ["HR", roles?.hr, "green"],
    ["Payroll", roles?.payroll, "gold"], ["Super Admin", roles?.super_admin, "navy"]] as const;
  const figures = summary?.figures;
  const statutory = figures?.statutory ?? [];
  const covered = statutory.length ? statutory.reduce((sum, row) => sum + row.percent, 0) / statutory.length : null;

  return <section className="adm" aria-label="Admin dashboard">
    <nav className="adm-subnav" aria-label="Admin pages">
      <button type="button" aria-current={activeTab === "dashboard" ? "page" : undefined} onClick={() => setActiveTab("dashboard")}>Admin dashboard</button>
      <button type="button" aria-current={activeTab === "users-roles" ? "page" : undefined} onClick={() => setActiveTab("users-roles")}>Users and roles</button>
      <Link href="/company-setup">Company setup</Link>
      <Link href="/locations?setupReturn=locations&create=1">Locations</Link>
      <button type="button" aria-current={activeTab === "workflows" ? "page" : undefined} onClick={() => setActiveTab("workflows")}>Workflows</button>
      <Link href="/settings/more">Settings</Link>
    </nav>
    <div className="adm-body">
    {activeTab === "users-roles"
      ? <TeamUsersPage />
      : activeTab === "workflows"
      ? <ApprovalWorkflowsPage embedded />
      : <>
      <header className="adm-heading">
        <div><h1>Admin dashboard</h1><p>Company health at a glance. Fix the items below before the next payroll run.</p></div>
        <div className="adm-actions">
          <button type="button" className="adm-button" onClick={() => setActiveTab("users-roles")}>Invite user</button>
          <Link href="/go-live-check" className="adm-button is-primary">Open go-live checklist</Link>
        </div>
      </header>

      <div className="adm-metrics">
        <Metric tone="blue" label="Active users" value={subscription.active_users.toLocaleString("en-IN")}
          note={subscription.user_limit === null ? "no user limit on your plan" : `of ${subscription.user_limit.toLocaleString("en-IN")} on your plan`}>{figures && <Sparkline values={figures.trends.users} />}</Metric>
        <Metric tone="green" label="Setup complete" value={ready ? `${percent}%` : "…"}
          note={!ready ? "checking saved setup" : !left ? "ready for payroll" : `${plural(left, "step")} left before payroll`}>{figures?.trends.setup ? <Sparkline values={figures.trends.setup} /> : ready && <Share percent={percent} />}</Metric>
        <Metric tone="red" label="Compliance gaps" value={!payroll ? "—" : gaps === null ? blank : String(gaps)}
          note={payroll ? "statutory numbers missing" : "payroll is not enabled"}>{figures?.trends.gaps ? <Sparkline values={figures.trends.gaps} /> : payroll && covered !== null && <Share percent={100 - covered} />}</Metric>
        <Metric tone="gold" label="Pending invites" value={summary ? String(summary.invites.count) : blank}
          note={summary?.invites.count ? inviteRoles(summary.invites.roles) : "none waiting"}>{figures && <Sparkline values={figures.trends.invites} />}</Metric>
        <Metric tone="purple" label="Approvals stuck" value={summary ? String(summary.no_approver.requests) : blank} note="no approver set">{figures && <Sparkline values={figures.trends.stuck} />}</Metric>
      </div>

      <div className={`adm-row${figures ? " is-top" : ""}`}>
        {figures && <HeadcountPanel figures={figures} />}
        <Panel id="roles" title="Users by role" action={<button type="button" onClick={() => setActiveTab("users-roles")}>Manage</button>}>
          <div className="adm-split">
            <Donut label={`${users} users by role`} centre={summary ? users.toLocaleString("en-IN") : blank} note={users === 1 ? "user" : "users"}
              parts={roleParts.map(([name, value, tone]) => ({ name, value: value ?? 0, tone }))} />
            <dl>{roleParts.map(([label, value, tone]) => <div key={label}><dt><i className={`is-${tone}`} />{label}</dt><dd>{value ?? blank}</dd></div>)}</dl>
          </div>
        </Panel>
        <Panel id="setup" title="Setup and go-live" action={<Link href="/go-live-check">Checklist</Link>}>
          <div className="adm-split">
            <Donut label={`${percent}% of setup complete`} centre={ready ? `${percent}%` : "…"}
              parts={[{ name: "Complete, %", value: percent, tone: "green" }, { name: "Left, %", value: 100 - percent, tone: "track" }]} />
            <dl>{setupRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className={settled(value!)}>{value}</dd></div>)}</dl>
          </div>
        </Panel>
      </div>

      <div className={`adm-row${figures ? " is-work" : ""}`}>
        <Panel id="attention" title="Needs your attention" action={rows.length > 0 && <b>{plural(rows.length, "item")}</b>}>
          {rows.length > 0 && <div className="adm-table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Area</th><th>What is wrong</th><th>Affects</th><th>Action</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.item}>
                <td title={row.item}>{row.item}</td><td>{row.area}</td><td title={row.problem}>{row.problem}</td>
                <td>{row.affects}</td><td><Link href={row.href} aria-label={`${row.action}: ${row.item}`}>{row.action}</Link></td>
              </tr>)}</tbody>
            </table>
          </div>}
          {failed ? <p className="adm-empty" role="alert">These records could not be loaded. <button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></p>
            : !summary ? <p className="adm-empty">Checking saved records…</p>
              : !rows.length && <p className="adm-empty">Nothing needs your attention.</p>}
        </Panel>
        {figures && <PendingPanel pending={figures.pending} modules={modules} axis={figures.axes?.pending} />}
      </div>

      {figures && <div className={`adm-row${modules.includes("attendance") && payroll ? " is-people" : ""}`}>
        {modules.includes("attendance") && <AttendancePanel data={figures.attendance} axis={figures.axes?.attendance} />}
        {payroll && <PayrollPanel data={figures.payroll} axis={figures.axes?.payroll} />}
        <StatutoryPanel data={figures.statutory} note={figures.statutory_note} />
      </div>}

      <div className={`adm-row${figures ? " is-account" : ""}`}>
        <PlanPanel subscription={subscription} latest={latest} storage={figures?.storage_bytes ?? null} storageLimit={figures?.storage_limit_bytes} />
        {figures && <><ActivityPanel data={figures.activity} action={<button type="button" onClick={() => setActiveTab("users-roles")}>Audit log</button>} /><UpcomingPanel data={figures.upcoming} subscription={subscription} /></>}
      </div>
    </>}
    </div>
  </section>;
}
