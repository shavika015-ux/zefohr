import { useEffect, useState } from "react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { formatDate, type Subscription, type User } from "../../../lib/types";
import { buildGettingStartedSteps, buildGoLiveChecks, loadSnapshot, type GoLiveCheck } from "../../../pages/setup-journey";
import { TeamUsersPage } from "../../../pages/team-users";
import { ApprovalWorkflowsPage } from "../pages/approval-workflows";
import "./admin-dashboard.css";

type Office = { name: string; staff: number };
type Summary = {
  role_counts: { super_admin: number; hr: number; payroll: number; managers: number; employees: number };
  invites: { count: number; roles: string[]; oldest_days: number | null };
  locations: number;
  missing_ptrc: Office[];
  missing_esi: Office[];
  missing_calendar: Office[];
  no_approver: { requests: number; staff: number };
  salary_pending: number | null;
};
type Setup = { steps: ReturnType<typeof buildGettingStartedSteps>; checks: GoLiveCheck[] };
type Row = { item: string; area: string; problem: string; affects: string; action: string; href: string };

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
  return rows;
}

function Metric({ tone, label, value, note }: { tone: string; label: string; value: string; note: string }) {
  return <article className={`adm-metric is-${tone}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

type AdminTab = "dashboard" | "users-roles" | "workflows";

export function AdminDashboard({ user, subscription }: { user: User; subscription: Subscription }) {
  const [activeTab, setActiveTab] = useState<AdminTab>("dashboard");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [hasRun, setHasRun] = useState<boolean | null>(null);
  const [reload, setReload] = useState(0);
  const modules = subscription.modules;
  const payroll = modules.includes("payroll");

  useEffect(() => {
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
  const rows = summary ? attentionRows(summary, modules) : [];
  const gaps = summary && payroll ? summary.missing_ptrc.length + summary.missing_esi.length : null;
  const done = setup?.steps.filter((step) => step.status === "done").length ?? 0;
  const total = setup?.steps.length ?? 0;
  const percent = total ? Math.round(done / total * 100) : 0;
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
  const setupRows = [
    ["Company details", groupStatus(["Company details", "Tax registrations"])],
    ["Locations and registrations", locationStatus()],
    ["Salary and statutory", groupStatus(["Pay components and salary structure", "PF and ESI rules"])],
    ["First payroll", !payroll ? "Not included" : hasRun === null ? "Not verified" : hasRun ? "Run" : "Not run"],
  ];
  const roles = summary?.role_counts;
  const renews = subscription.auto_renew && !subscription.cancel_at_period_end;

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
          note={subscription.user_limit === null ? "no user limit on your plan" : `of ${subscription.user_limit.toLocaleString("en-IN")} on your plan`} />
        <Metric tone="green" label="Setup complete" value={setup ? `${percent}%` : "…"}
          note={!setup ? "checking saved setup" : done === total ? "ready for payroll" : `${plural(total - done, "step")} left before payroll`} />
        <Metric tone="red" label="Compliance gaps" value={!payroll ? "—" : gaps === null ? blank : String(gaps)}
          note={payroll ? "statutory numbers missing" : "payroll is not enabled"} />
        <Metric tone="gold" label="Pending invites" value={summary ? String(summary.invites.count) : blank}
          note={summary?.invites.count ? inviteRoles(summary.invites.roles) : "none waiting"} />
        <Metric tone="purple" label="Approvals stuck" value={summary ? String(summary.no_approver.requests) : blank} note="no approver set" />
      </div>

      <div className="adm-grid">
        <section className="adm-card adm-attention" aria-labelledby="adm-attention-title">
          <h2 id="adm-attention-title">Needs your attention</h2>
          <div className="adm-table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Area</th><th>What is wrong</th><th>Affects</th><th>Action</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.item}>
                <td title={row.item}>{row.item}</td><td>{row.area}</td><td title={row.problem}>{row.problem}</td>
                <td>{row.affects}</td><td><Link href={row.href} aria-label={`${row.action}: ${row.item}`}>{row.action}</Link></td>
              </tr>)}</tbody>
            </table>
          </div>
          {failed ? <p className="adm-empty" role="alert">These records could not be loaded. <button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></p>
            : !summary ? <p className="adm-empty">Checking saved records…</p>
              : !rows.length && <p className="adm-empty">Nothing needs your attention.</p>}
        </section>

        <div className="adm-side">
          <section className="adm-card" aria-labelledby="adm-setup-title">
            <h2 id="adm-setup-title">Setup and go-live</h2>
            <div className="adm-progress" role="progressbar" aria-label="Setup steps complete" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={done}><i style={{ width: `${percent}%` }} /></div>
            <dl>{setupRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            <Link href="/go-live-check" className="adm-link">Open go-live checklist</Link>
          </section>
          <section className="adm-card" aria-labelledby="adm-roles-title">
            <h2 id="adm-roles-title">Users by role</h2>
            <dl>{([["Super Admin", roles?.super_admin], ["HR", roles?.hr], ["Payroll", roles?.payroll], ["Managers", roles?.managers], ["Employees", roles?.employees]] as const)
              .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? blank}</dd></div>)}</dl>
          </section>
          <section className="adm-card" aria-labelledby="adm-plan-title">
            <h2 id="adm-plan-title">Plan and billing</h2>
            <dl>
              <div><dt>Plan</dt><dd><Link href="/subscription">{subscription.plan.name}</Link></dd></div>
              <div><dt>Seats used</dt><dd>{subscription.user_limit === null ? subscription.active_users : `${subscription.active_users} / ${subscription.user_limit}`}</dd></div>
              <div><dt>{renews ? "Renews" : "Ends"}</dt><dd>{formatDate(subscription.end_date)}</dd></div>
            </dl>
          </section>
        </div>
      </div>
    </>}
    </div>
  </section>;
}
