import { useCallback, useEffect, useState, type ComponentType } from "react";
import { ArrowRight, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Link, useLocation, useSearch } from "wouter";
import { LoadingState } from "../../components/ui";
import { COMPANY_UPDATED_EVENT } from "../../components/setup-progress";
import { rememberSetupStep } from "../../components/setup-return";
import { api } from "../../lib/api";
import { useSession } from "../../lib/session";
import { stateCode, statesWithoutRates, type LevyType } from "../../modules/payroll/pages/state-levy-rates";
import { loadSnapshot, type SetupSnapshot } from "../setup-journey";
import { DetailsStep, LocationsStep, TaxStep, monthOptions } from "./steps-company";
import { BonusGratuityStep } from "./step-bonus-gratuity";
import { EsiStep, PfStep, PtLwfStep } from "./steps-compliance";
import { MinimumWagesStep } from "./step-minimum-wages";
import { PortalStep } from "./step-portal";
import { EmployeesStep, YtdStep } from "./steps-golive";
import { ComponentsStep, PayCycleStep } from "./steps-payroll";
import { errorText, updateOrCreateCompany, type Data, type Row, type Settings, type SetupOption, type StepContext } from "./ui";
import "../../modules/core/components/admin-dashboard.css";
import "./company-setup.css";

type Group = "Company" | "Payroll rules" | "Compliance" | "Go live";
type Definition = {
  key: string; chip: string; title: string; group: Group; minutes: number; needed?: boolean;
  Screen: ComponentType<{ ctx: StepContext }>;
  done: (snapshot: SetupSnapshot, settings: Settings, options?: SetupOption[], wageStates?: string[]) => boolean;
};
/** Location states still waiting for a rule; null when that cannot be told yet. */
function missingStates(type: LevyType, s: SetupSnapshot, settings: Settings, options: SetupOption[]) {
  const covered = type === "lwf" ? s.lwfStates : s.ptStates;
  if (!covered || !s.locationStates?.length) return null;
  return statesWithoutRates(type, s.locationStates, covered, (settings["pt-lwf"]?.by_state ?? {}) as Record<string, Row>, options);
}
const statesWithoutWages = (s: SetupSnapshot, wageStates: string[]) => {
  const covered = wageStates.map(stateCode);
  return (s.locationStates ?? []).filter((state) => !covered.includes(stateCode(state)));
};
const positive = (value: number | null) => (value ?? 0) > 0;
/** Settled when a rule is in force, or when the company said it does not apply. */
function benefitState(type: "bonus" | "gratuity", s: SetupSnapshot, settings: Settings) {
  const applies = settings["bonus-gratuity"]?.[`${type}_applies`];
  if (typeof applies !== "boolean") return "none";
  return !applies || positive(type === "bonus" ? s.bonusRules : s.gratuityRules) ? "ok" : "warn";
}

const STEPS: Definition[] = [
  { key: "details", chip: "Details", title: "Company details", group: "Company", minutes: 2, needed: true, Screen: DetailsStep, done: (s) => Boolean(s.company?.legal_name && s.company.registered_address && s.company.registered_country_code) },
  { key: "tax", chip: "Tax details", title: "Tax details", group: "Company", minutes: 3, needed: true, Screen: TaxStep, done: (s) => Boolean(s.company?.registration_present?.pan && s.company.registration_present.tan) },
  { key: "locations", chip: "Locations", title: "Locations and registrations", group: "Company", minutes: 4, needed: true, Screen: LocationsStep, done: (s) => positive(s.locations) },
  { key: "pay-cycle", chip: "Pay cycle", title: "Pay cycle", group: "Payroll rules", minutes: 2, needed: true, Screen: PayCycleStep, done: (s) => positive(s.payGroups) && positive(s.payPeriods) },
  { key: "components", chip: "Components", title: "Salary components and templates", group: "Payroll rules", minutes: 4, needed: true, Screen: ComponentsStep, done: (s, settings) => positive(s.payComponents) && positive(s.salaryStructures) && Boolean(settings.components?.salary_template_id && settings.components?.test_annual_ctc) },
  { key: "pf", chip: "PF", title: "Provident Fund", group: "Compliance", minutes: 3, Screen: PfStep, done: (s) => positive(s.pfRules) },
  { key: "esi", chip: "ESI", title: "ESI", group: "Compliance", minutes: 2, Screen: EsiStep, done: (s) => positive(s.esiRules) },
  { key: "pt-lwf", chip: "PT and LWF", title: "PT and LWF", group: "Compliance", minutes: 1, Screen: PtLwfStep, done: (s, settings, options = []) => (["professional_tax", "lwf"] as const).every((type) => missingStates(type, s, settings, options)?.length === 0) },
  { key: "minimum-wages", chip: "Min. wages", title: "Minimum wages", group: "Compliance", minutes: 3, Screen: MinimumWagesStep, done: (s, _, __, wageStates = []) => Boolean(s.locationStates?.length) && !statesWithoutWages(s, wageStates).length },
  { key: "bonus-gratuity", chip: "Bonus, gratuity", title: "Bonus and gratuity", group: "Compliance", minutes: 3, Screen: BonusGratuityStep, done: (s, settings) => (["bonus", "gratuity"] as const).every((type) => benefitState(type, s, settings) === "ok") },
  { key: "portal", chip: "Portal", title: "Portal and IT declarations", group: "Go live", minutes: 2, Screen: PortalStep, done: (_, settings) => Boolean(settings.portal) },
  { key: "employees", chip: "Employees", title: "Employees – Excel, one by one, or invite", group: "Go live", minutes: 5, needed: true, Screen: EmployeesStep, done: (s) => positive(s.employees) },
  { key: "ytd-import", chip: "YTD import", title: "YTD import: pay, TDS, PF, ESI, PT", group: "Go live", minutes: 5, needed: true, Screen: YtdStep, done: (_, settings, options = []) =>
    settings.details?.payroll_history === "First payroll will be on ZefoHR" ||
    options.some((item) => item.code === "first_payroll" && item.id === settings.details?.payroll_history) },
];
const GROUPS: Group[] = ["Company", "Payroll rules", "Compliance", "Go live"];

type Tone = "ok" | "warn" | "bad" | "none";
function readiness(s: SetupSnapshot, settings: Settings, done: boolean[], options: SetupOption[], wageStates: string[]): Array<{ label: string; detail: string; tone: Tone; step: string }> {
  const registered = s.company?.registration_present ?? {};
  const fund = (label: string, step: string, code: boolean, rule: boolean) => ({ label, step,
    tone: (code && rule ? "ok" : code || rule ? "warn" : "bad") as Tone,
    detail: code && rule ? "Code and rates added" : code ? "Rates not added" : rule ? "Registration code missing" : "Not set up yet" });
  const levy = (label: string, type: LevyType, what: string) => {
    const missing = missingStates(type, s, settings, options), total = s.locationStates?.length ?? 0;
    return { label, step: "pt-lwf", tone: (!missing || missing.length === total ? "bad" : missing.length ? "warn" : "ok") as Tone,
      detail: !missing ? "Not set up yet" : missing.length ? `${what} missing for ${missing.length} of ${total} states` : "All states covered" };
  };
  const wageGaps = statesWithoutWages(s, wageStates).length, wageTotal = s.locationStates?.length ?? 0;
  const benefit = (label: string, type: "bonus" | "gratuity") => {
    const tone: Tone = benefitState(type, s, settings);
    return { label, step: "bonus-gratuity", tone, detail: tone === "none" ? "Not set" : tone === "warn" ? "Rule not added"
      : settings["bonus-gratuity"]?.[`${type}_applies`] ? "Rule in force" : "Does not apply" };
  };
  return [
    { label: "TDS and Form 138", step: "tax", tone: done[1] ? "ok" : "warn", detail: done[1] ? "PAN and TAN added" : "PAN or TAN missing" },
    fund("Provident Fund", "pf", Boolean(registered.pf_establishment_code), positive(s.pfRules)),
    fund("ESI", "esi", Boolean(registered.esi_code), positive(s.esiRules)),
    levy("Professional Tax", "professional_tax", "Slabs"),
    levy("Labour Welfare Fund", "lwf", "Amounts"),
    { label: "Minimum wages", step: "minimum-wages", tone: !wageTotal || wageGaps === wageTotal ? "bad" : wageGaps ? "warn" : "ok",
      detail: !wageTotal || wageGaps === wageTotal ? "Rates not added" : wageGaps ? `Rates missing for ${wageGaps} of ${wageTotal} states` : "All states covered" },
    benefit("Statutory bonus", "bonus"),
    benefit("Gratuity", "gratuity"),
  ];
}

export function CompanySetupFlowPage() {
  const { user } = useSession();
  const [, navigate] = useLocation();
  const search = useSearch();
  const [snapshot, setSnapshot] = useState<SetupSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [validatedSteps, setValidatedSteps] = useState<string[]>([]);
  const [wageStates, setWageStates] = useState<string[]>([]);
  const [options, setOptions] = useState<SetupOption[]>([]);
  const [sensitive, setSensitive] = useState<{ responsible_person_pan: boolean }>({ responsible_person_pan: false });
  const [sensitiveStorageReady, setSensitiveStorageReady] = useState(false);
  const [storageReady, setStorageReady] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  const requested = Number(new URLSearchParams(search).get("step"));
  const chosen = Number.isInteger(requested) && requested >= 1 && requested <= STEPS.length ? requested - 1 : null;

  useEffect(() => {
    let active = true;
    void Promise.all([
      loadSnapshot(),
      api<{ ready?: boolean; items: Settings; validatedSteps?: string[]; domainCounts?: { minimumWageStates?: string[] }; sensitive?: { responsible_person_pan?: boolean }; sensitiveStorageReady?: boolean }>("/hrms/company-setup"),
      api<{ items: SetupOption[] }>("/hrms/company-setup/options"),
    ])
      .then(([next, stored, optionCatalog]) => {
        if (!active) return;
        setSnapshot(next); setSettings(stored.items ?? {});
        setValidatedSteps(stored.validatedSteps ?? []);
        setWageStates(stored.domainCounts?.minimumWageStates ?? []);
        setOptions(optionCatalog.items ?? []);
        setSensitive({ responsible_person_pan: stored.sensitive?.responsible_person_pan === true });
        setSensitiveStorageReady(stored.sensitiveStorageReady === true);
        setStorageReady(stored.ready !== false); setLoadError("");
      })
      .catch((problem) => { if (active) setLoadError(errorText(problem)); });
    return () => { active = false; };
  }, [version, chosen]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [chosen]);

  if (!snapshot || !settings) return <main className="company-setup">{loadError
    ? <p className="cs-alert" role="alert">{loadError} <button type="button" className="cs-link" onClick={reload}>Retry</button></p>
    : <LoadingState label="Loading company setup…" />}</main>;

  const done = STEPS.map((step) => validatedSteps.includes(step.key) && step.done(snapshot, settings, options, wageStates));
  const completed = done.filter(Boolean).length;
  // A new company starts on the details form; saving it continues to tax details.
  const active = chosen ?? (done[0] ? null : 0);
  const open = (index: number | null) => navigate(index === null ? "/company-setup" : `/company-setup?step=${index + 1}`);
  const checks = readiness(snapshot, settings, done, options, wageStates);
  const nextIndex = done.findIndex((value) => !value);

  const context = (index: number): StepContext => ({
    number: index + 1,
    group: STEPS[index]!.group,
    snapshot, settings,
    options,
    company: snapshot.company,
    sensitive,
    sensitiveStorageReady,
    canEdit: Boolean(user?.permissionCodes?.includes("hrms.masters.edit")),
    firstName: user?.fullName.trim().split(/\s+/)[0] || "there",
    reload,
    save: async (step: string, data: Data) => {
      await api(`/hrms/company-setup/${step}`, { method: "PUT", body: JSON.stringify({ data }) });
      setSettings((current) => ({ ...current, [step]: data }));
      setValidatedSteps((current) => current.includes(step) ? current : [...current, step]);
      window.dispatchEvent(new Event(COMPANY_UPDATED_EVENT));
    },
    updateCompany: async (body) => {
      const company = await updateOrCreateCompany(snapshot.company, body);
      setSnapshot((current) => current && { ...current, company: company as SetupSnapshot["company"], companyLoaded: true });
      window.dispatchEvent(new Event(COMPANY_UPDATED_EVENT));
    },
    saveResponsiblePersonPan: async (pan: string) => {
      await api("/hrms/company-setup/responsible-person-pan", {
        method: "PUT", body: JSON.stringify({ pan }),
      });
      setSensitive({ responsible_person_pan: true });
    },
    skip: () => index === STEPS.length - 1 ? navigate("/go-live-check") : open(index + 1),
    next: () => { reload(); open(index === 0 ? 1 : index + 1); },
  });

  const monthValue = String(settings["pay-cycle"]?.first_pay_run ?? settings.details?.first_pay_run ?? monthOptions(0, 0)[0]);
  const month = options.find((item) => item.id === monthValue)?.name ?? monthValue;
  const remaining = STEPS.filter((step, index) => step.needed && !done[index]).length;
  const minutes = STEPS.reduce((total, step, index) => total + (done[index] ? 0 : step.minutes), 0);
  const selected = active === null ? null : STEPS[active]!;
  const mobileAnchor = active ?? (nextIndex >= 0 ? nextIndex : STEPS.length - 1);
  const mobileGroup = STEPS[mobileAnchor]!.group;
  const mobileGroupIndex = GROUPS.indexOf(mobileGroup);
  const mobileGroupSteps = STEPS.map((step, index) => ({ step, index })).filter(({ step }) => step.group === mobileGroup);
  const openMobileGroup = (groupIndex: number, direction: "previous" | "next") => {
    const group = GROUPS[groupIndex];
    if (!group) return;
    const groupSteps = STEPS.map((step, index) => ({ step, index })).filter(({ step }) => step.group === group);
    const target = direction === "previous" ? groupSteps.at(-1) : groupSteps[0];
    if (target) open(target.index);
  };

  const aside = <aside className="cs-readiness" aria-label="Compliance readiness">
    <div className="cs-readiness-title"><h3>Compliance readiness</h3><span>{checks.filter((item) => item.tone === "ok").length} of {checks.length}</span></div>
    <div className="cs-meter" aria-hidden="true">{checks.map((item) => <i key={item.label} className={`is-${item.tone}`} />)}</div>
    <ul>{checks.map((item) => <li key={item.label} className={`is-${item.tone} ${selected?.key === item.step ? "is-current" : ""}`}>
      <button type="button" onClick={() => open(STEPS.findIndex((step) => step.key === item.step))}><i aria-hidden="true" /><span><strong>{item.label}</strong><small>{item.detail}</small></span></button>
    </li>)}</ul>
    <h3 className="cs-dues-title">Upcoming dues</h3>
    <p className="cs-note">No verified tax-calendar rules are configured. Due dates are not estimated from fixed defaults.</p>
  </aside>;

  return <main className="company-setup">
    <nav className="adm-subnav" aria-label="Admin pages">
      <Link href="/">Admin dashboard</Link>
      <Link href="/team">Users and roles</Link>
      <Link href="/company-setup" aria-current="page">Company setup</Link>
      <Link href="/locations?setupReturn=locations&create=1">Locations</Link>
      <Link href="/masters/approval-workflows">Workflows</Link>
      <Link href="/settings/more">Settings</Link>
    </nav>
    <section className="cs-progress-card">
      <div className="cs-progress-row">
        <button type="button" className="cs-title" onClick={() => open(done[0] ? null : 0)}><h1>Company setup</h1></button>
        <span className="cs-progress-count-desktop">{completed} of 13 steps</span>
        <span className="cs-progress-count-mobile">{completed} of 13 steps done</span>
        <div className="cs-bar" role="progressbar" aria-label="Company setup progress" aria-valuemin={0} aria-valuemax={13} aria-valuenow={completed}><i style={{ width: `${(completed / 13) * 100}%` }} /></div>
        <a href="mailto:support@zefohr.com?subject=Free%20setup%20call">Book a free setup call</a>
      </div>
      <nav aria-label="Company setup steps">
        {GROUPS.map((group) => <div className="cs-group" key={group}>
          <span>{group}</span>
          <div>{STEPS.map((step, index) => step.group !== group ? null : <button type="button" key={step.key} aria-current={active === index ? "step" : undefined}
            className={`cs-chip ${done[index] ? "is-done" : ""} ${active === index ? "is-current" : ""}`} onClick={() => open(index)}>
            <i aria-hidden="true">{done[index] && active !== index && <Check size={9} />}</i>{step.chip}
            {!done[index] && ["pt-lwf", "minimum-wages"].includes(step.key) && <b aria-label="needs attention">!</b>}
          </button>)}</div>
        </div>)}
      </nav>
      <div className="cs-mobile-nav">
        <div className="cs-mobile-group-heading">
          <button type="button" aria-label="Previous setup group" disabled={mobileGroupIndex <= 0}
            onClick={() => openMobileGroup(mobileGroupIndex - 1, "previous")}><ChevronLeft size={17} aria-hidden="true" /></button>
          <div><strong>{mobileGroup}</strong><span>{mobileGroupSteps.filter(({ index }) => done[index]).length} of {mobileGroupSteps.length} done</span></div>
          <button type="button" aria-label="Next setup group" disabled={mobileGroupIndex >= GROUPS.length - 1}
            onClick={() => openMobileGroup(mobileGroupIndex + 1, "next")}><ChevronRight size={17} aria-hidden="true" /></button>
        </div>
        <div className="cs-mobile-chips" role="group" aria-label={`${mobileGroup} steps`}>
          {mobileGroupSteps.map(({ step, index }) => <button type="button" key={step.key} aria-current={active === index ? "step" : undefined}
            className={`cs-mobile-chip ${done[index] ? "is-done" : ""} ${active === index ? "is-current" : ""}`} onClick={() => open(index)}>
            <i aria-hidden="true">{active === index ? <b /> : done[index] ? <Check size={11} /> : null}</i>{step.chip}
          </button>)}
        </div>
      </div>
    </section>
    {!storageReady && <p className="cs-alert" role="alert">Saving setup choices needs a pending database update.</p>}
    {loadError && <p className="cs-alert" role="alert">{loadError}</p>}

    <div className={active === 0 ? "cs-layout is-first" : "cs-layout"}>
      {active !== null && selected ? <>
        <div className="cs-main" onClickCapture={() => rememberSetupStep(`/company-setup?step=${active + 1}`, `Company setup, ${selected.chip}`)}>
          <selected.Screen key={selected.key} ctx={context(active)} />
        </div>
        {active !== 0 && aside}
      </> : <>
        <section className="cs-overview" aria-labelledby="cs-overview-title">
          <div className="cs-step-head">
            <div>
              <span className="cs-eyebrow">Setup overview</span>
              <h2 id="cs-overview-title">{remaining ? `Ready for ${month} payroll in ${remaining} ${remaining === 1 ? "step" : "steps"}` : `Ready for ${month} payroll`}</h2>
              <p>First pay run {month}</p>
            </div>
            <div className="cs-step-actions">
              <button type="button" className="cs-button" onClick={() => open(12)}>Migrate from another payroll</button>
              <button type="button" className="cs-button is-primary" onClick={() => nextIndex < 0 ? navigate("/go-live-check") : open(nextIndex)}>
                {nextIndex < 0 ? "Open go-live check" : `Continue: ${STEPS[nextIndex]!.chip}`}<ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="cs-stats">
            {[["Steps done", `${completed} / 13`], ["Needed before first run", String(remaining)], ["Compliance gaps", String(checks.filter((item) => item.tone === "bad" || item.tone === "warn").length)], ["Time left", minutes ? `~ ${minutes} min` : "Done"]]
              .map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}
          </div>
          <div className="cs-groups">
            {GROUPS.map((group, position) => <article key={group}>
              <h3><i aria-hidden="true">{position + 1}</i>{group}</h3>
              <ul>{STEPS.map((step, index) => step.group !== group ? null : <li key={step.key}>
                <button type="button" onClick={() => open(index)}>
                  <span className={`cs-tag ${done[index] ? "is-ok" : index === nextIndex ? "is-next" : ""}`}>{done[index] ? "Done" : index === nextIndex ? "Next" : "To do"}</span>
                  <span>{step.title}</span>
                  <small>{done[index] ? "Edit" : `${step.minutes} min${step.needed ? " · needed" : ""}`}</small>
                </button>
              </li>)}</ul>
            </article>)}
          </div>
        </section>
        {aside}
      </>}
    </div>
  </main>;
}
