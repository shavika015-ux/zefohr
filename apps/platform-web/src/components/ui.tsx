import { AlertCircle, BriefcaseBusiness, CalendarDays, Clock3, Database, LoaderCircle, ReceiptText, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { titleCase } from "../lib/types";

export function LoadingState({ label = "Loading your workspace…" }: { label?: string }) {
  return <div className="loading-state" role="status"><LoaderCircle className="spin" size={24} /><span>{label}</span></div>;
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="state-panel" role="alert"><span className="state-icon"><AlertCircle size={25} /></span><h2>We couldn’t load this view</h2><p>{message}</p>{retry && <button className="primary-button" onClick={retry}>Try again</button>}</div>;
}

export function SetupState({ retry }: { retry: () => void }) {
  return <section className="state-panel setup-panel">
    <span className="state-icon"><Database size={28} /></span>
    <span className="eyebrow">A separate home for your HR platform</span>
    <h2>Your workspace is ready for setup</h2>
    <p>The portal design is integrated. Connect the separate platform database and configure security settings before signing in.</p>
    <div className="setup-checklist">
      <div><strong>01</strong><span>Connect the control-plane and trial databases</span></div>
      <div><strong>02</strong><span>Configure signing secrets and email delivery</span></div>
      <div><strong>03</strong><span>Run migrations and configure plan prices and limits</span></div>
    </div>
    <p className="muted">No account, payment or employee data is shown until it is fetched securely from your platform.</p>
    <div className="button-row"><button className="primary-button" onClick={retry}>Check connection again</button><a className="secondary-button" href="mailto:support@zefohr.com">Get setup help</a></div>
    <Link href="/login" className="text-link">Go to sign in</Link>
  </section>;
}

export function Badge({ status }: { status: string }) {
  const tone = ["active", "success", "trial"].includes(status) ? "green" :
    ["failed", "read_only", "suspended", "cancelled", "past_due"].includes(status) ? "red" : "amber";
  return <span className={`status-badge ${tone}`}>{titleCase(status)}</span>;
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty-state"><ReceiptText size={27} /><h3>{title}</h3><p>{children}</p></div>;
}

const catalog = {
  hrms_core: { name: "HRMS Core", detail: "Employee records & people operations", icon: UsersRound, tone: "cyan" },
  attendance: { name: "Attendance", detail: "Time, shifts & attendance records", icon: Clock3, tone: "blue" },
  leave: { name: "Leave", detail: "Leave policies, requests & balances", icon: CalendarDays, tone: "cyan" },
  payroll: { name: "Payroll", detail: "Payroll workflows & payslips", icon: ReceiptText, tone: "lavender" },
  recruitment: { name: "Recruitment", detail: "Candidate tracking & hiring", icon: BriefcaseBusiness, tone: "blue" },
};
export const moduleDetails = (code: string) =>
  catalog[code as keyof typeof catalog] ?? { name: titleCase(code), detail: "Included in your subscription", icon: UsersRound, tone: "cyan" };
