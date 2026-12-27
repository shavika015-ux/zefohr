import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { api } from "../../lib/api";
import { StateLevyPanel, levyLabel, levySummary, type LevyMaster } from "../../modules/payroll/pages/state-levies";
import { appliesToday, lwfStandard, ptStandard, stateCode, stateKey, statesWithoutRates, type LevyType } from "../../modules/payroll/pages/state-levy-rates";
import { StatutoryContributionsPanel } from "../../modules/payroll/pages/statutory-contributions";
import {
  Checks, Radios, ReadOnly, SavedOnlyNote, Section, Select, StepShell, Text, errorText, listLocations, money, useAction, useForm,
  type Location, type Row, type StepContext,
} from "./ui";

type Rule = { wage_ceiling: string | null; employee_rate: string; employer_rate: string; epf_rate: string | null; eps_rate: string | null; status: string; effective_from: string; effective_to: string | null };

function rateLabel(rate: string | null | undefined) {
  return rate == null ? "" : `${Number(rate).toLocaleString("en-IN", { maximumFractionDigits: 4 })}%`;
}

// Temporary choices until these lists are managed by an administrator.
const PF_EMPLOYEE_RATES = ["12", "10"];
const ESI_EMPLOYEE_RATES = ["0.75", "0"];
const ESI_CEILINGS = ["21000", "25000"];

/** A blank saved value follows the statutory master. */
function MasterSelect({ label, value, master, choices, format, onChange }: {
  label: string; value: string; master: string | null | undefined; choices: string[]; format: (value: number) => string; onChange: (value: string) => void;
}) {
  const fromMaster = master == null || master === "" ? "" : String(Number(master));
  const values = [...new Set([fromMaster, ...choices, value].filter(Boolean))];
  return <label className="cs-field"><span>{label}</span>
    <select value={value || fromMaster} onChange={(event) => onChange(event.target.value === fromMaster ? "" : event.target.value)}>
      {!fromMaster && !value && <option value="">Select</option>}
      {values.map((item) => <option key={item} value={item}>{format(Number(item))}{item === fromMaster ? " · from master" : ""}</option>)}
    </select>
  </label>;
}

function useCurrentRule(type: "pf" | "esi", version: number) {
  // Undefined until the first answer arrives, so a slow or failed request is not shown as "no rates".
  const [rule, setRule] = useState<Rule | null | undefined>(undefined);
  useEffect(() => {
    const today = new Date().toLocaleDateString("en-CA");
    void api<{ item: Rule | null }>(`/hrms/payroll/setup/statutory-contributions/effective?contribution_type=${type}&date=${today}`)
      .then((result) => setRule(result.item))
      .catch(() => setRule(undefined));
  }, [type, version]);
  return rule;
}

export function useLocations() {
  const [locations, setLocations] = useState<Location[]>([]);
  useEffect(() => { void listLocations().then(setLocations).catch(() => setLocations([])); }, []);
  return locations;
}

/** Rates stay in effective-dated rules; this opens the rule editor in place. */
function RuleEditor({ type, ctx, onClose }: { type: "pf" | "esi"; ctx: StepContext; onClose: () => void }) {
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => { editor.current?.scrollIntoView({ block: "center" }); }, []);
  return <div className="cs-manage" ref={editor}><div className="cs-row-actions"><button type="button" className="cs-button" onClick={() => { onClose(); ctx.reload(); }}>Done with rates</button></div>
    <StatutoryContributionsPanel initialType={type} onSaved={(saved) => { if (saved === type) { onClose(); ctx.reload(); } }} /></div>;
}

function RatesNeeded({ name, onAdd }: { name: string; onAdd: () => void }) {
  return <p className="cs-alert" role="status">No {name} rates apply today, so this step is not complete yet. <button type="button" className="cs-link" onClick={onAdd}>Add {name} rates</button></p>;
}

function CodeField({ ctx, field, label, value, digits, onChange }: { ctx: StepContext; field: "pf_establishment_code" | "esi_code"; label: string; value: string; digits?: number; onChange: (value: string) => void }) {
  const saved = ctx.company?.registration_present?.[field];
  return <label className="cs-field is-wide"><span>{label}</span>
    <input value={value} maxLength={60} autoComplete="off" inputMode={digits ? "numeric" : undefined} placeholder={saved ? "On file · enter to replace" : ""}
      onChange={(event) => onChange(digits ? event.target.value.replace(/\D/g, "").slice(0, digits) : event.target.value)} />
    {digits && (value || !saved) && <small className={value.length === digits ? "is-ok" : undefined}>{value.length === digits ? `✓ ${digits} digits` : `${value.length} of ${digits} digits · numbers only`}</small>}
    {saved && !value && <small className="is-ok">✓ Saved (hidden)</small>}
  </label>;
}

/** The dashboard skips the branch-code check only for an exact "No", so this is a list rather than free text. */
function YesNo({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const known = ["Yes", "No"].find((item) => item.toLowerCase() === value.trim().toLowerCase());
  return <select className="cs-cell" aria-label={label} value={known ?? value} onChange={(event) => onChange(event.target.value)}>
    {!known && <option value={value}>{value ? `${value} · saved value` : "Select"}</option>}
    <option value="Yes">Yes</option><option value="No">No</option>
  </select>;
}

function LocationRows({ form, locations, columns, yesNo = [] }: { form: ReturnType<typeof useForm>; locations: Location[]; columns: Array<[string, string, string]>; yesNo?: string[] }) {
  const rows = (form.data.by_location as Record<string, Row> | undefined) ?? {};
  return <div className="cs-table-wrap"><table className="cs-table">
    <thead><tr><th>Location</th>{columns.map(([key, label]) => <th key={key}>{label}</th>)}<th>Employees</th></tr></thead>
    <tbody>
      {!locations.length && <tr><td colSpan={columns.length + 2}>Add work locations in step 3 first.</td></tr>}
      {locations.map((item) => <tr key={item.id}><td>{item.name}</td>{columns.map(([key, label, fallback]) => <td key={key}>{yesNo.includes(key)
        ? <YesNo label={`${item.name} ${label}`} value={String(rows[item.id]?.[key] ?? "")}
          onChange={(value) => form.set("by_location", { ...rows, [item.id]: { ...rows[item.id], [key]: value } })} />
        : <input className="cs-cell" aria-label={`${item.name} ${label}`} maxLength={80} value={String(rows[item.id]?.[key] ?? "")} placeholder={fallback}
          onChange={(event) => form.set("by_location", { ...rows, [item.id]: { ...rows[item.id], [key]: event.target.value } })} />}
      </td>)}<td>{item.employee_count == null ? "—" : item.employee_count.toLocaleString("en-IN")}</td></tr>)}
    </tbody>
  </table></div>;
}

export function PfStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "pf", {
    employer_in_ctc: false, allow_vpf: false, prorate_cap: false, arrear_ecr: false, stop_eps_58: false, no_eps_new: false, monthly_ecr: false, uan_file: false, exit_file: false, no_cap_international: false, kyc_warning: false,
  });
  const [code, setCode] = useState("");
  const [wage, setWage] = useState("");
  const [managing, setManaging] = useState(false);
  const rule = useCurrentRule("pf", managing ? 0 : 1);
  const locations = useLocations();
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    if (code.trim()) await ctx.updateCompany({ pf_establishment_code: code.trim() });
    await ctx.save("pf", form.data);
    if (rule === null) { setManaging(true); return; }
    ctx.next();
  });
  const amount = Number(wage) || 0;
  const base = rule?.wage_ceiling ? Math.min(amount, Number(rule.wage_ceiling)) : amount;
  const employeeRate = form.str("employee_rate") || rule?.employee_rate;
  const employee = rule ? (form.str("employee_on") === "Actual PF wage" ? amount : base) * Number(employeeRate) / 100 : 0;
  const employer = rule ? (form.str("employer_on") === "Actual PF wage" ? amount : base) * Number(rule.employer_rate) / 100 : 0;
  const pension = rule?.eps_rate != null ? base * Number(rule.eps_rate) / 100 : null;
  const employerEpf = pension == null ? null : Math.max(0, employer - pension);

  return <StepShell ctx={ctx} title="Provident Fund" busy={busy} error={error} onSave={submit} aside={<div className="cs-card is-test">
    <h3>Test a salary</h3>
    <label className="cs-field"><span>PF wage</span><input type="number" min="0" value={wage} onChange={(event) => setWage(event.target.value)} /></label>
    <dl>
      <div><dt>Employee EPF{rule ? ` · ${rateLabel(employeeRate)}` : ""}</dt><dd>{rule ? money(employee) : "Not configured"}</dd></div>
      <div><dt>Employer share{rule ? ` · ${rateLabel(rule.employer_rate)}` : ""}</dt><dd>{rule ? money(employer) : "Not configured"}</dd></div>
      <div><dt>Employer EPS{rule?.eps_rate != null ? ` · ${rateLabel(rule.eps_rate)}` : ""}</dt><dd>{pension == null ? "Not configured" : money(pension)}</dd></div>
      <div><dt>Employer EPF remainder</dt><dd>{employerEpf == null ? "Not configured" : money(employerEpf)}</dd></div>
      <div><dt>EDLI</dt><dd>Not configured</dd></div>
      <div><dt>Admin charges</dt><dd>{form.str("admin_charges") || "Not configured"}</dd></div>
      <div className="is-total"><dt>Employer share subtotal</dt><dd>{rule ? money(employer) : "Not configured"}</dd></div>
    </dl>
    {rule ? <p>PF master rule effective {rule.effective_from.slice(0, 10)}{rule.wage_ceiling ? ` · wage ceiling ${money(Number(rule.wage_ceiling))}` : ""}.</p>
      : <p>Add an active PF rule in the master to populate the rates.</p>}
    <p>EDLI, age-based EPS exceptions, and admin charges are not calculated in this estimate.</p>
  </div>}>
    <Section letter="A" title="Registration">
      <div className="cs-grid cols-4">
        <CodeField ctx={ctx} field="pf_establishment_code" label="Establishment code" value={code} onChange={setCode} />
        <Text form={form} name="covered_since" label="Covered since" type="date" />
        <Select form={form} name="establishment_type" label="Type" />
      </div>
      <LocationRows form={form} locations={locations} columns={[["files_under", "Files under", "Main code"]]} />
    </Section>
    <Section letter="B" title="Contribution" action={<button type="button" className="cs-button" onClick={() => setManaging(true)}>Manage rates</button>}>
      {managing ? <RuleEditor type="pf" ctx={ctx} onClose={() => setManaging(false)} /> : rule === null && <RatesNeeded name="PF" onAdd={() => setManaging(true)} />}
      <div className="cs-grid cols-4">
        <MasterSelect label="Employee rate · PF" value={form.str("employee_rate")} master={rule?.employee_rate}
          choices={PF_EMPLOYEE_RATES} format={(rate) => rateLabel(String(rate))} onChange={(rate) => form.set("employee_rate", rate)} />
        <Select form={form} name="employee_on" label="Employee on" />
        <Select form={form} name="employer_on" label="Employer on" />
        <Text form={form} name="admin_charges" label="Admin charges" />
      </div>
      <p className="cs-note">The employee rate starts from the currently effective PF rule in the Statutory Contributions master. A different choice is saved for this setup step only and does not change the master.</p>
      <Checks form={form} items={[["employer_in_ctc", "Employer PF is part of CTC"], ["charges_in_ctc", "EDLI and admin charges in CTC"], ["allow_vpf", "Allow VPF on request"], ["wage_override", "Per-employee override of PF wage"]]} />
    </Section>
    <Section letter="C" title="PF wage">
      <Radios form={form} name="pf_wage_basis" label="PF wage basis" />
      <Checks form={form} columns={1} items={[["prorate_cap", "With loss of pay, pro-rate the wage ceiling by paid days"], ["arrear_ecr", "Arrears from salary revisions: deduct PF and file arrear ECR"]]} />
    </Section>
    <Section letter="D" title="Pension (EPS) rules">
      <Checks form={form} columns={1} items={[["stop_eps_58", "Apply the configured EPS age limit and move the employer share to EPF"], ["no_eps_new", "Apply approved EPS eligibility rules for new members"], ["higher_pension", "Allow higher pension on actual wages when the member has a valid joint option"]]} />
    </Section>
    <Section letter="E" title="Filing and checks">
      <Checks form={form} items={[["monthly_ecr", "Prepare a monthly ECR file"], ["uan_file", "Prepare a UAN bulk-generation file for joiners"], ["exit_file", "Prepare an exit-date file for leavers"], ["no_cap_international", "Apply the approved international-worker wage rule"], ["kyc_warning", "Warn when UAN, Aadhaar or bank KYC is not seeded"], ["block_unfiled", "Block pay run if the previous ECR is not filed"]]} />
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}

export function EsiStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "esi", { overtime_counts: false, skip_low_wage: false, round_up: false, monthly_file: false, register_joiners: false, family_details: false, flag_near: false, disability_ceiling: "25000", low_wage_limit: "176" });
  const [code, setCode] = useState("");
  const [gross, setGross] = useState("");
  const [paidDays, setPaidDays] = useState("26");
  const [disability, setDisability] = useState(false);
  const [managing, setManaging] = useState(false);
  const rule = useCurrentRule("esi", managing ? 0 : 1);
  const locations = useLocations();
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    if (code.trim() && !/^\d{17}$/.test(code.trim())) throw new Error(`The ESI employer code needs 17 digits. You have entered ${code.trim().length}. Letters, spaces and hyphens are not counted.`);
    const needed: Array<[string, string, string, boolean]> = [
      ["skip_low_wage", "low_wage_limit", "Enter the daily wage up to which the employee share is skipped.", false],
      ["register_joiners", "joiner_days", "Enter the number of days allowed to register a joiner.", true],
      ["flag_near", "near_margin", "Enter how close to the ceiling an employee should be flagged.", false],
    ];
    for (const [check, field, message, whole] of needed) {
      const value = Number(form.str(field));
      if (form.on(check) && !(value > 0 && (!whole || Number.isInteger(value)))) throw new Error(message);
    }
    if (form.str("disability_ceiling") && !(Number(form.str("disability_ceiling")) > 0)) throw new Error("Enter a valid ceiling for employees with a disability.");
    if (code.trim()) await ctx.updateCompany({ esi_code: code.trim() });
    await ctx.save("esi", form.data);
    if (rule === null) { setManaging(true); return; }
    ctx.next();
  });
  const amount = Number(gross) || 0;
  const employeeRate = form.str("employee_rate") || rule?.employee_rate || "0";
  const ceiling = (disability && form.str("disability_ceiling")) || form.str("wage_ceiling") || rule?.wage_ceiling;
  const covered = !ceiling || amount <= Number(ceiling);
  const share = (rate: string) => covered ? Math.ceil(amount * Number(rate) / 100) : 0;
  const lowWage = form.on("skip_low_wage") && amount > 0 && Number(paidDays) > 0 && amount / Number(paidDays) <= Number(form.str("low_wage_limit"));
  const employeeShare = lowWage ? 0 : share(employeeRate);
  const month = new Date().getMonth();
  const firstHalf = month >= 3 && month <= 8;

  return <StepShell ctx={ctx} title="Employees' State Insurance" busy={busy} error={error} onSave={submit} aside={<div className="cs-card is-test">
    <h3>Test a salary</h3>
    <label className="cs-field"><span>Gross for ESI</span><input type="number" min="0" value={gross} onChange={(event) => setGross(event.target.value)} /></label>
    <label className="cs-field"><span>Days paid</span><input type="number" min="1" max="31" value={paidDays} onChange={(event) => setPaidDays(event.target.value)} /></label>
    <div className="cs-checks is-single"><label><input type="checkbox" checked={disability} onChange={(event) => setDisability(event.target.checked)} /><span>Employee with a disability</span></label></div>
    {rule ? <><dl><div><dt>Employee {Number(employeeRate)}%</dt><dd>{money(employeeShare)}</dd></div><div><dt>Employer {Number(rule.employer_rate)}%</dt><dd>{money(share(rule.employer_rate))}</dd></div>
      <div className="is-total"><dt>Deposit for this employee</dt><dd>{money(employeeShare + share(rule.employer_rate))}</dd></div></dl>{covered && lowWage && <p>The daily wage is within the limit, so only the employer pays.</p>}{!covered && <p>Above the wage ceiling: not covered, unless already covered this period.</p>}</>
      : <p>Add your ESI rates to see an estimate.</p>}
  </div>}>
    <Section letter="A" title="Registration and coverage by location">
      <div className="cs-grid cols-4">
        <CodeField ctx={ctx} field="esi_code" label="Employer code (17 digits)" digits={17} value={code} onChange={setCode} />
        <Text form={form} name="covered_since" label="Covered since" type="date" />
        <Select form={form} name="applies_to" label="Applies to" />
      </div>
      <LocationRows form={form} locations={locations} columns={[["implemented", "ESI implemented area", "Yes / No"], ["branch_code", "Branch code", "Enter code"], ["dispensary", "Dispensary", "—"]]} yesNo={["implemented"]} />
      <p className="cs-note">Enter a branch code for every location in an ESI implemented area. The admin dashboard lists the ones that are missing.</p>
    </Section>
    <Section letter="B" title="Rates and wage ceiling" action={<button type="button" className="cs-button" onClick={() => setManaging(true)}>Manage rates</button>}>
      {managing ? <RuleEditor type="esi" ctx={ctx} onClose={() => setManaging(false)} /> : rule === null && <RatesNeeded name="ESI" onAdd={() => setManaging(true)} />}
      <div className="cs-grid cols-4">
        <MasterSelect label="Employee share · ESI" value={form.str("employee_rate")} master={rule?.employee_rate}
          choices={ESI_EMPLOYEE_RATES} format={(rate) => `${rateLabel(String(rate))} of gross`} onChange={(rate) => form.set("employee_rate", rate)} />
        <ReadOnly label="Employer share · ESI master" value={rule ? `${rateLabel(rule.employer_rate)} of gross` : "Not configured in master"} />
        <MasterSelect label="Ceiling" value={form.str("wage_ceiling")} master={rule?.wage_ceiling}
          choices={ESI_CEILINGS} format={(amount) => `${money(amount)} a month`} onChange={(amount) => form.set("wage_ceiling", amount)} />
        <Text form={form} name="disability_ceiling" label="Ceiling, disability (₹)" type="number" />
      </div>
      <p className="cs-note">Values start from the currently effective ESI rule in the Statutory Contributions master. A different choice is saved for this setup step only and does not change the master.</p>
      <Checks form={form} items={[["overtime_counts", "Overtime counts for contribution, not for coverage"], ["skip_low_wage", "Skip employee share below the configured daily-wage threshold"], ["round_up", "Round each share up to the next rupee"], ["employer_in_ctc", "Employer ESI is part of CTC"]]} />
      {form.on("skip_low_wage") && <div className="cs-grid cols-4"><Text form={form} name="low_wage_limit" label="Daily wage limit (₹)" type="number" hint="Average daily wage. ₹176 is the limit in force." /></div>}
    </Section>
    <Section letter="C" title="Contribution periods">
      <div className="cs-periods">{["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"].map((name, index) => <span key={name} className={(index < 6) === firstHalf ? "is-current" : ""}>{name}</span>)}</div>
      <p className="cs-note">An employee whose pay goes above the ceiling mid-period stays covered, and keeps contributing, until the period ends.</p>
    </Section>
    <Section letter="D" title="Filing and checks">
      <Checks form={form} items={[["monthly_file", "Prepare a monthly contribution file"], ["register_joiners", "Register new joiners within the configured period"], ["family_details", "Collect family details for the IP e-card"], ["flag_near", "Flag employees approaching the configured wage ceiling"]]} />
      {(form.on("register_joiners") || form.on("flag_near")) && <div className="cs-grid cols-4">
        {form.on("register_joiners") && <Text form={form} name="joiner_days" label="Register within (days)" type="number" placeholder="Number of days" />}
        {form.on("flag_near") && <Text form={form} name="near_margin" label="Flag when within (₹)" type="number" placeholder="For example 1000" hint="Below the wage ceiling" />}
      </div>}
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}

const LWF_MONTHS: Record<string, string> = { monthly: "every_month", half_yearly: "june_december", yearly: "december" };
const monthsCode = (months: number[]) => months.length === 12 ? "every_month" : months.join() === "6,12" ? "june_december" : months.join() === "12" ? "december" : "";

export function PtLwfStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "pt-lwf", { by_work_state: true, exemption: true, last_day_state: true, state_summary: true, on_rolls: true, wage_limits: true, due_reminder: true });
  const locations = useLocations();
  const [rules, setRules] = useState<Record<LevyType, LevyMaster[]> | null>(null);
  const [managing, setManaging] = useState<{ type: LevyType; state: string } | null>(null);
  const [remaining, setRemaining] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (managing) return;
    const load = (type: LevyType) => api<{ items: LevyMaster[] }>(`/hrms/payroll/setup/masters/${type}`).then((result) => result.items).catch(() => []);
    void Promise.all([load("professional_tax"), load("lwf")]).then(([professional_tax, lwf]) => setRules({ professional_tax, lwf }));
  }, [managing]);
  const states = [...new Set(locations.map((item) => item.state?.trim()).filter(Boolean))].sort() as string[];
  const withoutState = locations.filter((item) => !item.state?.trim()).map((item) => item.name);
  const numbers = (ctx.settings.locations?.by_location as Record<string, Row> | undefined) ?? {};
  const registration = (state: string, key: string) => locations.filter((item) => item.state?.trim() === state).map((item) => numbers[item.id]?.[key]).find(Boolean);
  const rows = (form.data.by_state as Record<string, Row> | undefined) ?? {};
  const code = (state: string, key: string) => {
    const selected = String(rows[stateKey(state)]?.[key] ?? "");
    return form.optionList(key).find((option) => option.id === selected)?.code ?? selected;
  };
  const choice = (state: string, key: string) => {
    const selected = String(rows[stateKey(state)]?.[key] ?? "");
    const options = form.optionList(key);
    return <select className="cs-cell" aria-label={`${state} ${key.replaceAll("_", " ")}`} value={selected}
      onChange={(event) => form.set("by_state", { ...rows, [stateKey(state)]: { ...rows[stateKey(state)], [key]: event.target.value } })}>
      {!options.some((option) => option.id === selected) && selected && <option value={selected}>{selected} · saved value</option>}
      <option value="">Select</option>{options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>;
  };
  const ptOff = (state: string) => code(state, "pt_deducted") === "not_levied";
  const lwfOff = (state: string) => code(state, "lwf_frequency") === "not_levied";
  const notNeeded = <span className="cs-tag">Not needed</span>;
  const current = (type: LevyType, state: string) => (rules?.[type] ?? []).filter((item) => stateCode(item.state_code) === stateCode(state) && appliesToday(item));
  const missing = (type: LevyType) => rules ? statesWithoutRates(type, states, rules[type].filter(appliesToday).map((item) => stateCode(item.state_code)), rows, ctx.options) : [];
  const rates = (type: LevyType, state: string) => {
    const active = current(type, state), any = rules?.[type].some((item) => stateCode(item.state_code) === stateCode(state));
    return <span className="cs-levy">{active.length ? <small className="is-ok">✓ {levySummary(active[0]!).split(" · ").slice(0, 2).join(" · ")}</small> : any && <span className="cs-tag is-bad">None in force today</span>}
      <button type="button" className="cs-link" aria-label={`${any ? "View" : "Add"} ${levyLabel[type]} for ${state}`} onClick={() => setManaging({ type, state })}>{any ? "View" : "Add"}</button></span>;
  };
  /** Fills only the dropdowns that are still empty. */
  const fillStandard = () => {
    const next = { ...rows };
    for (const state of states) {
      const pt = ptStandard(state), lwf = lwfStandard(state);
      const picks: Record<string, string> = {
        ...(pt ? { pt_deducted: pt === "none" ? "not_levied" : pt.period } : {}),
        ...(lwf ? lwf === "none" ? { lwf_frequency: "not_levied" } : { lwf_frequency: lwf.frequency, lwf_month: monthsCode(lwf.months) } : {}),
      };
      const row: Row = { ...next[stateKey(state)] };
      for (const [key, wanted] of Object.entries(picks)) {
        const option = form.optionList(key).find((item) => item.code === wanted);
        if (!row[key] && option) row[key] = option.id;
      }
      next[stateKey(state)] = row;
    }
    form.set("by_state", next);
  };
  const monthProblem = (state: string) => {
    if (lwfOff(state)) return "";
    const month = code(state, "lwf_month"), expected = LWF_MONTHS[code(state, "lwf_frequency")];
    if (month && expected && month !== expected) return `${state}: the LWF frequency and the "Deducted in" month do not match.`;
    const rule = current("lwf", state)[0], ruled = rule ? monthsCode(rule.contribution_months ?? []) : "";
    return month && ruled && month !== ruled ? `${state}: "Deducted in" does not match the months in its LWF rule.` : "";
  };
  const submit = () => run(async () => {
    const problem = states.map(monthProblem).find(Boolean);
    if (problem) throw new Error(problem);
    await ctx.save("pt-lwf", form.data);
    if (states.length && !missing("professional_tax").length && !missing("lwf").length) ctx.next();
    else { setRemaining(true); ctx.reload(); window.scrollTo({ top: 0 }); }
  });
  const empty = <tr><td colSpan={6}>Add work locations with a state in <Link href="/company-setup?step=3">step 3</Link> first.</td></tr>;
  const needed = (type: LevyType, what: string) => missing(type).length > 0 && <p className="cs-alert" role="status">{what} still needed for {missing(type).join(", ")}. Add them, or choose “Not levied”.</p>;
  const panel = (type: LevyType) => managing?.type === type && <StateLevyPanel key={type + managing.state} type={type} state={managing.state} onDone={() => { setManaging(null); ctx.reload(); }} />;

  return <StepShell ctx={ctx} title="Professional Tax and Labour Welfare Fund" subtitle="Listed from each location's state. Add the current slabs for every state." busy={busy} error={error} onSave={submit}
    extra={states.length > 0 && <button type="button" className="cs-button" disabled={!ctx.canEdit} onClick={fillStandard}>Use standard choices</button>}>
    {remaining && (missing("professional_tax").length > 0 || missing("lwf").length > 0) && <p className="cs-note" role="status">Your choices are saved. This step is complete once every state below has rates or is marked “Not levied”. Use Skip to continue for now.</p>}
    {withoutState.length > 0 && <p className="cs-note">{withoutState.join(", ")} {withoutState.length === 1 ? "has" : "have"} no state, so no tax can be set for {withoutState.length === 1 ? "it" : "them"}. <Link href="/company-setup?step=3">Add the state in step 3</Link></p>}
    <Section letter="A" title="Professional Tax" action={<button type="button" className="cs-button" onClick={() => setManaging({ type: "professional_tax", state: "" })}>Manage slabs</button>}>
      {needed("professional_tax", "Slabs")}
      {panel("professional_tax")}
      <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>State</th><th>Locations</th><th>Registration no.</th><th>Deducted</th><th>Return</th><th>Slabs</th></tr></thead><tbody>
        {!states.length && empty}
        {states.map((state) => <tr key={state}><td>{state}</td><td>{locations.filter((item) => item.state?.trim() === state).map((item) => item.name).join(", ")}</td>
          <td>{registration(state, "ptrc_number") ? String(registration(state, "ptrc_number")) : ptOff(state) ? notNeeded : <Link className="cs-tag is-bad" href="/company-setup?step=3">PTRC missing</Link>}</td>
          <td>{choice(state, "pt_deducted")}</td><td>{ptOff(state) ? notNeeded : choice(state, "pt_return")}</td><td>{ptOff(state) ? notNeeded : rates("professional_tax", state)}</td></tr>)}
      </tbody></table></div>
      <Checks form={form} items={[["by_work_state", "Deduct by work location's state, not home state"], ["last_day_state", "On transfer mid-month, use the state on the last working day"], ["exemption", "Per-employee exemption with reason and proof"], ["state_summary", "State-wise challan and return summary"]]} />
    </Section>
    <Section letter="B" title="Labour Welfare Fund" action={<button type="button" className="cs-button" onClick={() => setManaging({ type: "lwf", state: "" })}>Manage amounts</button>}>
      {needed("lwf", "Amounts")}
      {panel("lwf")}
      <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>State</th><th>Frequency</th><th>Deducted in</th><th>Employee / employer</th><th>Registration no.</th></tr></thead><tbody>
        {!states.length && empty}
        {states.map((state) => {
          const standard = lwfStandard(state), off = lwfOff(state);
          return <tr key={state}><td>{state}</td><td>{choice(state, "lwf_frequency")}</td>
            <td>{off ? notNeeded : <span className="cs-levy">{choice(state, "lwf_month")}{form.on("due_reminder") && standard && standard !== "none" && <small>Usually due: {standard.due}</small>}
              {monthProblem(state) && <small className="is-bad">Does not match</small>}</span>}</td>
            <td>{off ? notNeeded : rates("lwf", state)}</td><td>{off ? notNeeded : String(registration(state, "lwf_number") ?? "Optional")}</td></tr>;
        })}
      </tbody></table></div>
      <Checks form={form} items={[["on_rolls", "Deduct only from employees on rolls in the deduction month"], ["wage_limits", "Apply each state's configured wage limit and exemptions"], ["employer_in_ctc", "Show employer LWF in CTC"], ["due_reminder", "Remind me before the configured state due date"]]} />
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}
