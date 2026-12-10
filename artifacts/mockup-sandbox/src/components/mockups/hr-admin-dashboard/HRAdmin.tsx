import { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Check,
  FileText,
  LockKeyhole,
  Plus,
  X,
} from "lucide-react";

const employees = [
  { code: "AZE002", name: "Isha Verma", title: "Lead", dept: "Engineering", initials: "IV", tint: "mint" },
  { code: "AZE001", name: "Aarav Sharma", title: "Lead", dept: "Engineering", initials: "AS", tint: "gold" },
  { code: "AZE005", name: "Meera Reddy", title: "Senior Technical Lead", dept: "Engineering", initials: "MR", tint: "coral" },
  { code: "AZE004", name: "Karthik Iyer", title: "Senior Technical Lead", dept: "Engineering", initials: "KI", tint: "navy" },
  { code: "AZE003", name: "Priya Nair", title: "Senior Technical Lead", dept: "Engineering", initials: "PN", tint: "teal" },
];

const approvals = [
  { initials: "IV", name: "Isha Verma", request: "Leave · 2 days", tint: "mint" },
  { initials: "AS", name: "Aarav Sharma", request: "Attendance regularization", tint: "gold" },
  { initials: "PN", name: "Priya Nair", request: "Leave · 1 day", tint: "coral" },
];

const tabs = ["Action center", "People", "Attendance & leave", "Payroll & hiring"] as const;
type DashboardTab = (typeof tabs)[number];

function Avatar({ initials, tint = "mint" }: { initials: string; tint?: string }) {
  return <span className={`hrd-avatar ${tint}`} aria-hidden="true">{initials}</span>;
}

export function HRAdmin() {
  const [activeTab, setActiveTab] = useState<DashboardTab>("Action center");
  const [toast, setToast] = useState("");

  const previewAction = (message: string) => {
    setToast(`${message} Preview only; no HRMS data was changed.`);
  };

  return (
    <div className="hrd-shell">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Outfit:wght@500;600;700&display=swap');
        .hrd-shell{--hrd-navy:#173b50;--hrd-teal:#397f75;--hrd-coral:#ae634b;--hrd-gold:#d0a34f;--hrd-ink:#213f4d;--hrd-muted:#77898d;--hrd-line:#e3e9e6;min-height:100vh;padding:16px 18px 22px;background:#f6f8f6;color:var(--hrd-ink);font:13px 'DM Sans',sans-serif}
        .hrd-shell *{box-sizing:border-box}.hrd-shell button{font:inherit}.hrd-content{max-width:1260px;margin:0 auto}
        .hrd-hero{position:relative;overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:20px;min-height:98px;padding:20px 23px;border-radius:18px;background:linear-gradient(112deg,#173b50,#123541);color:#fff;box-shadow:0 8px 18px #163b4c1b}
        .hrd-hero:after{position:absolute;content:"";width:210px;height:210px;right:10%;top:-147px;border:1px solid #d8c27e55;border-radius:50%;box-shadow:0 0 0 27px #d8c27e12,0 0 0 54px #d8c27e0b;pointer-events:none}
        .hrd-hero-copy,.hrd-quick-actions{position:relative;z-index:1}.hrd-hero-label{display:block;margin-bottom:5px;color:#d6c890;font-size:9px;font-weight:700;letter-spacing:.13em;text-transform:uppercase}.hrd-hero h1{margin:0;font:700 clamp(22px,2.2vw,30px)/1.15 'Outfit',sans-serif;letter-spacing:-.035em}.hrd-hero p{margin:7px 0 0;color:#c4d2d2;font-size:12px}
        .hrd-quick-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.hrd-quick-actions button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:37px;padding:0 13px;border:1px solid #ffffff40;border-radius:10px;background:#ffffff12;color:#fff;font-size:11px;font-weight:700;cursor:pointer;transition:background .18s,transform .18s}.hrd-quick-actions button:hover{background:#ffffff24;transform:translateY(-1px)}.hrd-quick-actions button.primary{border-color:#b46c50;background:#b46c50}.hrd-quick-actions button.primary:hover{background:#c27a5d}
        .hrd-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:14px 0}.hrd-metric{position:relative;min-height:92px;padding:13px 15px 12px 17px;border:1px solid var(--hrd-line);border-radius:15px;background:#fff;box-shadow:0 5px 12px #203b3610}.hrd-metric:before{position:absolute;left:0;top:12px;bottom:12px;width:3px;border-radius:0 5px 5px 0;background:var(--metric-color,var(--hrd-teal));content:""}.hrd-metric.coral{--metric-color:var(--hrd-coral)}.hrd-metric.teal{--metric-color:var(--hrd-teal)}.hrd-metric.gold{--metric-color:var(--hrd-gold)}.hrd-metric.navy{--metric-color:var(--hrd-navy)}
        .hrd-metric-label{color:#6d8184;font-size:10px;font-weight:600}.hrd-metric-value{display:block;margin-top:3px;color:var(--metric-color,var(--hrd-navy));font:700 25px/1.1 'Outfit',sans-serif;letter-spacing:-.03em}.hrd-metric-value.word{font-size:20px}.hrd-metric-note{display:block;margin-top:4px;color:#89979a;font-size:9px}
        .hrd-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin:0 0 12px;padding:4px;border:1px solid #dce5e1;border-radius:13px;background:#fff}
        .hrd-tab{min-height:37px;padding:7px 10px;border:0;border-radius:9px;background:transparent;color:#64797c;font-size:11px;font-weight:700;cursor:pointer;transition:background .18s,color .18s,box-shadow .18s}.hrd-tab:hover{background:#f1f5f2;color:var(--hrd-navy)}.hrd-tab[aria-selected="true"]{background:var(--hrd-navy);color:white;box-shadow:0 2px 5px #163b4c25}
        .hrd-panel-grid{display:grid;grid-template-columns:1.2fr .92fr;gap:12px}.hrd-panel{min-width:0;min-height:270px;padding:17px 18px;border:1px solid var(--hrd-line);border-radius:16px;background:#fff;box-shadow:0 6px 14px #203b3610}.hrd-panel-title{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:13px}.hrd-panel-title h2{margin:0;color:#294a59;font:700 13px 'Outfit',sans-serif;letter-spacing:-.01em}.hrd-panel-title span{color:#849397;font-size:9px}
        .hrd-request{display:grid;grid-template-columns:32px minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #edf1ee}.hrd-request:last-child{border-bottom:0}.hrd-request-copy{min-width:0}.hrd-request-copy strong{display:block;color:#385664;font-size:11px;font-weight:600}.hrd-request-copy small{display:block;margin-top:3px;color:#839194;font-size:9px}.hrd-request-actions{display:flex;gap:5px}.hrd-request-actions button{min-height:26px;padding:0 9px;border:1px solid #dfe7e3;border-radius:8px;background:#f8faf8;color:#536b71;font-size:9px;font-weight:700;cursor:pointer}.hrd-request-actions button.approve{border-color:var(--hrd-coral);background:var(--hrd-coral);color:white}.hrd-request-actions button:hover{filter:brightness(.96)}
        .hrd-avatar{display:grid;place-items:center;width:31px;height:31px;border-radius:10px;background:#e8f0eb;color:#387d70;font-size:9px;font-weight:700}.hrd-avatar.gold{background:#f3e7c9;color:#a77b30}.hrd-avatar.coral{background:#f3e4dd;color:#a8563f}.hrd-avatar.navy{background:#e5edf0;color:#315b6b}.hrd-avatar.teal{background:#dfeeea;color:#27786b}
        .hrd-alerts{display:grid}.hrd-alert{display:grid;grid-template-columns:10px minmax(0,1fr) auto;align-items:start;gap:9px;padding:9px 0;border-bottom:1px solid #edf1ee}.hrd-alert:last-child{border-bottom:0}.hrd-alert-dot{width:8px;height:8px;margin-top:4px;border-radius:50%;background:var(--hrd-teal)}.hrd-alert.gold .hrd-alert-dot{background:var(--hrd-gold)}.hrd-alert.coral .hrd-alert-dot{background:var(--hrd-coral)}.hrd-alert.navy .hrd-alert-dot{background:var(--hrd-navy)}.hrd-alert-copy strong{display:block;color:#385664;font-size:10px;font-weight:600}.hrd-alert-copy small{display:block;margin-top:3px;color:#879497;font-size:9px;line-height:1.45}.hrd-text-button{display:inline-flex;align-items:center;gap:4px;padding:2px 0;border:0;background:transparent;color:#a55d47;font-size:9px;font-weight:700;white-space:nowrap;cursor:pointer}
        .hrd-people-grid{display:grid;grid-template-columns:1.15fr .9fr;gap:12px}.hrd-employee-list{display:grid}.hrd-employee{display:grid;grid-template-columns:32px minmax(0,1fr) auto;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #edf1ee}.hrd-employee:last-child{border-bottom:0}.hrd-employee-copy strong{display:block;color:#385664;font-size:11px;font-weight:600}.hrd-employee-copy small{display:block;margin-top:3px;color:#849295;font-size:9px}.hrd-code{padding:4px 7px;border-radius:99px;background:#f6f0df;color:#92723b;font:600 9px 'DM Sans',sans-serif}
        .hrd-dept-list{display:grid;gap:15px;margin:17px 0}.hrd-dept-top{display:flex;justify-content:space-between;gap:10px;color:#4f686f;font-size:10px}.hrd-dept-top strong{color:#3a5964;font-weight:700}.hrd-track{height:7px;margin-top:7px;overflow:hidden;border-radius:99px;background:#edf2ef}.hrd-track i{display:block;height:100%;border-radius:inherit;background:var(--hrd-teal)}.hrd-dept:nth-child(2) .hrd-track i{background:var(--hrd-coral)}.hrd-workforce-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:18px}.hrd-workforce-stat{display:grid;place-items:center;gap:4px;padding:11px 7px;border-radius:12px;background:#f1f6f4}.hrd-workforce-stat strong{color:var(--hrd-navy);font:700 18px 'Outfit',sans-serif}.hrd-workforce-stat span{color:#849295;font-size:9px}
        .hrd-attendance-grid{display:grid;grid-template-columns:1.15fr .9fr;gap:12px}.hrd-attendance-content{display:grid;grid-template-columns:100px minmax(0,1fr);align-items:center;gap:15px}.hrd-ring{position:relative;display:grid;place-items:center;width:88px;height:88px;margin:auto;border-radius:50%;background:conic-gradient(var(--hrd-teal) 0 22.2%,#e7efeb 22.2% 100%)}.hrd-ring:after{position:absolute;inset:9px;border-radius:50%;background:#fff;content:""}.hrd-ring-copy{position:relative;z-index:1;display:grid;justify-items:center;gap:1px}.hrd-ring-copy strong{color:#294d5b;font:700 20px 'Outfit',sans-serif}.hrd-ring-copy span{color:#829194;font-size:8px}.hrd-attendance-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}.hrd-attendance-stat{display:grid;place-items:center;gap:4px;min-height:66px;padding:8px 4px;border-radius:11px;background:#f1f6f4;text-align:center}.hrd-attendance-stat strong{color:#294d5b;font:700 15px 'Outfit',sans-serif}.hrd-attendance-stat span{color:#829194;font-size:8px}.hrd-empty{display:grid;place-items:center;align-content:center;min-height:150px;padding:20px;border:1px dashed #dfe8e3;border-radius:13px;text-align:center}.hrd-empty-icon{display:grid;place-items:center;width:34px;height:34px;margin-bottom:8px;border-radius:11px;background:#edf4f0;color:var(--hrd-teal)}.hrd-empty strong{color:#405c66;font:700 12px 'Outfit',sans-serif}.hrd-empty p{margin:5px 0 0;color:#879598;font-size:9px}
        .hrd-payroll-grid{display:grid;grid-template-columns:1.2fr .92fr;gap:12px}.hrd-run-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:2px 0 14px}.hrd-run-heading h2{margin:0;color:#294a59;font:700 13px 'Outfit',sans-serif}.hrd-status{display:inline-flex;align-items:center;gap:5px;padding:5px 9px;border-radius:99px;background:#e6f1eb;color:#4a8066;font-size:9px;font-weight:700}.hrd-payroll-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.hrd-payroll-step{min-height:67px;padding:11px 10px;border:1px solid #e6ece8;border-radius:12px;background:#f8faf8}.hrd-payroll-step.done{border-top:2px solid var(--hrd-teal)}.hrd-payroll-step.review{border-top:2px solid var(--hrd-gold)}.hrd-payroll-step strong{display:block;color:#385664;font-size:10px;font-weight:700}.hrd-payroll-step span{display:block;margin-top:4px;color:#849295;font-size:9px}.hrd-pipeline{display:grid;gap:2px}.hrd-pipeline-row{display:flex;align-items:center;justify-content:space-between;padding:11px 0;border-bottom:1px solid #edf1ee;color:#546c72;font-size:10px}.hrd-pipeline-row:last-child{border:0}.hrd-pipeline-row strong{color:#3c5964;font-weight:700}.hrd-pipeline-bar{height:7px;margin-top:-3px;margin-bottom:4px;overflow:hidden;border-radius:99px;background:#edf3ef}.hrd-pipeline-bar i{display:block;width:5px;height:100%;border-radius:inherit;background:var(--hrd-teal)}.hrd-pipeline-row:nth-child(3)~.hrd-pipeline-bar i{background:var(--hrd-gold)}
        .hrd-footer{display:flex;justify-content:space-between;gap:14px;margin-top:12px;padding:3px 0;color:#879497;font-size:9px}.hrd-toast{position:fixed;right:20px;bottom:20px;z-index:20;display:flex;align-items:center;gap:9px;max-width:min(440px,calc(100vw - 32px));padding:12px 14px;border:1px solid #d8e4de;border-radius:12px;background:#fff;box-shadow:0 12px 30px #173b5025;color:#3d6258;font-size:11px}.hrd-toast button{display:grid;place-items:center;width:24px;height:24px;border:0;border-radius:7px;background:#f1f5f2;color:#55716a;cursor:pointer}
        @media(max-width:850px){.hrd-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.hrd-panel-grid,.hrd-people-grid,.hrd-attendance-grid,.hrd-payroll-grid{grid-template-columns:1fr}.hrd-panel{min-height:unset}}
        @media(max-width:560px){.hrd-shell{padding:10px}.hrd-hero{align-items:flex-start;flex-direction:column;padding:18px;border-radius:15px}.hrd-quick-actions{width:100%;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.hrd-quick-actions button{padding:0 6px;font-size:9px}.hrd-metrics{gap:8px;margin:10px 0}.hrd-metric{min-height:84px;padding:11px 10px 10px 13px}.hrd-metric-label{font-size:9px}.hrd-metric-value{font-size:22px}.hrd-metric-value.word{font-size:17px}.hrd-tab{min-height:42px;padding:6px 3px;font-size:9px}.hrd-panel{padding:14px 12px}.hrd-request{grid-template-columns:30px minmax(0,1fr);gap:8px}.hrd-request-actions{grid-column:2;justify-content:flex-start}.hrd-alert{grid-template-columns:9px minmax(0,1fr);gap:7px}.hrd-alert .hrd-text-button{grid-column:2;justify-self:start}.hrd-attendance-content{grid-template-columns:76px minmax(0,1fr);gap:8px}.hrd-ring{width:70px;height:70px}.hrd-ring:after{inset:7px}.hrd-attendance-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.hrd-payroll-steps{grid-template-columns:1fr}.hrd-footer{flex-direction:column;gap:4px}}
        @media(prefers-reduced-motion:reduce){.hrd-shell *{scroll-behavior:auto!important;transition:none!important}}
      `}</style>

      <main className="hrd-content">
        <header className="hrd-hero">
          <div className="hrd-hero-copy">
            <span className="hrd-hero-label">Azoratech Pvt. Ltd. · HR Admin</span>
            <h1>Good morning, Manan.</h1>
            <p>Thursday, 10 December 2026 · Here’s what needs your attention today.</p>
          </div>
          <div className="hrd-quick-actions" aria-label="Quick actions">
            <button className="primary" type="button" onClick={() => previewAction("Add employee")}>
              <Plus size={13} /> Add employee
            </button>
            <button type="button" onClick={() => previewAction("Run payroll")}>Run payroll</button>
            <button type="button" onClick={() => previewAction("Post a job")}>Post a job</button>
          </div>
        </header>

        <section className="hrd-metrics" aria-label="Organization snapshot">
          <article className="hrd-metric coral">
            <span className="hrd-metric-label">Pending approvals</span>
            <strong className="hrd-metric-value">3</strong>
            <span className="hrd-metric-note">Leave &amp; attendance</span>
          </article>
          <article className="hrd-metric teal">
            <span className="hrd-metric-label">Present today</span>
            <strong className="hrd-metric-value">2 / 9</strong>
            <span className="hrd-metric-note">0 absent · 0 on leave</span>
          </article>
          <article className="hrd-metric gold">
            <span className="hrd-metric-label">Profiles to complete</span>
            <strong className="hrd-metric-value">5</strong>
            <span className="hrd-metric-note">Joining date missing</span>
          </article>
          <article className="hrd-metric navy">
            <span className="hrd-metric-label">Payroll · Nov 2026</span>
            <strong className="hrd-metric-value word">Locked</strong>
            <span className="hrd-metric-note">1 employee</span>
          </article>
        </section>

        <nav className="hrd-tabs" role="tablist" aria-label="HR dashboard sections">
          {tabs.map((tab) => (
            <button
              key={tab}
              className="hrd-tab"
              id={`hrd-tab-${tabs.indexOf(tab)}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls="hrd-panel"
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </nav>

        <section className="hrd-panel-view" id="hrd-panel" role="tabpanel" aria-label={activeTab} aria-labelledby={`hrd-tab-${tabs.indexOf(activeTab)}`}>
          {activeTab === "Action center" && (
            <div className="hrd-panel-grid">
              <section className="hrd-panel" aria-labelledby="hrd-approvals-title">
                <div className="hrd-panel-title">
                  <h2 id="hrd-approvals-title">Approvals queue</h2>
                  <span>Sample requests</span>
                </div>
                <div className="hrd-requests">
                  {approvals.map((item) => (
                    <article className="hrd-request" key={item.name}>
                      <Avatar initials={item.initials} tint={item.tint} />
                      <div className="hrd-request-copy">
                        <strong>{item.name}</strong>
                        <small>{item.request}</small>
                      </div>
                      <div className="hrd-request-actions">
                        <button className="approve" type="button" onClick={() => previewAction("Approval")}>Approve</button>
                        <button type="button" onClick={() => previewAction("Decline")}>Decline</button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>

              <section className="hrd-panel" aria-labelledby="hrd-alerts-title">
                <div className="hrd-panel-title"><h2 id="hrd-alerts-title">To-do &amp; alerts</h2></div>
                <div className="hrd-alerts">
                  <div className="hrd-alert coral">
                    <i className="hrd-alert-dot" />
                    <div className="hrd-alert-copy">
                      <strong>Complete company record</strong>
                      <small>Legal, tax, payroll and statutory details are blank.</small>
                    </div>
                    <button className="hrd-text-button" type="button" onClick={() => previewAction("Review company record")}>Review <ArrowRight size={12} /></button>
                  </div>
                  <div className="hrd-alert gold">
                    <i className="hrd-alert-dot" />
                    <div className="hrd-alert-copy">
                      <strong>5 employees missing joining date</strong>
                      <small>AZE001–AZE005</small>
                    </div>
                    <button className="hrd-text-button" type="button" onClick={() => setActiveTab("People")}>View <ArrowRight size={12} /></button>
                  </div>
                  <div className="hrd-alert">
                    <i className="hrd-alert-dot" />
                    <div className="hrd-alert-copy">
                      <strong>Trial ends 16 Dec 2026</strong>
                      <small>7 days left · manage subscription</small>
                    </div>
                    <button className="hrd-text-button" type="button" onClick={() => previewAction("Manage subscription")}>Manage <ArrowRight size={12} /></button>
                  </div>
                  <div className="hrd-alert navy">
                    <i className="hrd-alert-dot" />
                    <div className="hrd-alert-copy">
                      <strong>No onboarding tasks configured</strong>
                      <small>Set up first-week checklists.</small>
                    </div>
                    <button className="hrd-text-button" type="button" onClick={() => previewAction("Set up onboarding")}>Set up <ArrowRight size={12} /></button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === "People" && (
            <div className="hrd-people-grid">
              <section className="hrd-panel" aria-labelledby="hrd-recent-title">
                <div className="hrd-panel-title">
                  <h2 id="hrd-recent-title">Recent employees</h2>
                  <button className="hrd-text-button" type="button" onClick={() => previewAction("Open directory")}>Directory <ArrowRight size={12} /></button>
                </div>
                <div className="hrd-employee-list">
                  {employees.map((person) => (
                    <article className="hrd-employee" key={person.code}>
                      <Avatar initials={person.initials} tint={person.tint} />
                      <div className="hrd-employee-copy">
                        <strong>{person.name}</strong>
                        <small>{person.title} · {person.dept}</small>
                      </div>
                      <span className="hrd-code">{person.code}</span>
                    </article>
                  ))}
                </div>
              </section>
              <section className="hrd-panel" aria-labelledby="hrd-workforce-title">
                <div className="hrd-panel-title">
                  <h2 id="hrd-workforce-title">Workforce mix</h2>
                  <span>9 employees</span>
                </div>
                <div className="hrd-dept-list">
                  <div className="hrd-dept">
                    <div className="hrd-dept-top"><span>Engineering</span><strong>8</strong></div>
                    <div className="hrd-track"><i style={{ width: "89%" }} /></div>
                  </div>
                  <div className="hrd-dept">
                    <div className="hrd-dept-top"><span>Operation</span><strong>1</strong></div>
                    <div className="hrd-track"><i style={{ width: "11%" }} /></div>
                  </div>
                </div>
                <div className="hrd-workforce-stats">
                  <div className="hrd-workforce-stat"><strong>9</strong><span>Active</span></div>
                  <div className="hrd-workforce-stat"><strong>0</strong><span>New hires this month</span></div>
                </div>
              </section>
            </div>
          )}

          {activeTab === "Attendance & leave" && (
            <div className="hrd-attendance-grid">
              <section className="hrd-panel" aria-labelledby="hrd-attendance-title">
                <div className="hrd-panel-title"><h2 id="hrd-attendance-title">Attendance snapshot · today</h2></div>
                <div className="hrd-attendance-content">
                  <div className="hrd-ring" role="img" aria-label="2 of 9 employees marked attendance">
                    <div className="hrd-ring-copy"><strong>2</strong><span>of 9 in</span></div>
                  </div>
                  <div className="hrd-attendance-stats">
                    <div className="hrd-attendance-stat"><strong>2 / 9</strong><span>Marked</span></div>
                    <div className="hrd-attendance-stat"><strong>0</strong><span>Absent</span></div>
                    <div className="hrd-attendance-stat"><strong>0</strong><span>Half day</span></div>
                    <div className="hrd-attendance-stat"><strong>0</strong><span>On leave</span></div>
                  </div>
                </div>
              </section>
              <section className="hrd-panel" aria-labelledby="hrd-timeoff-title">
                <div className="hrd-panel-title">
                  <h2 id="hrd-timeoff-title">Upcoming time off</h2>
                  <span>Next 30 days</span>
                </div>
                <div className="hrd-empty">
                  <span className="hrd-empty-icon"><CalendarDays size={17} /></span>
                  <strong>No upcoming time off</strong>
                  <p>There are no leave requests in this window.</p>
                </div>
              </section>
            </div>
          )}

          {activeTab === "Payroll & hiring" && (
            <div className="hrd-payroll-grid">
              <section className="hrd-panel" aria-labelledby="hrd-payroll-title">
                <div className="hrd-run-heading">
                  <h2 id="hrd-payroll-title">Payroll run · 1 Nov – 30 Nov 2026</h2>
                  <span className="hrd-status"><LockKeyhole size={12} /> Locked</span>
                </div>
                <div className="hrd-payroll-steps">
                  <div className="hrd-payroll-step done">
                    <strong><Check size={12} /> Attendance</strong>
                    <span>Closed</span>
                  </div>
                  <div className="hrd-payroll-step done">
                    <strong><LockKeyhole size={12} /> Payroll</strong>
                    <span>Locked · 1 employee</span>
                  </div>
                  <div className="hrd-payroll-step review">
                    <strong><FileText size={12} /> Payslips</strong>
                    <span>Review</span>
                  </div>
                </div>
              </section>
              <section className="hrd-panel" aria-labelledby="hrd-pipeline-title">
                <div className="hrd-panel-title"><h2 id="hrd-pipeline-title">Recruitment pipeline</h2></div>
                <div className="hrd-pipeline">
                  <div className="hrd-pipeline-row"><span>Applied</span><strong>0</strong></div>
                  <div className="hrd-pipeline-bar"><i /></div>
                  <div className="hrd-pipeline-row"><span>Interview</span><strong>0</strong></div>
                  <div className="hrd-pipeline-bar"><i /></div>
                  <div className="hrd-pipeline-row"><span>Offer</span><strong>0</strong></div>
                  <div className="hrd-pipeline-bar"><i /></div>
                </div>
                <p className="hrd-pipeline-note">Candidate totals appear when records are added.</p>
              </section>
            </div>
          )}
        </section>

        <footer className="hrd-footer">
          <span>Approval requests and payroll step labels are sample content.</span>
          <span>Preview snapshot · actions are not connected to live HRMS records.</span>
        </footer>
      </main>

      {toast && (
        <div className="hrd-toast" role="status" aria-live="polite">
          <AlertCircle size={16} />
          <span>{toast}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setToast("")}><X size={14} /></button>
        </div>
      )}
    </div>
  );
}
