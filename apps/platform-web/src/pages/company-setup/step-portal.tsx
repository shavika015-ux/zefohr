import { useEffect, useState } from "react";
import { Link } from "wouter";
import { api } from "../../lib/api";
import { financialYear } from "./steps-company";
import { Checks, Chips, Section, Select, StepShell, Text, errorText, money, useAction, useForm, type Form, type SetupOption, type StepContext } from "./ui";

/** One section employees can declare under. The declaration page reads these records. */
type SectionMaster = { id: string; code: string; name: string; description: string | null; effective_from: string | null; effective_to: string | null; status: "draft" | "active" | "inactive"; annual_limit: string | number | null };
const MASTERS = "/hrms/payroll/setup/masters/tax_declaration";
/** Yearly limits of the old regime. The user can change them before saving. */
const STANDARD: Record<string, { name: string; description: string; limit: string }> = {
  "80c": { name: "80C investments (section 123)", description: "PF, PPF, ELSS, life insurance, tuition fees and home loan principal. Old regime only.", limit: "150000" },
  "80d": { name: "80D medical insurance (section 126)", description: "Premiums for your family and your parents. The full limit applies only when senior citizens are covered. Old regime only.", limit: "100000" },
  hra_rent: { name: "HRA and rent", description: "Enter the rent you pay for the whole year. Old regime only.", limit: "" },
  home_loan: { name: "Home loan interest (section 22)", description: "Interest on the loan for the home you live in. Old regime only.", limit: "200000" },
  nps: { name: "NPS, your own contribution (section 124)", description: "Over and above 80C. Old regime only.", limit: "50000" },
  other_income: { name: "Other income", description: "Interest and other income you want counted when tax is deducted.", limit: "" },
};
const masterCode = (option: SetupOption) => option.code.toLowerCase().replace(/[^a-z0-9._/-]+/g, "_").slice(0, 40);
const amount = (value: string | number | null | undefined) => value == null || value === "" ? "" : String(Number(value));

function Toggle({ form, name, label, help }: { form: Form; name: string; label: string; help: string }) {
  return <label className="cs-toggle"><span><strong>{label}</strong><small>{help}</small></span>
    <input type="checkbox" role="switch" aria-label={label} checked={form.on(name)} onChange={(event) => form.set(name, event.target.checked)} /></label>;
}

function dateProblem(form: Form) {
  const dates = ([["declaration_closes", "Declaration closes"], ["proof_submission", "Proof submission until"], ["regime_change_until", "Regime change until"]] as const)
    .filter(([key]) => form.str(key)).map(([key, label]) => ({ key, label, value: form.str(key), year: financialYear(new Date(`${form.str(key)}T00:00:00`)) }));
  const current = financialYear(), next = financialYear(new Date(new Date().getFullYear() + 1, new Date().getMonth(), 1));
  const outside = dates.find((item) => item.year !== current && item.year !== next);
  if (outside) return `${outside.label} must fall in FY ${current} or ${next}.`;
  if (new Set(dates.map((item) => item.year)).size > 1) return "All the dates must fall in the same financial year.";
  const value = (key: string) => form.str(key);
  if (value("declaration_closes") && value("proof_submission") && value("proof_submission") < value("declaration_closes")) return "Proofs cannot be due before declarations close.";
  if (value("declaration_closes") && value("regime_change_until") > value("declaration_closes")) return "The last day to change the regime cannot be after declarations close.";
  if (value("proof_submission") && value("regime_change_until") > value("proof_submission")) return "The last day to change the regime cannot be after the last day for proofs.";
  return "";
}

export function PortalStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "portal", {
    portal_enabled: true, show_payslips: true, leave_attendance: true, profile_changes: true,
    default_regime: "New regime", declaration_opens: "Immediately", reminder_every: "7 days", show_estimate: true, lock_after_proof: true, rent_receipts: true,
    sections: ["80C"],
  });
  /** Null until loaded, or when this account cannot open payroll setup. */
  const [masters, setMasters] = useState<SectionMaster[] | null>(null);
  const [mastersError, setMastersError] = useState("");
  const [limits, setLimits] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const options = form.optionList("sections");
  const find = (option: SetupOption, list = masters ?? []) => list.find((item) => item.code === masterCode(option));
  useEffect(() => {
    let live = true;
    void api<{ items: SectionMaster[] }>(MASTERS).then(({ items }) => {
      if (!live) return;
      setMasters(items);
      // What employees see now wins over the list saved here earlier.
      const known = options.filter((option) => find(option, items));
      if (known.length) form.set("sections", known.filter((option) => find(option, items)!.status === "active").map((option) => option.id));
    }).catch((problem) => { if (live) setMastersError(errorText(problem)); });
    return () => { live = false; };
  }, []);

  const picked = (form.data.sections as string[] | undefined) ?? [];
  const selected = options.filter((option) => picked.includes(option.id));
  const limitOf = (option: SetupOption) => {
    const code = masterCode(option), master = find(option);
    return limits[code] ?? (master ? amount(master.annual_limit) : STANDARD[code]?.limit ?? "");
  };
  const others = (masters ?? []).filter((item) => item.status === "active" && !options.some((option) => masterCode(option) === item.code));
  const optionCode = (key: string) => form.optionList(key).find((option) => option.id === form.str(key))?.code ?? "";

  const saveSections = async () => {
    for (const option of options) {
      const master = find(option), on = picked.includes(option.id), limit = limitOf(option), code = masterCode(option);
      if (!master && !on) continue;
      if (master && (master.status === "active") === on && amount(master.annual_limit) === limit) continue;
      const body = {
        master_type: "tax_declaration", code, name: master?.name ?? STANDARD[code]?.name ?? option.name, description: master?.description ?? STANDARD[code]?.description ?? null,
        state_code: null, regime: null, effective_from: master?.effective_from?.slice(0, 10) ?? null, effective_to: master?.effective_to?.slice(0, 10) ?? null,
        status: on ? "active" : "inactive", wage_ceiling: null, employee_rate: null, employer_rate: null, epf_rate: null, eps_rate: null, standard_deduction: null,
        minimum_service_years: null, calculation_months_divisor: null, maximum_amount: null, eligibility_wage_ceiling: null, minimum_bonus_rate: null, maximum_bonus_rate: null,
        annual_limit: limit || null, requires_bank: null, contribution_months: null, slabs: [],
      };
      await api(master ? `${MASTERS}/${master.id}` : MASTERS, { method: master ? "PUT" : "POST", body: JSON.stringify(body) });
    }
  };
  const submit = () => run(async () => {
    const problem = dateProblem(form);
    if (problem) throw new Error(problem);
    const wrong = selected.find((option) => limitOf(option) && !(Number(limitOf(option)) > 0));
    if (wrong) throw new Error(`Enter a yearly limit above zero for ${wrong.name}, or leave it blank.`);
    await ctx.save("portal", { ...form.data, default_regime_code: optionCode("default_regime"), declaration_opens_code: optionCode("declaration_opens") });
    if (!masters) throw new Error(`Your choices are saved, but the sections could not be turned on for employees. ${mastersError || "Please try again."}`);
    try { await saveSections(); }
    catch (failure) {
      // Some sections may already be stored, so the next try must start from what is there now.
      await api<{ items: SectionMaster[] }>(MASTERS).then((result) => setMasters(result.items)).catch(() => undefined);
      throw new Error(`Your choices are saved, but not every section could be updated. ${errorText(failure)}`);
    }
    ctx.next();
  });

  return <StepShell ctx={ctx} title="Portal and declarations" subtitle="Employees sign in here to see payslips, apply for leave and declare investments." busy={busy} error={error} onSave={submit}>
    <Section letter="A" title="Employee portal">
      <Toggle form={form} name="show_payslips" label="Show payslips" help="Employees can download a payslip once its payroll run is locked" />
      <Toggle form={form} name="portal_enabled" label="Enable employee portal" help="Employees sign in with their work email" />
      <Toggle form={form} name="leave_attendance" label="Leave and attendance" help="Check in, apply leave, regularize" />
      <Toggle form={form} name="profile_changes" label="Profile changes" help="Employees ask to change bank, PAN or address, and HR approves each one" />
      <div className="cs-toggle"><span><strong>Send invites on</strong><small>For your planning. Invites are sent from <Link href="/team">Users and roles</Link></small></span><Text form={form} name="invite_date" label="" type="date" /></div>
      {!form.on("portal_enabled") && <p className="cs-alert" role="status">Employees will only see a message that the portal is off. Managers keep their team's work but lose their own requests, payslips and declarations. HR, payroll and owners keep their access.</p>}
      {form.on("portal_enabled") && !form.on("leave_attendance") && <p className="cs-note">Employees and managers can still see their records, but HR must enter attendance and leave for them.</p>}
      <p className="cs-note">These apply to everyone on an employee or manager role. A role can still allow less. HR approves profile changes in <Link href="/profile?tab=approvals">My profile, Approvals</Link>.</p>
    </Section>
    <Section letter="B" title="Tax declarations (Form 124)">
      <div className="cs-grid cols-3">
        <Select form={form} name="default_regime" label="Default tax regime" />
        <Select form={form} name="declaration_opens" label="Declaration opens" />
        <Text form={form} name="declaration_closes" label="Declaration closes" type="date" hint="Last day to declare. Blank: no last day" />
        <Text form={form} name="proof_submission" label="Proof submission until" type="date" hint="Usually January or February" />
        <Text form={form} name="regime_change_until" label="Regime change until" type="date" hint="Blank: any time before it closes" />
        <Select form={form} name="reminder_every" label="Reminder every" />
      </div>
      <Checks form={form} columns={1} items={[["lock_after_proof", "Lock declarations after the proof date"], ["rent_receipts", "Ask for rent receipts and the landlord's PAN with HRA claims"], ["show_estimate", "Show estimated TDS to the employee while declaring"]]} />
      {form.on("lock_after_proof") && !form.str("proof_submission") && <p className="cs-note">Choose a proof date, otherwise declarations are never locked.</p>}
      <p className="cs-note">The law sets no last day, so these dates are yours. Payroll can still return a declaration for changes after them. Reminders and the TDS estimate are not connected yet.</p>
    </Section>
    <Section letter="C" title="Sections employees can declare">
      <Chips form={form} name="sections" />
      {mastersError && <p className="cs-alert" role="alert">The sections employees see could not be loaded. {mastersError}</p>}
      {!picked.length && !others.length && <p className="cs-alert" role="status">No section is chosen, so employees on the old regime cannot declare anything.</p>}
      {selected.length > 0 && <div className="cs-grid cols-3">{selected.map((option) => {
        const code = masterCode(option), limit = limitOf(option);
        return <label className="cs-field" key={option.id}><span>{option.name} · yearly limit (₹)</span>
          <input type="number" min="0" value={limit} placeholder="No limit" onChange={(event) => setLimits((current) => ({ ...current, [code]: event.target.value }))} />
          <small>{limit && Number(limit) > 0 ? `${money(Number(limit))} a year` : "Employees can enter any amount"}</small></label>;
      })}</div>}
      {others.length > 0 && <p className="cs-note">Also open to employees: {others.map((item) => item.name).join(", ")}. Change these in <Link href="/payroll-settings">Payroll settings</Link>.</p>}
      <p className="cs-note">These are deductions of the old regime. In the new regime almost none of them apply, so those employees can submit without amounts.</p>
    </Section>
  </StepShell>;
}
