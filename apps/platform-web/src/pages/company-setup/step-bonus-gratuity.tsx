import { useEffect, useState } from "react";
import { Link } from "wouter";
import { api } from "../../lib/api";
import { BenefitRulePanel, benefitSummary, bonusEstimate, gratuityEstimate, type BenefitMaster, type BenefitType } from "../../modules/payroll/pages/benefit-rules";
import { appliesToday } from "../../modules/payroll/pages/state-levy-rates";
import { financialYear } from "./steps-company";
import { Checks, SavedOnlyNote, Section, Select, StepShell, Text, money, useAction, useForm, type Form, type StepContext } from "./ui";

type Component = { id: string; name: string; bonus_wage: boolean | null; gratuity_wage: boolean | null; is_active?: boolean; archived_at?: string | null };
/** The law covers an establishment from this many employees. */
const COVERED_FROM: Record<BenefitType, number> = { bonus: 20, gratuity: 10 };
const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";

function Applies({ form, type, employees }: { form: Form; type: BenefitType; employees: number }) {
  const name = `${type}_applies`, value = form.data[name], label = type === "bonus" ? "statutory bonus" : "gratuity";
  return <>
    <fieldset className="cs-radios"><legend>Does {label} apply to your company?</legend>
      <label><input type="radio" name={name} checked={value === true} onChange={() => form.set(name, true)} /><span>Yes, it applies</span></label>
      <label><input type="radio" name={name} checked={value === false} onChange={() => form.set(name, false)} /><span>No, not yet</span></label>
    </fieldset>
    <p className={value === false && employees >= COVERED_FROM[type] ? "cs-alert" : "cs-note"}>It normally applies from {COVERED_FROM[type]} employees. You have {employees} on ZefoHR{value === false && employees >= COVERED_FROM[type] ? ", so please check this answer" : ""}.</p>
  </>;
}

function NumberInput({ label, value, onChange, max }: { label: string; value: string; onChange: (value: string) => void; max?: number }) {
  return <label className="cs-field"><span>{label}</span><input type="number" min="0" max={max} value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

export function BonusGratuityStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "bonus-gratuity", {
    calculated_on: "higher_minimum", paid: "yearly", bonus_wages: "basic_da", min_days: "30", set_off: true, exclude_apprentices: true, disqualify: true, bonus_register: true,
    monthly_provision: "4.81", funding: "company_funded", after_five_years: true, fixed_term: true, six_months: true, in_final: true,
  });
  const [rules, setRules] = useState<Record<BenefitType, BenefitMaster | null> | null>(null);
  const [components, setComponents] = useState<Component[]>([]);
  const [managing, setManaging] = useState<BenefitType | null>(null);
  const [remaining, setRemaining] = useState(false);
  const [wage, setWage] = useState("");
  const [minimumWage, setMinimumWage] = useState("");
  const [months, setMonths] = useState("12");
  const [lastWage, setLastWage] = useState("");
  const [years, setYears] = useState("");
  const [extraMonths, setExtraMonths] = useState("0");
  const [fixedTerm, setFixedTerm] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (managing) return;
    const load = (type: BenefitType) => api<{ items: BenefitMaster[] }>(`/hrms/payroll/setup/masters/${type}`).then((result) => result.items.find(appliesToday) ?? null);
    // Left unknown when the request fails, so a slow answer is not shown as a missing rule.
    void Promise.all([load("bonus"), load("gratuity")]).then(([bonus, gratuity]) => setRules({ bonus, gratuity })).catch(() => setRules(null));
  }, [managing]);
  useEffect(() => { void api<{ items: Component[] }>("/hrms/payroll/setup/components").then((result) => setComponents(result.items.filter((item) => item.is_active !== false && !item.archived_at))).catch(() => undefined); }, []);

  const employees = ctx.snapshot?.employees ?? 0;
  const bonusOn = form.on("bonus_applies"), gratuityOn = form.on("gratuity_applies");
  const bonus = rules?.bonus ?? null, gratuity = rules?.gratuity ?? null;
  const rate = form.str("bonus_rate") || (bonus ? String(Number(bonus.minimum_bonus_rate)) : "");
  const needsRule = (type: BenefitType) => form.on(`${type}_applies`) && Boolean(rules) && !rules![type];
  const code = (name: string) => form.optionList(name).find((option) => option.id === form.str(name))?.code ?? form.str(name);
  const counted = (flag: "bonus_wage" | "gratuity_wage") => components.filter((item) => item[flag] === true).map((item) => item.name);
  const wagesNote = (flag: "bonus_wage" | "gratuity_wage", what: string) => components.length > 0 && (counted(flag).length
    ? <p className="cs-note">Salary components that count for {what}: {list(counted(flag))}. <Link href="/company-setup?step=5">Change in step 5</Link></p>
    : <p className="cs-alert">No salary component counts for {what} yet. <Link href="/company-setup?step=5">Mark them in step 5</Link></p>);

  const submit = () => run(async () => {
    if (managing) throw new Error("Finish the rule you have open first, then choose Done.");
    for (const [type, label] of [["bonus", "statutory bonus"], ["gratuity", "gratuity"]] as const)
      if (typeof form.data[`${type}_applies`] !== "boolean") throw new Error(`Choose whether ${label} applies to your company.`);
    if (bonusOn) {
      const days = Number(form.str("min_days"));
      if (!Number.isInteger(days) || days < 1 || days > 30) throw new Error("Minimum days worked must be between 1 and 30. The law gives a bonus from 30 days, so it cannot be higher.");
      if (form.str("bonus_rate") && !(Number(form.str("bonus_rate")) > 0 && Number(form.str("bonus_rate")) <= 100)) throw new Error("Enter a valid bonus rate.");
      if (bonus && rate && (Number(rate) < Number(bonus.minimum_bonus_rate) || Number(rate) > Number(bonus.maximum_bonus_rate)))
        throw new Error(`Your bonus rate must be between ${Number(bonus.minimum_bonus_rate)}% and ${Number(bonus.maximum_bonus_rate)}%.`);
    }
    if (gratuityOn) {
      const provision = form.str("monthly_provision");
      if (provision && !(Number(provision) >= 0 && Number(provision) <= 100)) throw new Error("Enter a monthly provision between 0 and 100%.");
      if (form.str("tax_free_limit") && !(Number(form.str("tax_free_limit")) > 0)) throw new Error("Enter a valid tax-free limit.");
    }
    await ctx.save("bonus-gratuity", form.data);
    const missing = (["bonus", "gratuity"] as const).find(needsRule);
    if (rules && !missing) { ctx.next(); return; }
    setRemaining(true); ctx.reload();
    if (missing) setManaging(missing); else throw new Error("Your choices are saved, but the rules could not be loaded. Reload the page to finish this step.");
  });
  const rulePart = (type: BenefitType) => managing === type
    ? <BenefitRulePanel type={type} onDone={() => { setManaging(null); ctx.reload(); }} />
    : needsRule(type) ? <p className="cs-alert" role="status">No {type} rule is in force today. <button type="button" className="cs-link" onClick={() => setManaging(type)}>Add the {type} rule</button></p>
      : rules?.[type] && <p className="cs-note cs-rule">✓ {benefitSummary(rules[type]!)}</p>;
  const manage = (type: BenefitType) => form.on(`${type}_applies`) && managing !== type && <button type="button" className="cs-button" onClick={() => setManaging(type)}>Manage rule</button>;

  const test = bonus && Number(wage) > 0 ? bonusEstimate(bonus, { wage: Number(wage), minimumWage: Number(minimumWage) || 0, months: Math.min(12, Math.max(0, Number(months) || 0)), rate: Number(rate), onActualWages: code("calculated_on") === "actual_wages" }) : null;
  const leaving = gratuity && Number(lastWage) > 0 && years !== "" ? gratuityEstimate(gratuity, { wage: Number(lastWage), years: Math.floor(Number(years)), months: Number(extraMonths) || 0, fixedTerm: fixedTerm && form.on("fixed_term") }) : null;
  const yearEnd = Number(financialYear().slice(0, 4)) + 1;

  return <StepShell ctx={ctx} title="Bonus and gratuity" subtitle="Say what applies to you, then add the rule in force for each." busy={busy} error={error} onSave={submit} aside={<>
    {bonusOn && <div className="cs-card is-test"><h3>Test bonus</h3>
      <NumberInput label="Basic + DA a month" value={wage} onChange={setWage} />
      <NumberInput label="Minimum wage a month" value={minimumWage} onChange={setMinimumWage} />
      <NumberInput label="Months worked" value={months} max={12} onChange={setMonths} />
      {!bonus ? <p>Add the bonus rule to see an estimate.</p> : !test ? <p>Enter the wage to see an estimate.</p> : !test.eligible ? <p>Above {money(Number(bonus.eligibility_wage_ceiling))} a month, so no statutory bonus is due.</p> : <dl>
        <div><dt>Worked out on</dt><dd>{money(test.base)}</dd></div>
        <div className="is-total"><dt>Bonus at {Number(rate)}%</dt><dd>{money(test.bonus)}</dd></div>
        <div><dt>Highest, {Number(bonus.maximum_bonus_rate)}%</dt><dd>{money(test.maximum)}</dd></div></dl>}
    </div>}
    {gratuityOn && <div className="cs-card is-test"><h3>Test gratuity</h3>
      <NumberInput label="Last Basic + DA a month" value={lastWage} onChange={setLastWage} />
      <NumberInput label="Full years of service" value={years} onChange={setYears} />
      <NumberInput label="Extra months" value={extraMonths} max={11} onChange={setExtraMonths} />
      <div className="cs-checks is-single"><label><input type="checkbox" checked={fixedTerm} onChange={(event) => setFixedTerm(event.target.checked)} /><span>Fixed-term contract</span></label></div>
      {!gratuity ? <p>Add the gratuity rule to see an estimate.</p> : !leaving ? <p>Enter the wage and years to see an estimate.</p> : !leaving.eligible ? <p>Not due yet: {leaving.needed} {leaving.needed === 1 ? "year" : "years"} of service needed. Death or disablement is an exception.</p> : <dl>
        <div><dt>Years counted</dt><dd>{leaving.counted}</dd></div>
        <div className="is-total"><dt>Gratuity</dt><dd>{money(leaving.amount)}</dd></div></dl>}
      {leaving?.capped && <p>Limited to the maximum in the rule.</p>}
    </div>}
    {!bonusOn && !gratuityOn && <div className="cs-card"><h3>Try the numbers</h3><p>Choose “Yes, it applies” to test a bonus or gratuity amount here.</p></div>}
  </>}>
    {remaining && (needsRule("bonus") || needsRule("gratuity")) && <p className="cs-note" role="status">Your choices are saved. This step is complete once a rule is in force for each one that applies. Use Skip to continue for now.</p>}
    <Section letter="A" title="Statutory bonus" action={manage("bonus")}>
      <Applies form={form} type="bonus" employees={employees} />
      {bonusOn && <>
        {rulePart("bonus")}
        <div className="cs-grid cols-4">
          <label className="cs-field"><span>Rate you pay (%)</span><input type="number" min="0" step="0.01" value={form.str("bonus_rate")} placeholder={bonus ? `${Number(bonus.minimum_bonus_rate)}` : ""} onChange={(event) => form.set("bonus_rate", event.target.value)} />
            <small>{bonus ? `Blank pays the minimum, ${Number(bonus.minimum_bonus_rate)}%` : "Blank pays the minimum"}</small></label>
          <Text form={form} name="min_days" label="Days worked in the year" type="number" hint="Needed to qualify" />
          <div className="cs-span-2"><Select form={form} name="calculated_on" label="Calculated on" /></div>
          <div className="cs-span-2"><Select form={form} name="paid" label={`Paid (FY ${financialYear()})`} /></div>
          <div className="cs-span-2"><Select form={form} name="bonus_wages" label="Wages for bonus" /></div>
        </div>
        <p className="cs-note">The bonus for FY {financialYear()} is due by 30 November {yearEnd}, eight months after the year ends.</p>
        {code("bonus_wages") === "component_flags" && wagesNote("bonus_wage", "bonus")}
        <Checks form={form} items={[["set_off", "Set off festival or interim bonus already paid"], ["exclude_apprentices", "Leave out apprentices"], ["new_establishment", "New company: pay only for a year with profit, for the first five years"], ["allocable_surplus", "Work out the rate from the year's surplus"], ["disqualify", "Allow no bonus after dismissal for fraud, theft or violence (per employee, with reason)"], ["bonus_register", "Keep the bonus register and annual return"]]} />
      </>}
    </Section>
    <Section letter="B" title="Gratuity" action={manage("gratuity")}>
      <Applies form={form} type="gratuity" employees={employees} />
      {gratuityOn && <>
        {rulePart("gratuity")}
        <div className="cs-grid cols-4">
          <Text form={form} name="monthly_provision" label="Set aside a month (% of wages)" type="number" hint="4.81% covers 15 days a year" />
          <Select form={form} name="gratuity_in_ctc" label="Part of CTC" />
          <Select form={form} name="funding" label="Funding" />
          <Text form={form} name="tax_free_limit" label="Tax-free limit (₹)" type="number" hint="Confirm with your tax adviser" />
        </div>
        {wagesNote("gratuity_wage", "gratuity")}
        <Checks form={form} items={[["after_five_years", gratuity ? `Regular staff qualify after ${Number(gratuity.minimum_service_years)} years` : "Regular staff qualify after the years in the rule"], ["fixed_term", "Fixed-term staff qualify after one year, in proportion"], ["six_months", "Count a part-year above six months as a full year"], ["in_final", "Add to full and final, and pay within 30 days"]]} />
      </>}
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}
