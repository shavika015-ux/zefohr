import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { PayrollAdditionalMastersPanel } from "../../modules/payroll/pages/payroll-additional-masters";
import { StatutoryContributionsPanel } from "../../modules/payroll/pages/statutory-contributions";
import { financialYear, loadGeography, type GeographyOption } from "./steps-company";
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
  const [rule, setRule] = useState<Rule | null>(null);
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    void api<{ item: Rule | null }>(`/hrms/payroll/setup/statutory-contributions/effective?contribution_type=${type}&date=${today}`)
      .then((result) => setRule(result.item))
      .catch(() => setRule(null));
  }, [type, version]);
  return rule;
}

function useLocations() {
  const [locations, setLocations] = useState<Location[]>([]);
  useEffect(() => { void listLocations().then(setLocations).catch(() => setLocations([])); }, []);
  return locations;
}

/** Rates stay in effective-dated rules; this opens the rule editor in place. */
function RuleEditor({ type, ctx, onClose }: { type: "pf" | "esi"; ctx: StepContext; onClose: () => void }) {
  return <div className="cs-manage"><div className="cs-row-actions"><button type="button" className="cs-button" onClick={() => { onClose(); ctx.reload(); }}>Done with rates</button></div>
    <StatutoryContributionsPanel initialType={type} /></div>;
}

function CodeField({ ctx, field, label, value, onChange }: { ctx: StepContext; field: "pf_establishment_code" | "esi_code"; label: string; value: string; onChange: (value: string) => void }) {
  const saved = ctx.company?.registration_present?.[field];
  return <label className="cs-field is-wide"><span>{label}</span>
    <input value={value} maxLength={60} autoComplete="off" placeholder={saved ? "On file · enter to replace" : ""} onChange={(event) => onChange(event.target.value)} />
    {saved && !value && <small className="is-ok">✓ Saved (hidden)</small>}
  </label>;
}

function LocationRows({ form, locations, columns }: { form: ReturnType<typeof useForm>; locations: Location[]; columns: Array<[string, string, string]> }) {
  const rows = (form.data.by_location as Record<string, Row> | undefined) ?? {};
  return <div className="cs-table-wrap"><table className="cs-table">
    <thead><tr><th>Location</th>{columns.map(([key, label]) => <th key={key}>{label}</th>)}<th>Employees</th></tr></thead>
    <tbody>
      {!locations.length && <tr><td colSpan={columns.length + 2}>Add work locations in step 3 first.</td></tr>}
      {locations.map((item) => <tr key={item.id}><td>{item.name}</td>{columns.map(([key, label, fallback]) => <td key={key}>
        <input className="cs-cell" aria-label={`${item.name} ${label}`} maxLength={80} value={String(rows[item.id]?.[key] ?? "")} placeholder={fallback}
          onChange={(event) => form.set("by_location", { ...rows, [item.id]: { ...rows[item.id], [key]: event.target.value } })} />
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
      <div className="cs-grid cols-4">
        <MasterSelect label="Employee rate · PF" value={form.str("employee_rate")} master={rule?.employee_rate}
          choices={PF_EMPLOYEE_RATES} format={(rate) => rateLabel(String(rate))} onChange={(rate) => form.set("employee_rate", rate)} />
        <Select form={form} name="employee_on" label="Employee on" />
        <Select form={form} name="employer_on" label="Employer on" />
        <Text form={form} name="admin_charges" label="Admin charges" />
      </div>
      <p className="cs-note">The employee rate starts from the currently effective PF rule in the Statutory Contributions master. A different choice is saved for this setup step only and does not change the master. {!rule && "No current PF rule is configured."}</p>
      <Checks form={form} items={[["employer_in_ctc", "Employer PF is part of CTC"], ["charges_in_ctc", "EDLI and admin charges in CTC"], ["allow_vpf", "Allow VPF on request"], ["wage_override", "Per-employee override of PF wage"]]} />
      {managing && <RuleEditor type="pf" ctx={ctx} onClose={() => setManaging(false)} />}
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
  const form = useForm(ctx, "esi", { overtime_counts: false, skip_low_wage: false, round_up: false, monthly_file: false, register_joiners: false, family_details: false, flag_near: false });
  const [code, setCode] = useState("");
  const [gross, setGross] = useState("");
  const [managing, setManaging] = useState(false);
  const rule = useCurrentRule("esi", managing ? 0 : 1);
  const locations = useLocations();
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    if (code.trim()) await ctx.updateCompany({ esi_code: code.trim() });
    await ctx.save("esi", form.data);
    ctx.next();
  });
  const amount = Number(gross) || 0;
  const employeeRate = form.str("employee_rate") || rule?.employee_rate || "0";
  const ceiling = form.str("wage_ceiling") || rule?.wage_ceiling;
  const covered = !ceiling || amount <= Number(ceiling);
  const share = (rate: string) => covered ? Math.ceil(amount * Number(rate) / 100) : 0;
  const month = new Date().getMonth();
  const firstHalf = month >= 3 && month <= 8;

  return <StepShell ctx={ctx} title="Employees' State Insurance" busy={busy} error={error} onSave={submit} aside={<div className="cs-card is-test">
    <h3>Test a salary</h3>
    <label className="cs-field"><span>Gross for ESI</span><input type="number" min="0" value={gross} onChange={(event) => setGross(event.target.value)} /></label>
    {rule ? <><dl><div><dt>Employee {Number(employeeRate)}%</dt><dd>{money(share(employeeRate))}</dd></div><div><dt>Employer {Number(rule.employer_rate)}%</dt><dd>{money(share(rule.employer_rate))}</dd></div>
      <div className="is-total"><dt>Deposit for this employee</dt><dd>{money(share(employeeRate) + share(rule.employer_rate))}</dd></div></dl>{!covered && <p>Above the wage ceiling: not covered, unless already covered this period.</p>}</>
      : <p>Add your ESI rates to see an estimate.</p>}
  </div>}>
    <Section letter="A" title="Registration and coverage by location">
      <div className="cs-grid cols-4">
        <CodeField ctx={ctx} field="esi_code" label="Employer code (17 digits)" value={code} onChange={setCode} />
        <Text form={form} name="covered_since" label="Covered since" type="date" />
        <Select form={form} name="applies_to" label="Applies to" />
      </div>
      <LocationRows form={form} locations={locations} columns={[["implemented", "ESI implemented area", "Yes / No"], ["branch_code", "Branch code", "Main code"], ["dispensary", "Dispensary", "—"]]} />
    </Section>
    <Section letter="B" title="Rates and wage ceiling" action={<button type="button" className="cs-button" onClick={() => setManaging(true)}>Manage rates</button>}>
      <div className="cs-grid cols-4">
        <MasterSelect label="Employee share · ESI" value={form.str("employee_rate")} master={rule?.employee_rate}
          choices={ESI_EMPLOYEE_RATES} format={(rate) => `${rateLabel(String(rate))} of gross`} onChange={(rate) => form.set("employee_rate", rate)} />
        <ReadOnly label="Employer share · ESI master" value={rule ? `${rateLabel(rule.employer_rate)} of gross` : "Not configured in master"} />
        <MasterSelect label="Ceiling" value={form.str("wage_ceiling")} master={rule?.wage_ceiling}
          choices={ESI_CEILINGS} format={(amount) => `${money(amount)} a month`} onChange={(amount) => form.set("wage_ceiling", amount)} />
        <Text form={form} name="disability_ceiling" label="Ceiling, disability" type="number" />
      </div>
      <p className="cs-note">Values start from the currently effective ESI rule in the Statutory Contributions master. A different choice is saved for this setup step only and does not change the master.</p>
      <Checks form={form} items={[["overtime_counts", "Overtime counts for contribution, not for coverage"], ["skip_low_wage", "Skip employee share below the configured daily-wage threshold"], ["round_up", "Round each share up to the next rupee"], ["employer_in_ctc", "Employer ESI is part of CTC"]]} />
      {managing && <RuleEditor type="esi" ctx={ctx} onClose={() => setManaging(false)} />}
    </Section>
    <Section letter="C" title="Contribution periods">
      <div className="cs-periods">{["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"].map((name, index) => <span key={name} className={(index < 6) === firstHalf ? "is-current" : ""}>{name}</span>)}</div>
      <p className="cs-note">An employee whose pay goes above the ceiling mid-period stays covered, and keeps contributing, until the period ends.</p>
    </Section>
    <Section letter="D" title="Filing and checks">
      <Checks form={form} items={[["monthly_file", "Prepare a monthly contribution file"], ["register_joiners", "Register new joiners within the configured period"], ["family_details", "Collect family details for the IP e-card"], ["flag_near", "Flag employees approaching the configured wage ceiling"]]} />
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}

type Master = { id: string; state_code: string | null; status: string; name: string };
export function PtLwfStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "pt-lwf", { by_work_state: true, exemption: true, last_day_state: true, state_summary: true, on_rolls: true, wage_limits: true, due_reminder: true });
  const locations = useLocations();
  const [rules, setRules] = useState<{ pt: Master[]; lwf: Master[] }>({ pt: [], lwf: [] });
  const [managing, setManaging] = useState<"professional_tax" | "lwf" | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (managing) return;
    void Promise.all(["professional_tax", "lwf"].map((type) => api<{ items: Master[] }>(`/hrms/payroll/setup/masters/${type}`).then((result) => result.items).catch(() => [])))
      .then(([pt, lwf]) => setRules({ pt: pt!, lwf: lwf! }));
  }, [managing]);
  const states = [...new Set(locations.map((item) => item.state?.trim()).filter(Boolean))] as string[];
  const numbers = (ctx.settings.locations?.by_location as Record<string, Row> | undefined) ?? {};
  const registration = (state: string, key: string) => locations.filter((item) => item.state?.trim() === state).map((item) => numbers[item.id]?.[key]).find(Boolean);
  const rows = (form.data.by_state as Record<string, Row> | undefined) ?? {};
  const stateKey = (state: string) => state.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 80);
  const choice = (state: string, key: string) => {
    const selected = String(rows[stateKey(state)]?.[key] ?? "");
    const options = form.optionList(key);
    return <select className="cs-cell" aria-label={`${state} ${key.replaceAll("_", " ")}`} value={selected}
      onChange={(event) => form.set("by_state", { ...rows, [stateKey(state)]: { ...rows[stateKey(state)], [key]: event.target.value } })}>
      {!options.some((option) => option.id === selected) && selected && <option value={selected}>{selected} · saved value</option>}
      <option value="">Select</option>{options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>;
  };
  const count = (items: Master[], state: string) => items.filter((item) => item.state_code?.toLowerCase() === state.toLowerCase()).length;
  const slabs = (items: Master[], state: string, type: "professional_tax" | "lwf") =>
    <button type="button" className="cs-link" onClick={() => setManaging(type)}>{count(items, state) ? `View (${count(items, state)})` : "Add"}</button>;
  const submit = () => run(async () => { await ctx.save("pt-lwf", form.data); ctx.next(); });
  const empty = <tr><td colSpan={6}>Add work locations with a state in step 3 first.</td></tr>;

  return <StepShell ctx={ctx} title="Professional Tax and Labour Welfare Fund" subtitle="Listed from each location's state. Add the current slabs for every state." busy={busy} error={error} onSave={submit}>
    <Section letter="A" title="Professional Tax" action={<button type="button" className="cs-button" onClick={() => setManaging("professional_tax")}>Manage slabs</button>}>
      <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>State</th><th>Locations</th><th>Registration no.</th><th>Deducted</th><th>Return</th><th>Slabs</th></tr></thead><tbody>
        {!states.length && empty}
        {states.map((state) => <tr key={state}><td>{state}</td><td>{locations.filter((item) => item.state?.trim() === state).map((item) => item.name).join(", ")}</td>
          <td>{registration(state, "ptrc_number") ? String(registration(state, "ptrc_number")) : <span className="cs-tag is-bad">PTRC missing</span>}</td>
          <td>{choice(state, "pt_deducted")}</td><td>{choice(state, "pt_return")}</td><td>{slabs(rules.pt, state, "professional_tax")}</td></tr>)}
      </tbody></table></div>
      <Checks form={form} items={[["by_work_state", "Deduct by work location's state, not home state"], ["last_day_state", "On transfer mid-month, use the state on the last working day"], ["exemption", "Per-employee exemption with reason and proof"], ["state_summary", "State-wise challan and return summary"]]} />
    </Section>
    <Section letter="B" title="Labour Welfare Fund" action={<button type="button" className="cs-button" onClick={() => setManaging("lwf")}>Manage amounts</button>}>
      <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>State</th><th>Frequency</th><th>Deducted in</th><th>Employee / employer</th><th>Registration no.</th></tr></thead><tbody>
        {!states.length && empty}
        {states.map((state) => <tr key={state}><td>{state}</td><td>{choice(state, "lwf_frequency")}</td><td>{choice(state, "lwf_month")}</td>
          <td>{slabs(rules.lwf, state, "lwf")}</td><td>{String(registration(state, "lwf_number") ?? "Optional")}</td></tr>)}
      </tbody></table></div>
      <Checks form={form} items={[["on_rolls", "Deduct only from employees on rolls in the deduction month"], ["wage_limits", "Apply each state's configured wage limit and exemptions"], ["employer_in_ctc", "Show employer LWF in CTC"], ["due_reminder", "Remind me before the configured state due date"]]} />
    </Section>
    {managing && <div className="cs-manage"><div className="cs-row-actions"><button type="button" className="cs-button" onClick={() => { setManaging(null); ctx.reload(); }}>Done</button></div>
      <PayrollAdditionalMastersPanel key={managing} initialGroup="statutory" initialType={managing} /></div>}
    <SavedOnlyNote />
  </StepShell>;
}

type MinimumWageRate = {
  id: string; state_id: string; state_name: string; zone_name: string; skill_option_id: string; skill_name: string;
  basic_rate: string; vda_rate: string; effective_from_text: string; effective_to_text: string | null;
  status: "draft" | "active" | "inactive"; is_verified: boolean; source_reference: string | null;
};
type MinimumWageDraft = {
  state_id: string; zone_name: string; skill_option_id: string; basic_rate: string; vda_rate: string;
  effective_from: string; effective_to: string; source_reference: string; is_verified: boolean;
};

export function MinimumWagesStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "minimum-wages", { zone_from: "Work location", skill_from: "Employee's skill category", not_covered: "Managerial and supervisory", compare_with: "Basic + DA (Labour Code wages)", below_rate: "Add a “Minimum wage top-up” line and flag it", prorate: true, vda_arrears: true, vda_reminder: true, double_overtime: true });
  const legacyRates = (form.data.rates as Row[] | undefined) ?? [];
  const [rates, setRates] = useState<MinimumWageRate[]>([]);
  const [states, setStates] = useState<GeographyOption[]>([]);
  const [draft, setDraft] = useState<MinimumWageDraft | null>(null);
  const [editing, setEditing] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const { busy, error, run } = useAction();
  const loadRates = async () => {
    setLoadError("");
    try { setRates((await api<{ items: MinimumWageRate[] }>("/hrms/company-setup/minimum-wage-rates")).items); }
    catch (problem) { setLoadError(errorText(problem)); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const countries = await loadGeography("countries");
        const india = countries.find((item) => item.code.toUpperCase() === "IN");
        if (!india) throw new Error("India is missing from the country master.");
        const result = await loadGeography("states", india.id);
        if (active) setStates(result);
      } catch (problem) { if (active) setLoadError(errorText(problem)); }
    })();
    void loadRates();
    return () => { active = false; };
  }, []);
  const blank: MinimumWageDraft = { state_id: "", zone_name: "", skill_option_id: "", basic_rate: "", vda_rate: "", effective_from: "", effective_to: "", source_reference: "", is_verified: false };
  const submitRate = () => run(async () => {
    if (!draft) return;
    const body = { ...draft, effective_to: draft.effective_to || null, status: draft.is_verified ? "active" : "draft" };
    const saved = editing
      ? await api<MinimumWageRate>(`/hrms/company-setup/minimum-wage-rates/${editing}`, { method: "PUT", body: JSON.stringify(body) })
      : await api<MinimumWageRate>("/hrms/company-setup/minimum-wage-rates", { method: "POST", body: JSON.stringify(body) });
    setRates((current) => editing ? current.map((item) => item.id === editing ? saved : item) : [...current, saved]);
    setDraft(null); setEditing(""); ctx.reload();
  });
  const editRate = (item: MinimumWageRate) => {
    setEditing(item.id);
    setDraft({ state_id: item.state_id, zone_name: item.zone_name, skill_option_id: item.skill_option_id,
      basic_rate: item.basic_rate, vda_rate: item.vda_rate, effective_from: item.effective_from_text,
      effective_to: item.effective_to_text ?? "", source_reference: item.source_reference ?? "", is_verified: item.is_verified });
  };
  const submit = () => run(async () => {
    if (draft) throw new Error("Save or cancel the minimum-wage rate you are editing first.");
    await ctx.save("minimum-wages", form.data);
    ctx.next();
  });
  const deactivate = (item: MinimumWageRate) => void run(async () => {
    await api(`/hrms/company-setup/minimum-wage-rates/${item.id}/deactivate`, { method: "POST" });
    await loadRates(); ctx.reload();
  });

  return <StepShell ctx={ctx} title="Minimum wages" subtitle="Keep notified rates in the effective-dated wage master. New rates stay inactive until their source is verified." busy={busy} error={error || loadError} onSave={submit} aside={<div className="cs-card">
    <h3>Also uses these rates</h3><p><span className="cs-tag">Bonus eligibility</span> <span className="cs-tag">Overtime rate</span> <span className="cs-tag">Wage register</span></p>
  </div>}>
    <Section letter="A" title="Rates by state, zone and skill" action={<button type="button" className="cs-button" onClick={() => { setDraft(blank); setEditing(""); }}>+ Add rate</button>}>
      {draft && <div className="cs-grid cols-4">
        <label className="cs-field"><span>State *</span><select value={draft.state_id} onChange={(event) => setDraft({ ...draft, state_id: event.target.value })}>
          <option value="">Select state</option>{states.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
        </select></label>
        <label className="cs-field"><span>Zone *</span><input value={draft.zone_name} onChange={(event) => setDraft({ ...draft, zone_name: event.target.value })} /></label>
        <label className="cs-field"><span>Skill *</span><select value={draft.skill_option_id} onChange={(event) => setDraft({ ...draft, skill_option_id: event.target.value })}>
          <option value="">Select skill</option>{form.optionList("skill").map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select></label>
        {([["basic_rate", "Basic rate", "number"], ["vda_rate", "VDA rate", "number"], ["effective_from", "Effective from", "date"], ["effective_to", "Effective through", "date"]] as const).map(([key, label, type]) =>
          <label className="cs-field" key={key}><span>{label}{key !== "effective_to" && " *"}</span><input type={type} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
        <label className="cs-field"><span>Source reference</span><input value={draft.source_reference} placeholder="Official notification or gazette reference" onChange={(event) => setDraft({ ...draft, source_reference: event.target.value })} /></label>
        <label className="cs-checks"><input type="checkbox" checked={draft.is_verified} onChange={(event) => setDraft({ ...draft, is_verified: event.target.checked })} /><span>I verified this rate against the cited notification.</span></label>
        <div className="cs-row-actions"><button type="button" className="cs-button is-primary" disabled={!draft.state_id || !draft.zone_name.trim() || !draft.skill_option_id || !draft.basic_rate || !draft.vda_rate || !draft.effective_from || (draft.is_verified && !draft.source_reference.trim()) || busy} onClick={submitRate}>{editing ? "Save changes" : "Add rate"}</button><button type="button" className="cs-button" onClick={() => { setDraft(null); setEditing(""); }}>Cancel</button></div>
      </div>}
      {legacyRates.length > 0 && <p className="cs-note">Older saved rates remain visible below but are not active in the wage master. Review and add each verified rate before relying on it.</p>}
      <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>State · zone</th><th>Skill</th><th>Basic</th><th>VDA</th><th>From</th><th>Through</th><th>Status</th><th>Source</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
        {loading && <tr><td colSpan={9}>Loading minimum-wage rates…</td></tr>}
        {!loading && !rates.length && !legacyRates.length && <tr><td colSpan={9}>No wage rates configured.</td></tr>}
        {legacyRates.map((rate,index) => <tr key={`legacy-${index}`}><td>{String(rate.state ?? "Unknown state")}</td><td>{String(rate.skill ?? "Unknown skill")}</td><td>{String(rate.basic ?? "—")}</td><td>{String(rate.vda ?? "—")}</td><td>{String(rate.from ?? "—")}</td><td>{String(rate.to ?? "Open")}</td><td>Legacy · inactive</td><td>Needs review</td><td>Map manually</td></tr>)}
        {rates.map((item) => <tr key={item.id}><td>{item.state_name} · {item.zone_name}</td><td>{item.skill_name}</td><td>{money(Number(item.basic_rate))}</td><td>{money(Number(item.vda_rate))}</td><td>{item.effective_from_text}</td><td>{item.effective_to_text ?? "Open"}</td><td>{item.status}</td><td>{item.source_reference ?? "Not verified"}</td><td>
          <button type="button" className="cs-link" onClick={() => editRate(item)}>Edit</button>{item.status !== "inactive" && <button type="button" className="cs-link" onClick={() => deactivate(item)}>Deactivate</button>}
        </td></tr>)}
      </tbody></table></div>
    </Section>
    <Section letter="B" title="Who is covered">
      <div className="cs-grid cols-3">
        <Select form={form} name="zone_from" label="Zone comes from" />
        <Select form={form} name="skill_from" label="Skill comes from" />
        <Select form={form} name="not_covered" label="Not covered" />
      </div>
    </Section>
    <Section letter="C" title="Check and action">
      <div className="cs-grid cols-2">
        <Radios form={form} name="compare_with" label="Compare the rate with" />
        <Radios form={form} name="below_rate" label="When pay is below the rate" />
      </div>
      <Checks form={form} items={[["prorate", "Pro-rate the rate for paid days"], ["vda_arrears", "On a VDA revision, create arrears from its date"], ["vda_reminder", "Remind me when a state revises VDA"], ["double_overtime", "Overtime at twice the ordinary rate"]]} />
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}

export function BonusGratuityStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "bonus-gratuity", {
    bonus_applies: false, set_off: false, exclude_apprentices: false, disqualify: false, bonus_register: false,
    gratuity_applies: false, after_five_years: false, fixed_term: false, six_months: false, in_final: false,
  });
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    const rate = form.str("bonus_rate");
    if (form.on("bonus_applies") && rate && (!Number.isFinite(Number(rate)) || Number(rate) <= 0 || Number(rate) > 100))
      throw new Error("Enter a valid bonus rate from an approved rule.");
    await ctx.save("bonus-gratuity", form.data);
    ctx.next();
  });
  return <StepShell ctx={ctx} title="Bonus and gratuity" busy={busy} error={error} onSave={submit} aside={<>
    <div className="cs-card is-test"><h3>Test bonus</h3>
      <Text form={form} name="test_basic" label="Basic + DA" type="number" /><Text form={form} name="test_min_wage" label="Minimum wage" type="number" />
      <p>Estimate unavailable until verified eligibility, wage base, rate, and payment frequency are configured.</p>
    </div>
    <div className="cs-card is-test"><h3>Test gratuity</h3>
      <Text form={form} name="test_last_wage" label="Last wages" type="number" /><Text form={form} name="test_years" label="Years of service" type="number" />
      <p>Estimate unavailable until the applicable gratuity formula and limits are verified.</p>
    </div>
  </>}>
    <Section letter="A" title="Statutory bonus" action={<Checks form={form} columns={1} items={[["bonus_applies", "Applies to us"]]} />}>
      <div className="cs-grid cols-4">
        <Text form={form} name="eligibility_ceiling" label="Eligible if wages up to (₹ / month)" type="number" />
        <Text form={form} name="min_days" label="Min. days worked in FY" type="number" />
        <Text form={form} name="bonus_rate" label="Rate (%)" type="number" />
        <Select form={form} name="calculated_on" label="Calculated on" />
        <div className="cs-span-2"><Select form={form} name="paid" label={`Paid (FY ${financialYear()})`} /></div>
        <div className="cs-span-2"><Select form={form} name="bonus_wages" label="Wages for bonus" /></div>
      </div>
      <Checks form={form} items={[["set_off", "Set off festival or interim bonus already paid"], ["exclude_apprentices", "Exclude apprentices"], ["new_establishment", "Apply any verified new-establishment exemption"], ["allocable_surplus", "Work out rate from allocable surplus"], ["disqualify", "Disqualify on misconduct (per employee, with reason)"], ["bonus_register", "Bonus register and annual return"]]} />
    </Section>
    <Section letter="B" title="Gratuity" action={<Checks form={form} columns={1} items={[["gratuity_applies", "Applies to us (10+ employees)"]]} />}>
      <div className="cs-grid cols-4">
        <Text form={form} name="monthly_provision" label="Monthly provision (% of wages)" type="number" />
        <Select form={form} name="gratuity_in_ctc" label="In CTC" />
        <Select form={form} name="funding" label="Funding" />
        <Text form={form} name="tax_free_limit" label="Tax-free limit (₹)" type="number" />
      </div>
      <Checks form={form} items={[["after_five_years", "Apply the verified minimum service period"], ["fixed_term", "Apply the verified pro-rata rule for fixed-term staff"], ["six_months", "Apply the configured rule for partial service years"], ["in_final", "Add to full-and-final and use the applicable payment deadline"]]} />
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}
