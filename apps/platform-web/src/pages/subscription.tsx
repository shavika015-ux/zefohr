import { ArrowRight, CalendarDays, Check, UsersRound } from "lucide-react";
import { Link } from "wouter";
import { Badge, moduleDetails } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";
import { formatDate, type Subscription } from "../lib/types";

export function SubscriptionPage({ subscription: s }: { subscription: Subscription }) {
  const usage = s.user_limit === null ? null : Math.min(100, s.active_users / Math.max(1, s.user_limit) * 100);
  return <>
    <PageHeading title="Subscription" description="Your plan, modules and renewal details." />
    <section className="plan-panel">
      <div className="plan-header"><div><span className="hero-status">{s.status.replace(/_/g, " ")}</span><h2>{s.plan.name}</h2><p>{s.status === "trial" ? "Trial ends" : "Current period ends"} {formatDate(s.end_date)}</p></div><div><strong className="remaining-days">{s.days_remaining ?? "—"}</strong><span className="days-label">days remaining</span></div></div>
      <div className="plan-content"><div className="section-heading"><div><h2>Included modules</h2><p>Your current plan entitlements</p></div><span className="muted">{s.modules.length} modules</span></div>
        <div className="module-list">{s.modules.map((code) => {
          const item = moduleDetails(code); const Icon = item.icon;
          return <div key={code} className="module-row"><span className={`module-icon ${item.tone}`}><Icon size={19} /></span><div><h3>{item.name}</h3><p>{item.detail}</p></div><span className="included-badge"><Check size={12} />Included</span></div>;
        })}</div>
        <div className="seat-usage"><div className="section-heading"><h3>User seats</h3><strong>{s.user_limit === null ? `${s.active_users} active · Limit not configured` : `${s.active_users} of ${s.user_limit} used`}</strong></div>{usage !== null && <div className="usage-track" role="progressbar" aria-label="User seat usage" aria-valuenow={s.active_users} aria-valuemin={0} aria-valuemax={Math.max(s.user_limit ?? 0, s.active_users)}><span style={{ width: `${usage}%` }} /></div>}<p>{s.over_limit_by > 0 ? `Over limit by ${s.over_limit_by}. Existing users are retained; new additions are blocked.` : usage !== null && usage >= 80 ? "You’re approaching your user limit." : "Usage is read from your platform subscription."}</p></div>
      </div>
    </section>
    <div className="two-column-cards">
      <section className="info-card"><span className="module-icon cyan"><CalendarDays size={20} /></span><div><h3>Plan dates</h3><p>Started {formatDate(s.started_at)}</p><p>Ends {formatDate(s.end_date)}</p>{s.grace_ends_at && <p>Grace period ends {formatDate(s.grace_ends_at)}</p>}</div></section>
      <section className="info-card"><span className="module-icon blue"><UsersRound size={20} /></span><div><h3>Renewal preference</h3><p>{s.cancel_at_period_end ? "Cancellation at period end" : s.auto_renew ? "Automatic renewal enabled" : "Manual renewal"}</p><p className="muted">Your current status: <Badge status={s.status} /></p></div></section>
    </div>
    <div className="panel plan-actions"><div><h2>Need a different plan?</h2><p>Contact our team to discuss a plan change. No plan or charge is changed by this link.</p></div><a className="primary-button" href={`mailto:support@zefohr.com?subject=${encodeURIComponent(`Plan change request — ${s.plan.name}`)}`}>Request plan change <ArrowRight size={15} /></a></div>
    <Link href="/payments" className="text-link billing-link">View payment history <ArrowRight size={14} /></Link>
  </>;
}
