import { useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarDays, Check, ShieldCheck, UsersRound } from "lucide-react";
import { Link } from "wouter";
import { Badge, EmptyState, moduleDetails } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";
import { formatDate, formatMoney, type Payment, type Subscription, type User } from "../lib/types";
import { DashboardInsights } from "../modules/core/components/dashboard-insights";
import "../modules/core/components/dashboard-insights.css";
import { AdminDashboard } from "../modules/core/components/admin-dashboard";

export function Overview({ subscription: s, latest, user }: {
  subscription: Subscription; latest: Payment | undefined; user: User;
}) {
  const [section, setSection] = useState("people");
  const hasDashboard = s.modules.includes("hrms_core") && user.permissionCodes?.includes("hrms.employees.view");
  // The workspace owner acting as Super Admin gets the company-health dashboard only.
  const isSuperAdmin = user.role === "owner" && ["owner", "super_admin", undefined].includes(user.activeRoleCode ?? undefined);
  if (hasDashboard && isSuperAdmin) return <AdminDashboard user={user} subscription={s} latest={latest} />;
  const hero = <section className="workspace-hero">
    <div className="hero-circles" aria-hidden="true" />
    <div className="hero-body">
      <div>
        <div className="hero-topline">
          <span className="hero-status">Subscription {s.status.replace(/_/g, " ")}</span>
          <Link href="/subscription" className="primary-button hero-manage-button">Manage subscription <ArrowRight size={15} /></Link>
        </div>
        {hasDashboard
          ? <h1>Admin dashboard</h1>
          : <h2>{user.workspaceName || "Your ZefoHR workspace"}</h2>}
        <p>{hasDashboard
          ? `Live people operations for ${user.workspaceName || "your workspace"} · ${new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date())}`
          : "Your HRMS workspace and initial company record"}</p>
        <div className="hero-facts">
          <span className="hero-trial-fact">{s.status === "trial" && s.days_remaining !== null ? `Trial · ${s.days_remaining} days left` : `Plan · ${s.plan.name}`}</span>
          <span><Check size={14} />{s.modules.length} modules included</span>
          <span><CalendarDays size={14} />Ends {formatDate(s.end_date)}</span>
          {s.user_limit !== null && <span><UsersRound size={14} />Seats {s.active_users} / {s.user_limit}</span>}
        </div>
        {user.workspaceName && <div className="overview-draft-disclosure" role="region" aria-label="Workspace and company identity"><ShieldCheck size={14} /><span>The company record is a draft using the signup name only. Legal, tax, payroll and statutory details remain blank until your team verifies them.</span>{user.permissionCodes?.includes("hrms.masters.view") && <Link href="/getting-started">Continue setup <ArrowRight size={13} /></Link>}<Link href="/settings/account">Review company <ArrowRight size={13} /></Link></div>}
      </div>
    </div>
  </section>;
  return <>
    {!hasDashboard && <PageHeading title={`Welcome, ${user.fullName.split(" ")[0]}`} description="Your people operations, in one clear view." />}
    {s.over_limit_by > 0 && <div className="warning-banner"><UsersRound size={18} />Your workspace is over its user limit by {s.over_limit_by}. Existing users remain, but new additions are blocked.</div>}
    {hasDashboard
      ? <DashboardInsights user={user} modules={s.modules} section={section} onSectionChange={setSection} hero={hero} subscription={s} latest={latest} />
      : <div className="overview-feature-row">{hero}</div>}
    {(!hasDashboard || section === "modules") && <section className="section-block">
      <div className="section-heading"><div><h2>Your modules</h2><p>Included in your current subscription</p></div><Link href="/subscription" className="text-link">View plan <ArrowRight size={14} /></Link></div>
      {s.modules.length === 0 ? <EmptyState title="No modules enabled">Contact your workspace administrator to configure your modules.</EmptyState>
        : <div className="module-grid">{s.modules.map((code) => {
          const item = moduleDetails(code); const Icon = item.icon;
          const target = code === "hrms_core" ? "/employees" : code === "attendance" ? "/attendance" : code === "leave" ? "/leave" : code === "recruitment" ? "/recruitment" : code === "payroll" ? "/payroll" : "/subscription";
           return <Link key={code} href={target} className="module-card"><span className={`module-icon ${item.tone}`}><Icon size={20} strokeWidth={1.8} /></span><div><div className="module-title"><h3>{item.name}</h3><span className="included-badge">Included</span></div><p>{item.detail}</p><span className="module-foot">{code==="hrms_core"?"Open employee directory":`Open ${item.name.toLowerCase()}`} <ArrowRight size={14} /></span></div></Link>;
        })}</div>}
    </section>}
    {(!hasDashboard || section === "modules") && <div className="summary-grid">
      <section className="panel">
        <div className="section-heading"><div><h2>Subscription at a glance</h2><p>A little more detail, without the digging.</p></div><Link href="/subscription" className="icon-button" aria-label="Subscription details"><ArrowUpRight size={17} /></Link></div>
        <dl className="glance-grid"><div><dt>Plan</dt><dd>{s.plan.name}</dd></div><div><dt>Period end</dt><dd>{formatDate(s.end_date)}</dd></div><div><dt>Users</dt><dd>{s.user_limit === null ? `${s.active_users} active · Limit not configured` : `${s.active_users} of ${s.user_limit}`}</dd></div></dl>
      </section>
      <section className="panel">
        <div className="section-heading"><div><h2>Latest payment</h2><p>Most recent recorded transaction</p></div>{latest && <Badge status={latest.status} />}</div>
        {latest ? <div className="latest-payment"><div><strong>{formatMoney(latest.total_minor, latest.currency)}</strong><p>{formatDate(latest.date)} · {latest.payment_id}</p>{latest.test_mode && <span className="test-label">TEST MODE — payment simulation</span>}</div><Link href="/payments" className="text-link">All payments <ArrowRight size={13} /></Link></div>
          : <EmptyState title="No payments yet">Trial plans don’t require a payment.</EmptyState>}
      </section>
    </div>}
  </>;
}
