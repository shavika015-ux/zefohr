import { useState } from "react";
import {
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  LockKeyhole,
  MapPin,
  ShieldCheck,
  WalletCards,
  X,
} from "lucide-react";
import "./_group.css";
import "./Personal.css";

const startingTasks = [
  { title: "Complete workplace safety module", date: "25 Nov 2026", done: false },
  { title: "Review your personal information", date: "28 Nov 2026", done: false },
];

type DialogKind = "leave" | "attendance" | "payslip" | null;

export function Personal() {
  const [tasks, setTasks] = useState(startingTasks);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [notice, setNotice] = useState("");
  const [leaveSent, setLeaveSent] = useState(false);

  const toggleTask = (title: string) => {
    setTasks((current) => current.map((task) => task.title === title ? { ...task, done: !task.done } : task));
  };

  const closeDialog = () => setDialog(null);
  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  };

  return (
    <main className="personal-dashboard">
      <header className="personal-topbar">
        <div>
          <span className="personal-kicker">SATURDAY, 21 NOVEMBER 2026</span>
          <h1>Your day, <em>in view.</em></h1>
        </div>
        <div className="personal-topbar-status"><span className="personal-status-dot" />Your workspace is up to date</div>
      </header>

      <section className="personal-hero" aria-label="Your personal workspace">
        <div className="personal-hero-copy">
          <span className="personal-hero-label"><span /> YOUR ZefoHR WORKSPACE</span>
          <h2>Good morning,<br /><strong>Avery.</strong></h2>
          <p>A clear view of what matters to you today.</p>
          <button className="personal-hero-action" onClick={() => setDialog("attendance")}>
            Check today’s attendance <ArrowRight size={15} />
          </button>
        </div>
        <div className="personal-hero-art" aria-hidden="true">
          <div className="personal-orbit personal-orbit-one" />
          <div className="personal-orbit personal-orbit-two" />
          <div className="personal-sun" />
          <div className="personal-art-card">
            <span className="personal-art-card-icon"><CalendarCheck2 size={16} /></span>
            <span><b>Today</b><small>Saturday · 21 Nov</small></span>
            <span className="personal-art-check"><Check size={13} /></span>
          </div>
          <div className="personal-art-caption">A little more clarity,<br />one day at a time.</div>
        </div>
        <div className="personal-hero-meta">
          <span><span className="personal-hero-meta-icon"><MapPin size={13} /></span>Bengaluru</span>
          <i />
          <span><Clock3 size={13} />People Operations</span>
        </div>
      </section>

      <section className="personal-profile-strip" aria-label="Your profile">
        <div className="personal-profile-avatar">AS</div>
        <div className="personal-profile-name"><span>YOUR PROFILE</span><strong>Avery Singh</strong><small>People Operations · E-104</small></div>
        <div className="personal-profile-detail"><span>EMPLOYEE ID</span><strong>E-104</strong></div>
        <div className="personal-profile-detail"><span>START DATE</span><strong>12 Feb 2024</strong></div>
        <div className="personal-profile-private"><ShieldCheck size={15} /><span>Only you can see<br />your personal records</span></div>
      </section>

      <div className="personal-section-heading">
        <div><span className="personal-kicker">YOUR PERSONAL OVERVIEW</span><h2>Everything in its place</h2></div>
        <span className="personal-heading-date">Saturday, 21 November</span>
      </div>

      <section className="personal-dashboard-grid">
        <article className="personal-card personal-attendance-card">
          <div className="personal-card-head">
            <span className="personal-card-icon attendance"><CalendarCheck2 size={17} /></span>
            <div><h3>Attendance</h3><p>Your recent work record</p></div>
            <span className="personal-card-index">01</span>
          </div>
          <div className="personal-attendance-status"><span className="personal-present-dot" /><strong>Present</strong><span>Today · 21 Nov</span></div>
          <div className="personal-attendance-foot"><span><Clock3 size={13} /> Correction request pending</span><button onClick={() => setDialog("attendance")} aria-label="View attendance details"><ArrowRight size={16} /></button></div>
        </article>

        <article className="personal-card personal-leave-card">
          <div className="personal-card-head">
            <span className="personal-card-icon leave"><CalendarDays size={17} /></span>
            <div><h3>My leave</h3><p>Requests and upcoming days</p></div>
            <button className="personal-card-more" onClick={() => setDialog("leave")} aria-label="Request leave"><ArrowRight size={16} /></button>
          </div>
          <div className="personal-leave-row"><span className="personal-leave-mark pending" /><div><strong>Casual leave</strong><small>26–27 Nov · 2 days</small></div><span className="personal-pill pending">Pending</span></div>
          <div className="personal-leave-row"><span className="personal-leave-mark approved" /><div><strong>Earned leave</strong><small>12–13 Dec · 2 days</small></div><span className="personal-pill approved">Approved</span></div>
          <button className="personal-text-action" onClick={() => setDialog("leave")}>Plan time away <ArrowRight size={13} /></button>
        </article>

        <article className="personal-card personal-tasks-card">
          <div className="personal-card-head">
            <span className="personal-card-icon tasks"><ClipboardCheck size={17} /></span>
            <div><h3>Your next steps</h3><p>Onboarding · {tasks.filter((task) => task.done).length + 2} of 4 complete</p></div>
            <span className="personal-task-count">{tasks.filter((task) => !task.done).length} left</span>
          </div>
          <div className="personal-progress-track"><span style={{ width: `${50 + tasks.filter((task) => task.done).length * 25}%` }} /></div>
          <div className="personal-task-list">
            {tasks.map((task) => (
              <button className={`personal-task-row${task.done ? " is-done" : ""}`} key={task.title} onClick={() => toggleTask(task.title)} aria-pressed={task.done}>
                <span className="personal-task-check">{task.done && <Check size={12} />}</span>
                <span className="personal-task-copy"><strong>{task.title}</strong><small>Due {task.date}</small></span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        </article>

        <article className="personal-card personal-payslip-card">
          <div className="personal-card-head">
            <span className="personal-card-icon payslip"><WalletCards size={17} /></span>
            <div><h3>My payslips</h3><p>Your private payroll records</p></div>
            <span className="personal-card-index">03</span>
          </div>
          <button className="personal-payslip-row" onClick={() => setDialog("payslip")}>
            <span className="personal-payslip-date"><small>OCTOBER 2026</small><strong>01 Oct – 31 Oct</strong></span>
            <span className="personal-payslip-amount">₹74,820<small>Take-home</small></span>
            <LockKeyhole size={15} />
          </button>
          <button className="personal-payslip-row" onClick={() => setDialog("payslip")}>
            <span className="personal-payslip-date"><small>SEPTEMBER 2026</small><strong>01 Sep – 30 Sep</strong></span>
            <span className="personal-payslip-amount">₹74,820<small>Take-home</small></span>
            <LockKeyhole size={15} />
          </button>
          <div className="personal-private-note"><LockKeyhole size={12} /> Private to your employee account</div>
        </article>
      </section>

      <section className="personal-up-next">
        <div className="personal-up-next-intro"><span className="personal-kicker">AHEAD OF YOU</span><h2>Small steps,<br />good momentum.</h2><p>Your upcoming onboarding reminders.</p></div>
        <div className="personal-up-next-list">
          <div className="personal-up-next-item"><span className="personal-up-next-number">01</span><div><strong>Complete workplace safety module</strong><small><CalendarDays size={12} /> Wednesday, 25 November</small></div><span className="personal-up-next-tag">8 min</span></div>
          <div className="personal-up-next-item"><span className="personal-up-next-number">02</span><div><strong>Review your personal information</strong><small><CalendarDays size={12} /> Saturday, 28 November</small></div><span className="personal-up-next-tag">2 min</span></div>
        </div>
        <div className="personal-up-next-note"><CheckCircle2 size={16} /><span>Everything you need,<br />at your own pace.</span></div>
      </section>

      {notice && <div className="personal-toast" role="status"><CheckCircle2 size={16} />{notice}</div>}

      {dialog && (
        <div className="personal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(); }}>
          <section className="personal-modal" role="dialog" aria-modal="true" aria-labelledby="personal-modal-title">
            <button className="personal-modal-close" onClick={closeDialog} aria-label="Close"><X size={18} /></button>
            {dialog === "leave" ? (
              <>
                <span className="personal-modal-icon"><CalendarDays size={19} /></span>
                <span className="personal-kicker">YOUR TIME, YOUR WAY</span>
                <h2 id="personal-modal-title">{leaveSent ? "Request received" : "Plan some time away"}</h2>
                {leaveSent ? <p>Your leave request has been added to your personal requests. You can check its status in My leave.</p> : (
                  <form onSubmit={(event) => { event.preventDefault(); setLeaveSent(true); showNotice("Your leave request was saved."); }}>
                    <label>Leave type<select defaultValue="Casual leave"><option>Casual leave</option><option>Earned leave</option></select></label>
                    <div className="personal-form-dates"><label>From<input required type="date" defaultValue="2026-11-26" /></label><label>To<input required type="date" defaultValue="2026-11-27" /></label></div>
                    <label>Note for your request<textarea placeholder="Add a short note (optional)" rows={3} /></label>
                    <button className="personal-modal-submit" type="submit">Send leave request <ArrowRight size={15} /></button>
                  </form>
                )}
              </>
            ) : dialog === "attendance" ? (
              <>
                <span className="personal-modal-icon"><CalendarCheck2 size={19} /></span>
                <span className="personal-kicker">YOUR ATTENDANCE</span>
                <h2 id="personal-modal-title">Present today</h2>
                <p>Your attendance for Saturday, 21 November is marked present. One correction request is awaiting review.</p>
                <div className="personal-modal-summary"><span>Work location</span><strong>Bengaluru</strong><span>Record status</span><strong>Correction pending</strong></div>
                <button className="personal-modal-submit" onClick={() => { closeDialog(); showNotice("Your attendance record is up to date."); }}>Got it <Check size={15} /></button>
              </>
            ) : (
              <>
                <span className="personal-modal-icon"><LockKeyhole size={19} /></span>
                <span className="personal-kicker">PRIVATE PAYSLIP</span>
                <h2 id="personal-modal-title">Your statement is protected</h2>
                <p>This payslip summary is visible only in your linked employee account. Sign in to your secure employee portal to view the full statement.</p>
                <div className="personal-modal-summary"><span>October 2026 take-home</span><strong>₹74,820</strong><span>Access</span><strong>Employee account only</strong></div>
                <button className="personal-modal-submit" onClick={closeDialog}>Close <Check size={15} /></button>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
