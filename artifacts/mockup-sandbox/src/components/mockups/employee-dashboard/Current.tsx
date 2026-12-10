import { ArrowRight, CalendarCheck2, CalendarDays, ClipboardCheck, UserRound, WalletCards } from "lucide-react";
import "./_group.css";

const upcomingTasks = [
  { title: "Complete workplace safety module", date: "25 Nov 2026" },
  { title: "Review your personal information", date: "28 Nov 2026" },
];

export function Current() {
  return <main className="employee-home">
    <header className="page-heading">
      <div>
        <div className="today">SATURDAY, 21 NOVEMBER 2026</div>
        <h1>My workspace<span>.</span></h1>
        <p>A personal view of your work at ZefoHR, Avery.</p>
      </div>
    </header>

    <section className="panel employee-home-welcome">
      <span className="employee-home-avatar">AS</span>
      <div className="employee-home-welcome-copy">
        <span className="employee-home-eyebrow">YOUR EMPLOYEE PROFILE</span>
        <h2>Avery Singh</h2>
        <p>People Operations · E-104</p>
      </div>
      <dl className="employee-home-profile">
        <div><dt>Manager</dt><dd>Riya Nair</dd></div>
        <div><dt>Location</dt><dd>Bengaluru</dd></div>
        <div><dt>Start date</dt><dd>12 Feb 2024</dd></div>
      </dl>
    </section>

    <div className="employee-home-grid">
      <section className="panel employee-home-card">
        <div className="employee-home-card-heading"><span className="employee-home-icon attendance"><CalendarCheck2 size={17}/></span><div><h2>Attendance</h2><p>Your recent work record</p></div></div>
        <div className="employee-home-highlight"><strong>Present</strong><span>21 Nov 2026</span></div>
        <p className="employee-home-subline">1 correction request pending</p>
        <a className="employee-home-link" href="#">View attendance <ArrowRight size={14}/></a>
      </section>
      <section className="panel employee-home-card">
        <div className="employee-home-card-heading"><span className="employee-home-icon leave"><CalendarDays size={17}/></span><div><h2>Leave</h2><p>Your requests and balances</p></div></div>
        <div className="employee-home-list">
          <div><strong>Casual leave</strong><span>26–27 Nov</span><small>Pending</small></div>
          <div><strong>Earned leave</strong><span>12–13 Dec</span><small>Approved</small></div>
        </div>
        <p className="employee-home-subline">1 request awaiting review</p>
        <a className="employee-home-link" href="#">Open my leave <ArrowRight size={14}/></a>
      </section>
      <section className="panel employee-home-card">
        <div className="employee-home-card-heading"><span className="employee-home-icon onboarding"><ClipboardCheck size={17}/></span><div><h2>Onboarding</h2><p>Your getting-started checklist</p></div></div>
        <div className="employee-home-highlight"><strong>2 of 4 complete</strong><span>2 remaining</span></div>
        <a className="employee-home-link" href="#">View checklist <ArrowRight size={14}/></a>
      </section>
      <section className="panel employee-home-card">
        <div className="employee-home-card-heading"><span className="employee-home-icon payroll"><WalletCards size={17}/></span><div><h2>Payroll records</h2><p>Locked payroll statements only</p></div></div>
        <div className="employee-home-payroll-list">
          <div><span>01 Oct – 31 Oct 2026</span><strong>₹74,820</strong><small>Gross ₹84,000 · Deductions ₹9,180</small></div>
          <div><span>01 Sep – 30 Sep 2026</span><strong>₹74,820</strong><small>Gross ₹84,000 · Deductions ₹9,180</small></div>
        </div>
        <span className="employee-home-private"><UserRound size={12}/>Visible only to your linked employee account</span>
      </section>
    </div>

    <section className="panel employee-home-next">
      <div className="employee-home-card-heading"><span className="employee-home-icon onboarding"><ClipboardCheck size={17}/></span><div><h2>Coming up</h2><p>Your next onboarding steps</p></div></div>
      {upcomingTasks.map((task) => <div className="employee-home-next-item" key={task.title}><span>{task.title}</span><strong>{task.date}</strong></div>)}
    </section>
  </main>;
}
