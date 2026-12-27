import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Check, CircleAlert, CircleCheck, LockKeyhole, RefreshCw } from "lucide-react";
import { Link, Redirect } from "wouter";
import { PageHeading } from "../components/workspace-layout";
import { LoadingState } from "../components/ui";
import { rememberSetupStep } from "../components/setup-return";
import { api } from "../lib/api";
import { appliesToday, stateCode, type LevyRule, type LevyType } from "../modules/payroll/pages/state-levy-rates";
import { masters, type MasterRecord } from "../lib/masters";
import { useSession } from "../lib/session";
import "./setup-journey.css";

type Collection<T> = { items: T[] };
type Company = MasterRecord & {
  legal_name?: string | null;
  registered_address?: string | null;
  registered_country_code?: string | null;
  legal_details_confirmed?: boolean;
  registration_present?: Record<string, boolean>;
};
type WorkSchedule = { settings_configured: boolean };
export type SetupSnapshot = {
  companyLoaded: boolean;
  company: Company | null;
  departments: number | null;
  locations: number | null;
  users: number | null;
  employees: number | null;
  leaveTypes: number | null;
  attendanceConfigured: boolean | null;
  payGroups: number | null;
  payPeriods: number | null;
  payComponents: number | null;
  salaryStructures: number | null;
  pfRules: number | null;
  esiRules: number | null;
  /** States of the work locations in use. */
  locationStates: string[] | null;
  /** Codes of the states whose rule is in force today. */
  ptStates: string[] | null;
  lwfStates: string[] | null;
  bonusRules: number | null;
  gratuityRules: number | null;
};
export type StepStatus = "done" | "todo" | "unknown" | "unavailable";
type Action = { label: string; href: string };
type JourneyStep = {
  number: number;
  title: string;
  detail: string;
  status: StepStatus;
  actions: Action[];
  reference: string;
  note?: string;
};
export type GoLiveCheck = { label: string; detail: string; status: StepStatus; href: string };

const setupLinks = {
  company: "/settings/account",
  tax: "/settings/account?view=records",
  locations: "/settings/account/locations",
  payroll: "/payroll-settings",
  salary: "/payroll/salary-structures",
  departments: "/settings/account/departments",
  team: "/team",
  employees: "/employees",
  leave: "/leave-policies",
  attendance: "/work-schedule",
  goLive: "/go-live-check",
  payrollRun: "/payroll",
  services: "/settings/more",
};

const setupRoleGuidance = [
  { role: "Super Admin", responsibility: "Steps 1 to 3 and 7" },
  { role: "HR admin", responsibility: "Steps 4 and 5" },
  { role: "Payroll admin", responsibility: "Steps 6 and 7" },
  { role: "Finance approver", responsibility: "Approves each run" },
];

export function buildGettingStartedSteps(snapshot: SetupSnapshot | null, fullName?: string, modules?: string[]): JourneyStep[] {
  // Steps for a module the workspace has switched off can never be completed, so leave them out.
  const enabled = (code: string) => !modules || modules.includes(code);
  const company = snapshot?.company;
  const detailsDone = snapshot
    ? !snapshot.companyLoaded ? null : company
      ? Boolean(company.legal_name && company.registered_address && company.registered_country_code)
      : false
    : null;
  const departmentsAndAdminsDone = snapshot
    ? snapshot.departments === null || snapshot.users === null
      ? null
      : snapshot.departments > 0 && snapshot.users > 1
    : null;
  const employeeDone = snapshot?.employees === undefined || snapshot?.employees === null
    ? null
    : snapshot.employees > 0;
  const leaveDone = !enabled("leave") ? true : snapshot?.leaveTypes == null ? null : snapshot.leaveTypes > 0;
  const attendanceDone = !enabled("attendance") ? true : snapshot?.attendanceConfigured ?? null;
  const timeDone = leaveDone === null || attendanceDone === null ? null : leaveDone && attendanceDone;
  const salaryDone = snapshot
    ? snapshot.payGroups === null || snapshot.payComponents === null || snapshot.salaryStructures === null
      ? null
      : snapshot.payGroups > 0 && snapshot.payComponents > 0 && snapshot.salaryStructures > 0
    : null;
  const readiness = buildGoLiveChecks(snapshot, modules);
  const goLiveDone = !snapshot || readiness.some((item) => item.status === "unknown")
    ? null
    : readiness.every((item) => item.status === "done");
  const todo = (value: boolean | null | undefined): StepStatus =>
    value === true ? "done" : value === false ? "todo" : "unknown";
  const all: JourneyStep[] = [
    { number: 1, title: "Sign in and verify your account", detail: `Signed in as ${fullName ?? "your account"}.`, status: "done", actions: [], reference: "A1" },
    { number: 2, title: "Set up your company", detail: "Tax details, locations, pay cycle, and applicable payroll rules.", status: todo(detailsDone), actions: [{ label: "Open company setup", href: "/company-setup" }], reference: "B1–B14" },
    { number: 3, title: "Create departments and invite your team admins", detail: "Set up departments, then invite people who will help manage the workspace.", status: todo(departmentsAndAdminsDone), actions: [{ label: "Departments", href: setupLinks.departments }, { label: "Invite administrators", href: setupLinks.team }], reference: "D1 / C1" },
    { number: 4, title: "Add employees", detail: "Import a spreadsheet or add employees one at a time.", status: todo(employeeDone), actions: [{ label: "Employee directory", href: setupLinks.employees }, { label: "Add employee", href: "/employees/new" }], reference: "D4 / D5" },
    { number: 5, title: "Set up leave and attendance", detail: "Configure leave policies, work schedules, and attendance rules.", status: todo(timeDone), actions: [{ label: "Leave policies", href: setupLinks.leave }, { label: "Work schedule", href: setupLinks.attendance }], reference: "E1–E4" },
    { number: 6, title: "Set up salary", detail: "Configure pay groups, salary components, and salary templates.", status: todo(salaryDone), actions: [{ label: "Payroll setup", href: setupLinks.payroll }, { label: "Salary components", href: "/payroll/salary-components" }, { label: "Salary templates", href: setupLinks.salary }], reference: "F1 / F2" },
    { number: 7, title: "Complete the go-live check", detail: "Review blockers and run payroll only when your data is verified.", status: todo(goLiveDone), actions: [{ label: "Open go-live check", href: setupLinks.goLive }], reference: "F4" },
  ];
  return all
    .filter((step) => !(step.number === 5 && !enabled("leave") && !enabled("attendance")) && !(step.number === 6 && !enabled("payroll")))
    .map((step, index) => ({ ...step, number: index + 1 }));
}

async function safe<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch {
    return null;
  }
}

async function count(path: string): Promise<number | null> {
  const result = await safe(api<Collection<unknown>>(path));
  return result ? result.items.length : null;
}

/** Deactivated rates stay in the history but do not complete a setup step. */
async function countActiveRates(type: "pf" | "esi"): Promise<number | null> {
  const result = await safe(api<Collection<{ status: string }>>(`/hrms/payroll/setup/statutory-contributions?contribution_type=${type}`));
  return result ? result.items.filter((item) => item.status === "active").length : null;
}

async function statesWithRules(type: LevyType): Promise<string[] | null> {
  const result = await safe(api<Collection<LevyRule>>(`/hrms/payroll/setup/masters/${type}`));
  return result ? result.items.filter(appliesToday).map((item) => stateCode(item.state_code)) : null;
}

async function countInForce(type: "bonus" | "gratuity"): Promise<number | null> {
  const result = await safe(api<Collection<LevyRule>>(`/hrms/payroll/setup/masters/${type}`));
  return result ? result.items.filter(appliesToday).length : null;
}

export async function loadSnapshot(): Promise<SetupSnapshot> {
  const companyQuery = new URLSearchParams({
    page: "1", page_size: "100", status: "all", sort: "code", direction: "asc",
  });
  const [companies, summary, departments, locationList, users, leaveTypes, workSchedule,
    payGroups, payPeriods, payComponents, salaryStructures, pfRules, esiRules,
    ptStates, lwfStates, bonusRules, gratuityRules] = await Promise.all([
    safe(masters.list("companies", companyQuery)),
    safe(api<{ employees: number; departments: number }>("/hrms/core/summary")),
    count("/hrms/core/departments?limit=100"),
    safe(api<Collection<{ state?: string | null; archived_at?: string | null }>>("/hrms/core/locations?limit=100")),
    count("/hrms/users?limit=50"),
    count("/hrms/leave/types"),
    safe(api<WorkSchedule>("/hrms/work-schedule")),
    count("/hrms/payroll/setup/pay-groups"),
    count("/hrms/payroll/setup/periods"),
    count("/hrms/payroll/setup/components"),
    count("/hrms/payroll/setup/salary-structures"),
    countActiveRates("pf"),
    countActiveRates("esi"),
    statesWithRules("professional_tax"),
    statesWithRules("lwf"),
    countInForce("bonus"),
    countInForce("gratuity"),
  ]);
  const company = companies?.items.find((item) => item.status === "active") ?? companies?.items[0] ?? null;
  return {
    companyLoaded: companies !== null,
    company: company as Company | null,
    departments: summary?.departments ?? departments,
    locations: locationList ? locationList.items.length : null,
    users,
    employees: summary?.employees ?? null,
    leaveTypes,
    attendanceConfigured: workSchedule?.settings_configured ?? null,
    payGroups,
    payPeriods,
    payComponents,
    salaryStructures,
    pfRules,
    esiRules,
    locationStates: locationList ? [...new Set(locationList.items.flatMap((item) => item.archived_at || !item.state?.trim() ? [] : [item.state.trim()]))] : null,
    ptStates,
    lwfStates,
    bonusRules,
    gratuityRules,
  };
}

export function buildGoLiveChecks(snapshot: SetupSnapshot | null, modules?: string[]): GoLiveCheck[] {
  const check = (value: boolean | null): StepStatus =>
    value === true ? "done" : value === false ? "todo" : "unknown";
  const company = snapshot?.company;
  const all: GoLiveCheck[] = [
    { label: "Company details", detail: "Legal name, registered address, and country are saved.", status: check(snapshot ? !snapshot.companyLoaded ? null : Boolean(company?.legal_name && company.registered_address && company.registered_country_code) : null), href: setupLinks.company },
    { label: "Tax registrations", detail: "PAN and TAN are recorded for the company.", status: check(snapshot ? !snapshot.companyLoaded ? null : Boolean(company?.registration_present?.pan && company.registration_present?.tan) : null), href: setupLinks.tax },
    { label: "Work locations", detail: "At least one location is available for employee assignment.", status: check(snapshot?.locations == null ? null : snapshot.locations > 0), href: setupLinks.locations },
    { label: "Employees", detail: "At least one employee is saved in the directory.", status: check(snapshot?.employees == null ? null : snapshot.employees > 0), href: setupLinks.employees },
    { label: "Work schedule and attendance", detail: "Attendance setup is configured for the organisation.", status: check(snapshot?.attendanceConfigured ?? null), href: setupLinks.attendance },
    { label: "Leave types", detail: "At least one leave type is available for employee requests.", status: check(snapshot?.leaveTypes == null ? null : snapshot.leaveTypes > 0), href: setupLinks.leave },
    { label: "Pay cycle", detail: "Pay groups and payroll periods are saved.", status: check(snapshot?.payGroups == null || snapshot?.payPeriods == null ? null : snapshot.payGroups > 0 && snapshot.payPeriods > 0), href: `${setupLinks.payroll}?step=pay-cycle` },
    { label: "Pay components and salary structure", detail: "A component catalogue and at least one salary structure are available.", status: check(snapshot?.payComponents == null || snapshot?.salaryStructures == null ? null : snapshot.payComponents > 0 && snapshot.salaryStructures > 0), href: "/payroll/salary-components" },
    { label: "PF and ESI rules", detail: "PF and ESI rules are saved for the organisation.", status: check(snapshot?.pfRules == null || snapshot?.esiRules == null ? null : snapshot.pfRules > 0 && snapshot.esiRules > 0), href: `${setupLinks.payroll}?step=pf` },
  ];
  const moduleFor: Record<string, string> = {
    "Work schedule and attendance": "attendance", "Leave types": "leave", "Pay cycle": "payroll",
    "Pay components and salary structure": "payroll", "PF and ESI rules": "payroll",
  };
  return all.filter((item) => !modules || !moduleFor[item.label] || modules.includes(moduleFor[item.label]!));
}

const statusLabel: Record<StepStatus, string> = {
  done: "Done",
  todo: "Start",
  unknown: "Could not verify",
  unavailable: "Not available",
};

function StepIcon({ status, number }: { status: StepStatus; number: number }) {
  if (status === "done") return <CircleCheck size={17} aria-hidden="true" />;
  if (status === "unknown") return <CircleAlert size={17} aria-hidden="true" />;
  if (status === "unavailable") return <LockKeyhole size={16} aria-hidden="true" />;
  return <span className="sj-step-number" aria-hidden="true">{number}</span>;
}

function StatusPill({ status }: { status: StepStatus }) {
  return <span className={`sj-status is-${status}`}>{statusLabel[status]}</span>;
}

const fromChecklist = () => rememberSetupStep("/getting-started", "Getting started");

function ActionLinks({ actions }: { actions: Action[] }) {
  return <div className="sj-actions">
    {actions.map((action) => <Link className="sj-action-link" href={action.href} onClick={fromChecklist} key={`${action.label}-${action.href}`}>
      {action.label}<ArrowRight size={13} aria-hidden="true" />
    </Link>)}
  </div>;
}

export function GettingStartedPage() {
  const { user } = useSession();
  const [snapshot, setSnapshot] = useState<SetupSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadSnapshot().then((next) => {
      if (active) setSnapshot(next);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [reload]);

  const steps = useMemo(() => buildGettingStartedSteps(snapshot, user?.fullName, user?.enabledModules), [snapshot, user?.fullName, user?.enabledModules]);

  const completed = steps.filter((step) => step.status === "done").length;
  const next = steps.find((step) => step.status !== "done");
  const setupComplete = steps.every((step) => step.status === "done");

  const firstName = user?.fullName.trim().split(/\s+/)[0] || "there";
  const workspaceName = snapshot?.company?.legal_name || user?.workspaceName || "your workspace";
  const readinessChecks = buildGoLiveChecks(snapshot, user?.enabledModules);
  const checksComplete = readinessChecks.filter((item) => item.status === "done").length;
  const displayCount = (value: number | null | undefined) =>
    loading ? "Checking…" : value == null ? "Could not verify" : value;

  return <main className="setup-journey getting-started-journey">
    <div className="sj-dashboard">
      <section className="sj-checklist-panel" aria-label="Seven setup steps">
        <div className="sj-welcome">
          <div className="sj-welcome-copy">
            <span className="sj-eyebrow">YOUR WORKSPACE SETUP</span>
            <h1>Welcome, {firstName}. Let’s get {workspaceName} ready for payroll.</h1>
            <p>Follow the {steps.length} steps in order. Each one opens the workspace screen you need.</p>
          </div>
          <button className="secondary-button sj-refresh-button" type="button" disabled={loading} onClick={() => setReload((value) => value + 1)}><RefreshCw size={14} />Refresh status</button>
          <div className="sj-progress-inline">
            <div className="sj-progress-inline-copy">
              <strong>{loading ? "Checking saved setup…" : `${completed} of ${steps.length} steps complete`}</strong>
              <span>{next ? `Next: ${next.title}` : "All setup steps are complete."}</span>
            </div>
            <div className="sj-progress-track" role="progressbar" aria-label="Getting started" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={completed}><span style={{ width: `${(completed / steps.length) * 100}%` }} /></div>
            {setupComplete
              ? <Link className="primary-button" href="/">Go to dashboard<ArrowRight size={14} /></Link>
              : next?.actions[0] && <Link className="primary-button" href={next.actions[0].href} onClick={fromChecklist}>{next.status === "unknown" ? "Check next step" : "Continue setup"}<ArrowRight size={14} /></Link>}
          </div>
        </div>
        <div className="sj-step-list">
          {steps.map((step) => <article className={`sj-step-card is-${step.status}`} key={step.number}>
            <div className="sj-step-marker"><StepIcon status={step.status} number={step.number} /></div>
            <div className="sj-step-content">
              <div className="sj-step-title">
                <h3>{step.title}</h3>
                <span className="sj-step-reference">{step.reference}</span>
                {step.status !== "todo" && <StatusPill status={step.status} />}
              </div>
              <p>{step.detail}</p>
              <ActionLinks actions={step.actions} />
            </div>
            {step.actions[0] && <Link className="sj-step-start" href={step.actions[0].href} onClick={fromChecklist}>
              {step.status === "done" ? "Review" : step.status === "unknown" ? "Check" : "Start"}
            </Link>}
            {step.status === "done" && !step.actions[0] && <Check className="sj-done-check" size={17} aria-label="Completed" />}
          </article>)}
        </div>
        <p className="sj-data-note" role="note">Status checks use saved setup records. A missing response is shown as “Could not verify,” not as completed.</p>
      </section>
      <aside className="sj-side-panel" aria-label="Payroll setup context">
        <section className="sj-summary-card sj-first-payroll">
          <span className="sj-eyebrow">PAYROLL SETUP</span>
          <h2>Your first payroll</h2>
          <dl className="sj-summary-stats">
            <div><dt>Employees</dt><dd>{displayCount(snapshot?.employees)}</dd></div>
            <div><dt>Pay groups</dt><dd>{displayCount(snapshot?.payGroups)}</dd></div>
            <div><dt>Payroll periods</dt><dd>{displayCount(snapshot?.payPeriods)}</dd></div>
          </dl>
          <div className="sj-readiness-line">
            <span>{loading ? "Checking readiness…" : `${checksComplete} of ${readinessChecks.length} readiness checks complete`}</span>
            <Link href="/go-live-check" aria-label="Review payroll readiness"><ArrowRight size={14} /></Link>
          </div>
        </section>
        <section className="sj-summary-card sj-who-card">
          <span className="sj-eyebrow">SHARED RESPONSIBILITY</span>
          <h2>Who does what</h2>
          <div className="sj-role-list">
            {setupRoleGuidance.map((item) => <div key={item.role}>
              <strong>{item.role}</strong>
              <span>{item.responsibility}</span>
            </div>)}
          </div>
          <p>This is setup guidance only; access follows each person’s assigned permissions.</p>
        </section>
        <section className="sj-help-card">
          <span className="sj-eyebrow">HERE IF YOU NEED US</span>
          <h2>Need help?</h2>
          <p>Contact the ZefoHR support team if you need help preparing your workspace.</p>
          <a className="sj-help-link" href="mailto:support@zefohr.com">Contact support<ArrowRight size={14} /></a>
        </section>
      </aside>
    </div>
  </main>;
}

const completedSetups = new Set<string>();

export function SetupCompletionGate({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const cacheKey = `${user?.tenantId}:${user?.id}`;
  const [setupComplete, setSetupComplete] = useState<boolean | null>(() => completedSetups.has(cacheKey) || null);

  useEffect(() => {
    if (completedSetups.has(cacheKey)) return;
    let active = true;
    setSetupComplete(null);
    void loadSnapshot().then((snapshot) => {
      if (active) {
        const complete = buildGettingStartedSteps(snapshot, user?.fullName, user?.enabledModules)
          .every((step) => step.status === "done");
        if (complete) completedSetups.add(cacheKey);
        setSetupComplete(complete);
      }
    }).catch(() => {
      if (active) setSetupComplete(false);
    });
    return () => { active = false; };
  }, [user?.id, user?.fullName, user?.activeRoleCode]);

  if (setupComplete === null) return <LoadingState />;
  if (!setupComplete) return <Redirect to="/getting-started" />;
  return <>{children}</>;
}

export function GoLiveCheckPage() {
  const [snapshot, setSnapshot] = useState<SetupSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadSnapshot().then((next) => {
      if (active) setSnapshot(next);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [reload]);

  const { user } = useSession();
  const checks = useMemo(() => buildGoLiveChecks(snapshot, user?.enabledModules), [snapshot, user?.enabledModules]);

  const ready = checks.every((item) => item.status === "done");
  const completed = checks.filter((item) => item.status === "done").length;
  return <main className="setup-journey go-live-journey">
    <PageHeading title="Go-live check" description="Review the saved setup that payroll depends on before processing your first run."
      action={<button className="secondary-button" type="button" disabled={loading} onClick={() => setReload((value) => value + 1)}><RefreshCw size={14} />Refresh status</button>} />
    <section className={`gl-summary ${ready ? "is-ready" : "is-blocked"}`}>
      <div className="gl-summary-icon">{ready ? <CircleCheck size={22} /> : <CircleAlert size={22} />}</div>
      <div className="gl-summary-copy">
        <span className="sj-eyebrow">FIRST PAYROLL READINESS</span>
        <h2>{loading ? "Checking saved setup…" : ready ? "Your setup is ready for review" : "Complete the open checks first"}</h2>
        <p>{loading ? "Reading company and payroll records." : `${completed} of ${checks.length} required checks are complete. Unverified items stay open until their saved data can be confirmed.`}</p>
      </div>
      <span className="gl-summary-count">{completed}<small> / {checks.length}</small></span>
    </section>
    <section className="sj-progress-panel gl-progress" aria-label="Payroll readiness">
      <div className="sj-progress-copy"><strong>{completed} of {checks.length} checks complete</strong><span>{ready ? "Review the payroll period before processing." : "Open an item below to finish its setup."}</span></div>
      <div className="sj-progress-track" role="progressbar" aria-label="Payroll readiness checks" aria-valuemin={0} aria-valuemax={checks.length} aria-valuenow={completed}><span style={{ width: `${(completed / checks.length) * 100}%` }} /></div>
      {ready
        ? <Link className="primary-button" href={setupLinks.payrollRun}>Review payroll<ArrowRight size={14} /></Link>
        : <Link className="primary-button" href="/company-setup">Finish setup<ArrowRight size={14} /></Link>}
    </section>
    <section className="gl-check-list" aria-label="Required go-live checks">
      {checks.map((item, index) => <article className={`gl-check-card is-${item.status}`} key={item.label}>
        <span className="gl-check-index">{item.status === "done" ? <Check size={15} /> : index + 1}</span>
        <div className="gl-check-copy"><div className="csf-step-title"><h2>{item.label}</h2><StatusPill status={item.status} /></div><p>{item.detail}</p></div>
        <Link className="secondary-button csf-open-link" href={item.href} onClick={() => rememberSetupStep("/go-live-check", "Go-live check")}>{item.status === "done" ? "Review" : "Open"}<ArrowRight size={13} /></Link>
      </article>)}
    </section>
    <p className="sj-data-note" role="note">This checklist verifies configured records only. It does not replace legal review or validate statutory values against external notifications.</p>
  </main>;
}
