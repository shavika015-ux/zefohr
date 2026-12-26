import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Page } from "./owner-admin-shell";
import { Badge, Card, Note, Rows, Split, Stat, Table, Tabs, formatDate, money, statusTone, useLoad, words } from "./ui";

type Overview = {
  companies: number; provisioning: number; suspended: number; active_trials: number; past_due: number;
  payments_pending: number; failed_provisioning_jobs: number; jobs_in_progress: number; failed_outbox_events: number;
};
export type Organisation = {
  id: string; name: string; slug: string; status: string; created_at: string;
  plan_code: string | null; plan_name: string | null; subscription_status: string | null;
  user_count?: number; owner_name?: string | null; trial_ends_at?: string | null; current_period_end?: string | null;
  modules: { code: string; name: string; enabled: boolean; depends_on: string[] }[];
};
type Payments = {
  items: { id: string; company_name: string | null; total_minor: string; currency: string; method: string | null; status: string; created_at: string }[];
  months: { month: string; total_minor: string }[];
  collected_this_month_minor: string;
};
type Audit = { items: { id: string; created_at: string; action: string; actor_name: string | null; company_name: string | null }[] };
type StatutoryRuleSet = {
  id: string; rule_code: string; jurisdiction_type: string; state_code: string | null;
  zone_code: string | null; version: number; status: string; effective_from: string;
};
type DashboardMetrics = {
  generated_at: string;
  revenue: {
    recurring_by_currency: { currency: string; mrr_minor: number | string; annual_run_rate_minor: number | string; active_paid_companies: number; active_companies: number }[];
    overdue_subscriptions: number;
  };
  trials: {
    active: number; ending_in_7_days: number; new_companies_this_month: number;
    conversion_90d: { eligible_trials: number; converted_trials: number; rate_basis_points: number | null };
  };
  employees: { active: number; tracked_companies: number; ready_databases: number; checked_databases: number; failed_databases: number };
  payroll: {
    eligible_companies: number; tracked_companies: number; runs_this_month: number; completed_this_month: number;
    companies_with_run: number; not_yet_run: number;
    months: { month: string; total: number; completed: number; companies_with_run: number }[];
    checked_databases: number; failed_databases: number;
  };
  setup: {
    stages: { key: string; label: string; count: number }[];
    tracked_companies: number; ready_databases: number; checked_databases: number; failed_databases: number;
  };
  trial_tenants: {
    id: string; name: string; plan_name: string | null; trial_ends_at: string | null; days_remaining: number | null;
    employee_count: number | null; validated_steps: number | null; setup_step_count: number;
  }[];
  health: {
    telemetry_status: "ready" | "schema_required";
    uptime_percent: number | null; uptime_tracked_days: number; api_p95_ms: number | null;
    failed_jobs_today: number; queue_depth: number;
    services: {
      service: string; status: string; uptime_percent: number | null; response_ms: number | null;
      last_incident: { started_at: string; resolved_at: string | null } | null;
    }[];
    incidents: { service_code: string; started_at: string; resolved_at: string | null; error_code: string }[];
  };
};
type Tab = "overview" | "revenue" | "trials" | "health";

function monthLabel(value: string) {
  const date = new Date(`${value}-01T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", { month: "short" }).format(date);
}
function number(value: number | string | null | undefined) {
  return value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" : Number(value).toLocaleString("en-IN");
}
function needsAttention(item: Organisation) {
  if (item.status === "suspended") return "Company is suspended";
  if (item.subscription_status === "past_due") return "Payment is past due";
  if (item.status === "provisioning") return "Setup is still in progress";
  return "";
}
function isHealthy(status: string) {
  return ["healthy", "ok", "up", "operational", "success"].includes(status.toLowerCase());
}
function healthTone(status: string): "good" | "warn" | "bad" | "info" {
  const value = status.toLowerCase();
  if (isHealthy(value)) return "good";
  if (["degraded", "slow"].includes(value)) return "warn";
  if (["starting", "unknown", "collecting"].includes(value)) return "info";
  return "bad";
}

export function OwnerAdminOverview() {
  const [tab, setTab] = useState<Tab>("overview");
  const overview = useLoad<Overview>("/platform-admin/owner-admin/overview");
  const companies = useLoad<{ items: Organisation[] }>("/platform-admin/organisations");
  const payments = useLoad<Payments>("/platform-admin/owner-admin/payments");
  const audit = useLoad<Audit>("/platform-admin/owner-admin/audit-log?limit=6");
  const ruleSets = useLoad<{ items: StatutoryRuleSet[] }>("/platform-admin/owner-admin/statutory-rule-sets");
  const metrics = useLoad<DashboardMetrics>("/platform-admin/owner-admin/dashboard-metrics");
  const data = overview.data;
  const metric = metrics.data;
  const items = companies.data?.items ?? [];
  const attention = items.filter((item) => needsAttention(item));
  const months = payments.data?.months ?? [];
  const history = metric?.payroll.months ?? [];
  const highestPayroll = Math.max(1, ...history.map((month) => month.total));
  const highestRevenue = Math.max(1, ...months.map((month) => Number(month.total_minor)));
  const paid = payments.data?.items ?? [];
  const reviewRules = (ruleSets.data?.items ?? []).filter((rule) => rule.status === "pending_approval");
  const statusCounts = items.reduce<Record<string, number>>((counts, item) => {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
    return counts;
  }, {});
  const statusTotal = Object.values(statusCounts).reduce((total, count) => total + count, 0);
  const error = overview.error || companies.error || payments.error || audit.error || ruleSets.error || metrics.error;
  const currencies = metric?.revenue.recurring_by_currency ?? [];
  const inrRecurring = currencies.find((entry) => entry.currency === "INR");
  const generated = metric?.generated_at ? formatDate(metric.generated_at, true) : "";
  const payrollMonthTotal = history.reduce((total, month) => total + month.total, 0);
  const payrollCompletedTotal = history.reduce((total, month) => total + month.completed, 0);
  const setupMaximum = Math.max(1, ...(metric?.setup.stages.map((stage) => stage.count) ?? []));
  const uptimeFoot = metric
    ? metric.health.telemetry_status === "schema_required"
      ? "Health data starts after schema setup"
      : metric.health.uptime_percent === null
      ? metric.health.uptime_tracked_days > 0 ? `Collecting · ${number(metric.health.uptime_tracked_days)} tracked days` : "Waiting for first probe"
      : `${number(metric.health.uptime_tracked_days)} tracked days`
    : "Loading telemetry";
  const p95Foot = metric?.health.api_p95_ms === null
    ? metric ? metric.health.telemetry_status === "schema_required" ? "Health data starts after schema setup" : "Waiting for first probe" : "Loading telemetry"
    : "Observed API response time";
  const conversion = metric?.trials.conversion_90d.rate_basis_points;
  const conversionLabel = conversion === null || conversion === undefined ? "—" : `${(conversion / 100).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  const setupStages = useMemo(() => metric?.setup.stages ?? [], [metric?.setup.stages]);
  const coverageNote = metric && (metric.employees.failed_databases > 0 || metric.payroll.failed_databases > 0 || metric.setup.failed_databases > 0)
    ? `Some tenant databases could not be read: employees ${number(metric.employees.failed_databases)} failed, payroll ${number(metric.payroll.failed_databases)} failed, setup ${number(metric.setup.failed_databases)} failed.`
    : "";
  const retryLoads = () => {
    overview.reload();
    companies.reload();
    payments.reload();
    audit.reload();
    ruleSets.reload();
    metrics.reload();
  };

  const paymentTable = <Card title="Recent payments" subtitle="Recorded transactions">
    <Table head={["Company", "Amount", "Method", "Status"]} loading={payments.loading} empty={!paid.length && "No payments recorded yet."}>
      {paid.map((payment) => <tr key={payment.id}>
        <td><strong>{payment.company_name ?? "Signup in progress"}</strong></td>
        <td>{money(payment.total_minor, payment.currency)}</td>
        <td>{payment.method ? words(payment.method) : "—"}</td>
        <td><Badge tone={statusTone(payment.status)}>{words(payment.status)}</Badge></td>
      </tr>)}
    </Table>
  </Card>;

  return <Page title="Dashboard" crumb="Live platform records">
    {error && <Note tone="bad"><span>{error}</span> <button className="oa-link oa-retry" type="button" onClick={retryLoads}>Retry dashboard loads</button></Note>}
    <Tabs<Tab> label="Dashboard views" value={tab} onChange={setTab} items={[
      { value: "overview", label: "Overview" }, { value: "revenue", label: "Revenue and billing" },
      { value: "trials", label: "Trials and tenants" }, { value: "health", label: "System health" },
    ]} />
    {metric && <p className="oa-metrics-stamp">Metrics snapshot · {generated}</p>}
    {coverageNote && <Note tone="warn">{coverageNote}</Note>}

    {tab === "overview" && <>
      <div className="oa-stats">
        <Stat label="Companies" value={number(data?.companies)} foot={data ? `${number(data.provisioning)} in setup · ${number(data.suspended)} suspended` : "Loading live records"} />
        <Stat label="Employees on platform" value={number(metric?.employees.active)} foot={metric ? `${number(metric.employees.tracked_companies)} companies tracked · ${number(metric.employees.ready_databases)} of ${number(metric.employees.checked_databases)} databases ready · ${number(metric.employees.failed_databases)} failed` : "Loading live metrics"} />
        <Stat label="Payroll runs this month" value={metric ? `${number(metric.payroll.completed_this_month)} / ${number(metric.payroll.runs_this_month)}` : "—"} foot={metric ? `${number(metric.payroll.not_yet_run)} of ${number(metric.payroll.eligible_companies)} eligible companies not yet run` : "Loading live metrics"} />
        <Stat label="Rules needing review" value={ruleSets.loading ? "…" : number(reviewRules.length)} foot="Pending approval rule sets" tone={reviewRules.length ? "warn" : undefined} />
        <Stat label="Monthly recurring revenue" value={inrRecurring ? money(inrRecurring.mrr_minor) : "—"} foot={inrRecurring ? `${number(inrRecurring.active_paid_companies)} paid companies · INR` : "No INR recurring revenue reported"} />
        <Stat label="Annual run rate" value={inrRecurring ? money(inrRecurring.annual_run_rate_minor) : "—"} foot={inrRecurring ? "Based on current INR recurring revenue" : "No INR run rate reported"} />
        <Stat label="Payments pending" value={number(data?.payments_pending)} foot="Created or pending" tone={data?.payments_pending ? "warn" : undefined} />
        <Stat label="Active trials" value={number(metric?.trials.active)} foot="Live trial subscriptions" />
      </div>
      <div className="oa-overview-grid">
        <Card title="Payroll runs completed" subtitle="Monthly platform totals">
          {history.length ? <>
            <div className="oa-chart-meta"><span>{number(payrollCompletedTotal)} completed</span><span>{number(payrollMonthTotal)} total runs · {number(metric?.payroll.tracked_companies)} companies tracked · {number(metric?.payroll.checked_databases)} databases checked · {number(metric?.payroll.failed_databases)} failed</span></div>
            <div className="oa-bars oa-payroll-bars" aria-label="Payroll run history by month">
              {history.map((month) => <div className="oa-bar" key={month.month} title={`${month.completed} completed of ${month.total}`}>
                <span>{number(month.completed)}</span>
                <i style={{ height: `${Math.max(3, month.completed / highestPayroll * 98)}px` }} />
                <span>{monthLabel(month.month)}</span>
              </div>)}
            </div>
          </> : <p className="oa-empty" role={metrics.loading ? "status" : undefined}>{metrics.loading ? "Loading payroll history…" : "No payroll history reported."}</p>}
        </Card>
        <Card title="Platform health" subtitle="Operational queues and telemetry">
          <div className="oa-card-body"><Rows items={[
            ["Setup jobs in progress", number(data?.jobs_in_progress)],
            ["Failed setup jobs, 24h", number(data?.failed_provisioning_jobs)],
            ["Failed outbox events, 24h", number(data?.failed_outbox_events)],
            ["API uptime", metric?.health.uptime_percent === null ? "Collecting" : metric ? `${number(metric.health.uptime_percent)}%` : "—"],
            ["API p95", metric?.health.api_p95_ms === null ? "Waiting for first probe" : metric ? `${number(metric.health.api_p95_ms)} ms` : "—"],
            ["Incidents", number(metric?.health.incidents.length)],
          ]} /></div>
        </Card>
        <Card title="Companies needing attention" action={<Link className="oa-link" href="/owner-admin/tenants">View all tenants</Link>}>
          <Table head={["Company", "Plan", "Issue"]} loading={companies.loading} empty={!attention.length && "No companies currently need attention."}>
            {attention.slice(0, 6).map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.plan_name ?? "—"}</td><td>{needsAttention(item)}</td></tr>)}
          </Table>
        </Card>
        <Card title="Statutory rule reviews" subtitle="Only rule sets awaiting approval" action={<Link className="oa-link" href="/owner-admin/statutory-rules">Review rules</Link>}>
          <Table head={["Rule set", "Scope", "Version"]} loading={ruleSets.loading} empty={!reviewRules.length && "No rule sets are pending approval."}>
            {reviewRules.slice(0, 5).map((rule) => <tr key={rule.id}>
              <td><strong>{words(rule.rule_code)}</strong></td>
              <td>{rule.state_code || words(rule.jurisdiction_type)}{rule.zone_code ? ` · ${rule.zone_code}` : ""}</td>
              <td>v{rule.version}</td>
            </tr>)}
          </Table>
        </Card>
        <Card title="Recent changes" action={<Link className="oa-link" href="/owner-admin/audit-log">Audit log</Link>}>
          <Table head={["When", "Who", "Change"]} loading={audit.loading} empty={!audit.data?.items.length && "No changes recorded yet."}>
            {audit.data?.items.map((item) => <tr key={item.id}><td>{formatDate(item.created_at, true)}</td><td>{item.actor_name ?? "System"}</td><td>{words(item.action)}</td></tr>)}
          </Table>
        </Card>
        <div className="oa-overview-side">
          <Card title="Recent payments" subtitle="Latest recorded activity">
            <Table head={["Company", "Amount", "Status"]} loading={payments.loading} empty={!paid.length && "No payments recorded yet."}>
              {paid.slice(0, 5).map((payment) => <tr key={payment.id}>
                <td><strong>{payment.company_name ?? "Signup in progress"}</strong></td>
                <td>{money(payment.total_minor, payment.currency)}</td>
                <td><Badge tone={statusTone(payment.status)}>{words(payment.status)}</Badge></td>
              </tr>)}
            </Table>
          </Card>
          <Card title="Trials ending soon" subtitle="Next seven days">
            <div className="oa-card-body">
              {metrics.loading ? <p role="status">Loading live metrics…</p> : metric?.trial_tenants.some((tenant) => tenant.days_remaining !== null && tenant.days_remaining <= 7)
                ? <Rows items={metric.trial_tenants.filter((tenant) => tenant.days_remaining !== null && tenant.days_remaining <= 7).slice(0, 5).map((tenant) => [
                  tenant.name, `${number(tenant.days_remaining)} ${tenant.days_remaining === 1 ? "day" : "days"}`,
                ])} />
                : <p className="oa-muted-copy">No trial tenants ending soon.</p>}
            </div>
          </Card>
          <Card title="Company status" subtitle="Counts from current tenant records">
            <div className="oa-status-breakdown">
              {companies.loading ? <p role="status">Loading live records…</p> : statusTotal ? Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([status, count]) =>
                <div className="oa-status-row" key={status}>
                  <div><span>{words(status)}</span><strong>{number(count)}</strong></div>
                  <i><b style={{ width: `${Math.max(3, count / statusTotal * 100)}%` }} /></i>
                </div>
              ) : <p className="oa-muted-copy">No tenant status records available.</p>}
            </div>
          </Card>
          <Card title="Companies by setup stage" subtitle={metric ? `${number(metric.setup.tracked_companies)} tracked · ${number(metric.setup.ready_databases)} ready databases` : "Live setup counts"}>
            <div className="oa-stage-list">
              {metrics.loading ? <p role="status">Loading setup stages…</p> : setupStages.length ? setupStages.map((stage) =>
                <div className="oa-stage-row" key={stage.key}>
                  <span>{stage.label}</span><i><b style={{ width: `${Math.max(2, stage.count / setupMaximum * 100)}%` }} /></i><strong>{number(stage.count)}</strong>
                </div>
              ) : <p className="oa-muted-copy">No setup stage counts reported.</p>}
            </div>
          </Card>
        </div>
      </div>
    </>}

    {tab === "revenue" && <>
      <div className="oa-stats">
        <Stat label="Monthly recurring revenue" value={inrRecurring ? money(inrRecurring.mrr_minor) : "—"} foot={inrRecurring ? `${number(inrRecurring.active_paid_companies)} active paid companies · INR` : "No INR recurring revenue reported"} />
        <Stat label="Annual run rate" value={inrRecurring ? money(inrRecurring.annual_run_rate_minor) : "—"} foot="Current recurring revenue annualised" />
        <Stat label="Collected this month" value={payments.data ? money(payments.data.collected_this_month_minor) : "—"} foot="Successful payments recorded" />
        <Stat label="Past-due subscriptions" value={number(metric?.revenue.overdue_subscriptions)} foot="Live subscription count" tone={metric?.revenue.overdue_subscriptions ? "warn" : undefined} />
      </div>
      {currencies.length > 0 && <Card title="Recurring revenue by currency" subtitle="Live subscription aggregates">
        <div className="oa-currency-grid">{currencies.map((entry) => <article className="oa-currency-row" key={entry.currency}>
          <strong>{entry.currency}</strong><span>MRR <b>{money(entry.mrr_minor, entry.currency)}</b></span>
          <span>Annual run rate <b>{money(entry.annual_run_rate_minor, entry.currency)}</b></span>
          <span>Paid companies <b>{number(entry.active_paid_companies)} / {number(entry.active_companies)}</b></span>
        </article>)}</div>
      </Card>}
      <Split side={paymentTable}>
        <Card title="Revenue by month" subtitle="Successful INR payments · rolling 12 months">
          {payments.loading ? <p className="oa-empty" role="status">Loading payment history…</p> : months.length ? <div className="oa-bars oa-revenue-bars">
            {months.map((month) => <div className="oa-bar" key={month.month} title={`${money(month.total_minor)} collected`}>
              <span>{money(month.total_minor)}</span>
              <i style={{ height: `${Math.max(3, Number(month.total_minor) / highestRevenue * 110)}px` }} />
              <span>{monthLabel(month.month)}</span>
            </div>)}
          </div> : <p className="oa-empty">No monthly payment history reported.</p>}
        </Card>
      </Split>
    </>}

    {tab === "trials" && <>
      <div className="oa-stats">
        <Stat label="Active trials" value={number(metric?.trials.active)} foot="Current trial subscriptions" />
        <Stat label="Ending in 7 days" value={number(metric?.trials.ending_in_7_days)} foot="Live trial end dates" tone={metric?.trials.ending_in_7_days ? "warn" : undefined} />
        <Stat label="Trial to paid" value={conversionLabel} foot={metric ? `${number(metric.trials.conversion_90d.converted_trials)} of ${number(metric.trials.conversion_90d.eligible_trials)} eligible · 90 days` : "Loading live metrics"} />
        <Stat label="New companies this month" value={number(metric?.trials.new_companies_this_month)} foot="Company creation count" />
      </div>
      <div className="oa-trials-grid">
        <Card title="Trials and tenants" subtitle="Active trials with current onboarding progress" foot={<Link className="oa-link" href="/owner-admin/tenants">Open all tenants →</Link>}>
          <Table head={["Company", "Employees", "Setup", "Trial ends", "Plan"]} loading={metrics.loading} empty={!metric?.trial_tenants.length && "No active trial companies."}>
            {metric?.trial_tenants.map((tenant) => <tr key={tenant.id}>
              <td><strong>{tenant.name}</strong></td><td>{tenant.employee_count === null ? "Not counted" : number(tenant.employee_count)}</td>
              <td>{tenant.validated_steps === null ? "Not counted" : `${number(tenant.validated_steps)} / ${number(tenant.setup_step_count)}`}</td>
              <td>{tenant.trial_ends_at ? formatDate(tenant.trial_ends_at) : "No end date"}</td>
              <td><Badge tone="info">{tenant.plan_name ?? "No plan"}</Badge></td>
            </tr>)}
          </Table>
        </Card>
        <Card title="Companies by setup stage" subtitle={metric ? `${number(metric.setup.tracked_companies)} companies tracked · ${number(metric.setup.ready_databases)} of ${number(metric.setup.checked_databases)} databases ready · ${number(metric.setup.failed_databases)} failed` : "Live setup counts"}>
          <div className="oa-stage-list oa-stage-list-roomy">
            {metrics.loading ? <p role="status">Loading setup stages…</p> : setupStages.length ? setupStages.map((stage) =>
              <div className="oa-stage-row" key={stage.key}>
                <span>{stage.label}</span><i><b style={{ width: `${Math.max(2, stage.count / setupMaximum * 100)}%` }} /></i><strong>{number(stage.count)}</strong>
              </div>
            ) : <p className="oa-muted-copy">No setup stage counts reported.</p>}
          </div>
        </Card>
      </div>
    </>}

    {tab === "health" && <>
      <div className="oa-stats">
        <Stat label="Observed uptime" value={metric?.health.uptime_percent === null ? "Collecting" : metric ? `${number(metric.health.uptime_percent)}%` : "—"} foot={uptimeFoot} />
        <Stat label="API response, p95" value={metric?.health.api_p95_ms === null ? "Collecting" : metric ? `${number(metric.health.api_p95_ms)} ms` : "—"} foot={p95Foot} />
        <Stat label="Failed jobs today" value={number(metric?.health.failed_jobs_today)} foot="Reported today" tone={metric?.health.failed_jobs_today ? "bad" : undefined} />
        <Stat label="Queue depth" value={number(metric?.health.queue_depth)} foot="Current queued work" />
      </div>
      {metric && (metric.health.telemetry_status === "schema_required" || metric.health.uptime_percent === null || metric.health.api_p95_ms === null) && <Note tone="info">
        {metric.health.telemetry_status === "schema_required"
          ? "Health telemetry tables are waiting for the schema migration. Uptime and response history will start after it is applied; no earlier history is inferred."
          : metric.health.uptime_percent === null
          ? metric.health.uptime_tracked_days > 0
            ? `Uptime telemetry is collecting. The observed window currently covers ${number(metric.health.uptime_tracked_days)} tracked days; prior days are not represented.`
            : "Waiting for first probe. Uptime history will appear after telemetry samples are recorded."
          : `Uptime is based on ${number(metric.health.uptime_tracked_days)} tracked days; the previous 30 days are not implied.`}
        {metric.health.api_p95_ms === null ? " API response p95 is waiting for its first probe." : ""}
      </Note>}
      <div className="oa-health-grid">
        <Card title="Services" subtitle="Latest recorded health checks">
          <Table head={["Service", "Status", "Uptime", "Last incident"]} loading={metrics.loading} empty={!metric?.health.services.length && "No service probes have been recorded."}>
            {metric?.health.services.map((service) => <tr key={service.service}>
              <td><strong>{words(service.service)}</strong></td>
              <td><Badge tone={healthTone(service.status)}>{words(service.status)}</Badge></td>
              <td>{service.uptime_percent === null ? "Collecting" : `${number(service.uptime_percent)}%`}</td>
              <td>{service.last_incident ? <>
                {formatDate(service.last_incident.started_at, true)}
                {!service.last_incident.resolved_at && <Badge tone="warn">Open</Badge>}
              </> : "None recorded"}</td>
            </tr>)}
          </Table>
        </Card>
        <Card title="Incidents" subtitle="Recorded service incidents">
          <Table head={["Service", "Started", "Resolved", "Code"]} loading={metrics.loading} empty={!metric?.health.incidents.length && "No incidents recorded."}>
            {metric?.health.incidents.map((incident, index) => <tr key={`${incident.service_code}-${incident.started_at}-${index}`}>
              <td><strong>{words(incident.service_code)}</strong></td>
              <td>{formatDate(incident.started_at, true)}</td>
              <td>{incident.resolved_at ? formatDate(incident.resolved_at, true) : <Badge tone="warn">Open</Badge>}</td>
              <td>{words(incident.error_code)}</td>
            </tr>)}
          </Table>
        </Card>
      </div>
    </>}
  </Page>;
}
