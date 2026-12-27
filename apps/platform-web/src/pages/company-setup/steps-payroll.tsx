import { useEffect, useState } from "react";
import { Link } from "wouter";
import { api } from "../../lib/api";
import { percentOfGross } from "../../modules/payroll/pages/pay-component-types";
import { monthOptions } from "./steps-company";
import { Checks, ChoiceCards, Section, Select, StepShell, errorText, money, useAction, useForm, type StepContext } from "./ui";

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shortDate = (date: Date) => date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

function payMonth(label: string, days: string[], basis: string, lockDay: string, payDay: string) {
  const monthCode = /^generated-(\d{4}-\d{2})$/.exec(label)?.[1] ?? /^(\d{4}-\d{2})$/.exec(label)?.[1];
  const parsed = new Date(monthCode ? `${monthCode}-01T00:00:00` : `1 ${label}`);
  const first = Number.isNaN(parsed.getTime()) ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : parsed;
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const all = Array.from({ length: last.getDate() }, (_, index) => new Date(first.getFullYear(), first.getMonth(), index + 1));
  const working = all.filter((date) => days.includes(date.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()));
  const divisor = basis === "Fixed 30 days" ? 30 : basis === "Fixed 26 days" ? 26 : basis === "Working days" ? working.length : last.getDate();
  const lock = new Date(first.getFullYear(), first.getMonth(), Number.parseInt(lockDay, 10) || last.getDate());
  const paid = payDay === "Last working day" ? working.at(-1) ?? last : new Date(first.getFullYear(), first.getMonth() + 1, Number.parseInt(payDay, 10) || 1);
  return { first, last, working: working.length, divisor, lock, paid };
}

export function PayCycleStep({ ctx }: { ctx: StepContext }) {
  const months = monthOptions(-2, 8);
  const form = useForm(ctx, "pay-cycle", {
    work_days: ["MON", "TUE", "WED", "THU", "FRI"], per_day_basis: "Calendar days", pay_period: "1st – end of month",
    inputs_lock: "25th", pay_day: "Last working day", first_pay_run: String(ctx.settings.details?.first_pay_run ?? months[2]),
    lop_after_cutoff: true, late_marks: true, hold_salary: true, finance_approval: true, prorate_joiners: true, arrears: true, round_net: true, full_final: true,
  });
  const savedDays = (form.data.work_days as string[] | undefined) ?? [];
  const dayOptions = form.optionList("work_days");
  const days = savedDays.map((value) => dayOptions.find((option) => option.id === value || option.code.toUpperCase() === value)?.id ?? value);
  const daysForPreview = days.map((id) => dayOptions.find((option) => option.id === id)?.code.toUpperCase() ?? id);
  const month = payMonth(
    form.selectedLabel("first_pay_run"), daysForPreview, form.selectedLabel("per_day_basis"),
    form.selectedLabel("inputs_lock"), form.selectedLabel("pay_day"),
  );
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    if (!days.length) throw new Error("Choose at least one working day.");
    await ctx.save("pay-cycle", form.data);
    if (ctx.snapshot?.payGroups == null) { ctx.next(); return; }
    let group = (await api<{ items: Array<{ id: string; archived_at?: string | null }> }>("/hrms/payroll/setup/pay-groups")).items.find((item) => !item.archived_at);
    group ??= await api<{ id: string }>("/hrms/payroll/setup/pay-groups", { method: "POST", body: JSON.stringify({ code: "monthly", name: "Monthly payroll", description: null, currency_code: "INR", pay_frequency: "monthly" }) });
    const periods = await api<{ items: unknown[] }>("/hrms/payroll/setup/periods");
    if (!periods.items.length) {
      await api("/hrms/payroll/setup/periods", { method: "POST", body: JSON.stringify({
         pay_group_id: group.id, period_code: `pay-${iso(month.first).slice(0, 7)}`, name: form.selectedLabel("first_pay_run"),
        period_start: iso(month.first), period_end: iso(month.last), cutoff_date: iso(month.lock), status: "active",
      }) });
    }
    ctx.next();
  });

  return <StepShell ctx={ctx} title="Pay cycle" busy={busy} error={error} onSave={submit} aside={<div className="cs-card">
    <h3>{form.str("first_pay_run")}</h3>
    <dl><div><dt>Working days</dt><dd>{month.working}</dd></div><div><dt>Divisor</dt><dd>{month.divisor} days</dd></div><div><dt>Cut-off</dt><dd>{shortDate(month.lock)}</dd></div><div><dt>Pay day</dt><dd>{shortDate(month.paid)}</dd></div></dl>
    <p>Example: 1 day LOP on ₹40,000 = <strong>{money(month.divisor ? 40000 / month.divisor : 0)}</strong></p>
  </div>}>
    <Section letter="A" title="Work week" hint="click to switch days">
      <div className="cs-days">{days.filter((value) => !dayOptions.some((option) => option.id === value)).map((value) =>
        <button type="button" key={`legacy-${value}`} aria-pressed="true" onClick={() => form.set("work_days", days.filter((item) => item !== value))}>{value} · saved value</button>)}
        {dayOptions.map((day) => <button type="button" key={day.id} aria-pressed={days.includes(day.id)}
        onClick={() => form.set("work_days", days.includes(day.id) ? days.filter((item) => item !== day.id) : [...days, day.id])}>{day.name}</button>)}</div>
      <Checks form={form} columns={1} items={[["other_work_weeks", "Different work-week patterns by location or shift"]]} />
    </Section>
    <Section letter="B" title="Per-day salary">
        <ChoiceCards form={form} name="per_day_basis" label="Per-day salary" />
    </Section>
    <Section letter="C" title="Period, cut-off and pay day">
      <div className="cs-grid cols-4">
        <Select form={form} name="pay_period" label="Pay period" />
        <Select form={form} name="inputs_lock" label="Cut-off" />
        <Select form={form} name="pay_day" label="Pay day" />
        <Select form={form} name="first_pay_run" label="First pay run" />
      </div>
    </Section>
    <Section letter="D" title="Processing rules">
      <Checks form={form} items={[["lop_after_cutoff", "LOP from attendance after the cut-off goes to next month"], ["prorate_joiners", "Pro-rate joiners and leavers by paid days"], ["late_marks", "3 late marks = half-day LOP"], ["arrears", "Arrears for back-dated revisions, with PF and ESI"], ["hold_salary", "Hold salary per employee, release in any later run"], ["round_net", "Round net pay to the nearest rupee"], ["finance_approval", "Finance approval before payment"], ["full_final", "Full-and-final within 2 working days of exit"]]} />
    </Section>
    <p className="cs-note">Saving adds a monthly pay group and its first period if you have none. Other period choices are saved as setup preferences; payroll processing remains monthly until those choices are configured for payroll.</p>
  </StepShell>;
}

type Component = {
  id:string;code:string;name:string;name_on_payslip:string|null;description:string|null;
  component_type:"earning"|"deduction"|"employer_contribution"|"reimbursement";
  calculation_basis:"manual"|"fixed_amount"|"percent_of_gross"|"formula";
  pay_frequency:"monthly"|"weekly"|"biweekly"|"semi_monthly"|null;
  amount_per_month:string|null;percentage?:string|null;rounding_rule:"nearest_rupee"|"round_up_rupee"|"round_down_rupee"|"exact_paise"|null;
  effective_from:string|null;taxable:boolean|null;pf_wage:boolean|null;esi_wage:boolean|null;
  counts_as_wages:boolean|null;bonus_wage:boolean|null;gratuity_wage:boolean|null;
  archived_at:string|null;
};
const TABS = [["earning", "Earnings"], ["deduction", "Deductions"], ["employer_contribution", "Employer contributions"], ["reimbursement", "Reimbursements"]] as const;
const BASIS = { manual: "Not configured", fixed_amount: "Flat", percent_of_gross: "% of gross", formula: "Formula" };
const COMPONENT_KIND: Record<string, string> = {
  basic:"Fixed",dearness_allowance:"Fixed",house_rent_allowance:"Fixed",special_allowance:"Fixed",
  conveyance_allowance:"Fixed",shift_night_allowance:"Variable",overtime:"Variable",
  minimum_wage_top_up:"Auto",arrears:"Auto",commission_incentive:"Variable",statutory_bonus:"Variable",
  leave_encashment:"Variable",
};
const mark = (value: boolean | null) => value === null ? "Not set" : value ? "Yes" : "No";
const formatReviewAmount = (value: number) =>
  new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2,maximumFractionDigits:2}).format(value);

export function ComponentsStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "components", { salary_company_id: ctx.company?.id ?? "" });
  const [items, setItems] = useState<Component[] | null>(null);
  const [tab, setTab] = useState<string>("earning");
  const [loadError, setLoadError] = useState("");
  const [salaryTemplates, setSalaryTemplates] = useState<Array<{ id: string; code: string; name: string; status: string }>>([]);
  const [wageReview, setWageReview] = useState<{total_allocated_monthly:string;lines:Array<{component_code:string;component_name:string;component_type:string;monthly_amount:string}>}|null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [templateLines, setTemplateLines] = useState<{ templateId: string; componentIds: string[] } | null>(null);
  const { busy, error, run } = useAction();
  const load = async () => {
    setLoadError("");
    try {
      const result = await api<{ items: Component[] }>("/hrms/payroll/setup/components");
      let nextItems = result.items.filter((item) => item.id && !item.archived_at);
      if (ctx.company?.id) {
        const templates = await api<{ items: Array<{ id: string; code: string; name: string; status: string }> }>(
          `/hrms/payroll/setup/salary-structures?company_id=${encodeURIComponent(ctx.company.id)}`,
        );
        setSalaryTemplates(templates.items.filter((item) => item.status === "active"));
      }
      setItems(nextItems);
      ctx.reload();
    } catch (problem) {
      setLoadError(errorText(problem));
    }
  };
  useEffect(() => { void load(); }, []);
  const selectedTemplate = form.str("salary_template_id");
  const annualCtc = form.str("test_annual_ctc");
  useEffect(() => {
    setTemplateLines(null);
    if (!selectedTemplate) return;
    let live = true;
    void api<{ lines: Array<{ pay_component_id: string }> }>(`/hrms/payroll/setup/salary-structures/${selectedTemplate}`)
      .then((structure) => { if (live) setTemplateLines({ templateId: selectedTemplate, componentIds: structure.lines.map((line) => line.pay_component_id) }); })
      .catch((problem) => { if (live) setLoadError(errorText(problem)); });
    return () => { live = false; };
  }, [selectedTemplate]);
  useEffect(() => {
    if (!selectedTemplate || !ctx.company?.id || !annualCtc || Number(annualCtc) <= 0) {
      setWageReview(null); setReviewError(""); setReviewLoading(false); return;
    }
    let live = true;
    const companyIdForReview=ctx.company.id;
    setWageReview(null);
    setReviewLoading(true); setReviewError("");
    void (async () => {
      try {
        const structure = await api<{lines:Array<{pay_component_id:string;calculation_method:"fixed_monthly"|"percent_of_ctc"|"formula";fixed_monthly_amount:string|null;percent_of_ctc:string|null;formula:string|null}>}>(`/hrms/payroll/setup/salary-structures/${selectedTemplate}`);
        const lines = structure.lines.map((line, index) => ({
          pay_component_id:line.pay_component_id,display_order:index+1,calculation_method:line.calculation_method,
          fixed_monthly_amount:line.calculation_method==="fixed_monthly"?line.fixed_monthly_amount:null,
          percent_of_ctc:line.calculation_method==="percent_of_ctc"?line.percent_of_ctc:null,
          formula:line.calculation_method==="formula"?line.formula:null,
        }));
        const result = await api<{total_allocated_monthly:string;lines:Array<{component_code:string;component_name:string;component_type:string;monthly_amount:string}>}>(
          "/hrms/payroll/setup/salary-structures/preview",
          {method:"POST",body:JSON.stringify({company_id:companyIdForReview,annual_ctc:annualCtc,lines})},
        );
        if (live) setWageReview(result);
      } catch (problem) {
        if (live) { setWageReview(null); setReviewError(errorText(problem)); }
      } finally { if (live) setReviewLoading(false); }
    })();
    return () => { live = false; };
  }, [selectedTemplate, annualCtc, ctx.company?.id]);
  const earningReviewLines = wageReview?.lines.filter(line=>line.component_type==="earning") ?? [];
  const deductionReviewLines = wageReview?.lines.filter(line=>line.component_type==="deduction") ?? [];
  const reviewRows = earningReviewLines.map(line => ({
    line,component:items?.find(item=>item.code===line.component_code),
  }));
  const reviewConfigured = reviewRows.length > 0 && reviewRows.every(({component})=>component !== undefined && typeof component.counts_as_wages==="boolean");
  const excludedMonthly = reviewRows.reduce((sum,{line,component})=>sum+(component?.counts_as_wages===false?Number(line.monthly_amount):0),0);
  const allocatedMonthly = reviewRows.reduce((sum,{line})=>sum+Number(line.monthly_amount),0);
  const excludedShare = allocatedMonthly > 0 ? excludedMonthly / allocatedMonthly * 100 : 0;
  const showReview = Boolean(selectedTemplate && annualCtc && Number(annualCtc)>0);
  const earningMonthlyTotal = earningReviewLines.reduce((sum,line)=>sum+Number(line.monthly_amount),0);
  const deductionMonthlyTotal = deductionReviewLines.reduce((sum,line)=>sum+Number(line.monthly_amount),0);
  const templateReady = Boolean(selectedTemplate) && templateLines?.templateId === selectedTemplate;
  const templateItems = templateReady ? items?.filter((item) => templateLines?.componentIds.includes(item.id)) ?? [] : [];
  const shown = templateItems.filter((item) => item.component_type === tab);
  const flag = (item: Component, key: "counts_as_wages" | "pf_wage" | "esi_wage" | "bonus_wage" | "gratuity_wage" | "taxable", label: string) => {
    const value = item[key];
    const next = value === null ? true : value === true ? false : null;
    return <button type="button" className="cs-flag" aria-label={`${item.name}: ${label}, currently ${mark(value)}. Select to change.`} aria-pressed={value === true} disabled={busy || !showReview}
      onClick={() => void run(async () => {
        const updated = await api<Component>(`/hrms/payroll/setup/components/${item.id}`, {
          method: "PATCH", body: JSON.stringify({ [key]: next }),
        });
        setItems((current) => current?.map((entry) => entry.id === item.id ? updated : entry) ?? null);
      })}>
      {key === "counts_as_wages" ? <span className={`cs-tag ${value===true?"is-ok":value===false?"is-next":""}`}>{value === null ? "Not set" : value ? "Wages" : "Excluded"}</span> : mark(value)}
    </button>;
  };
   const submit = () => run(async () => {
     if (!form.str("salary_template_id")) throw new Error("Select a salary template to validate its wage composition.");
     await ctx.save("components", form.data); ctx.next();
   });

   return <div className="cs-component-step">
     <section className="cs-card cs-template-selector" aria-label="Salary template preview inputs">
        <label className="cs-field"><span>Salary template</span>
         <select value={form.str("salary_template_id")} onChange={(event) => form.set("salary_template_id", event.target.value)}>
           <option value="">{salaryTemplates.length ? "Select an active template" : "Create an active template first"}</option>
           {form.str("salary_template_id") && !salaryTemplates.some((item) => item.id === form.str("salary_template_id")) &&
             <option value={form.str("salary_template_id")}>{form.str("salary_template_id")} · saved value</option>}
           {salaryTemplates.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
         </select>
       </label>
        <label className="cs-field"><span>Sample annual CTC (₹)</span>
          <input type="number" min="1" value={form.str("test_annual_ctc")} placeholder="Enter an amount to preview" onChange={(event) => form.set("test_annual_ctc", event.target.value)} />
       </label>
        <p className="cs-note">Preview only. Choosing a template here does not assign it to an employee.</p>
     </section>
     <StepShell ctx={ctx} title="Salary components" subtitle="Each component knows how it is treated for wages, PF, ESI, bonus, gratuity and income tax." busy={busy} error={error || loadError} onSave={submit}
       extra={<><Link className="cs-button" href="/payroll/salary-components">Open component master</Link><Link className="cs-button" href="/payroll/salary-structures">Templates · {ctx.snapshot?.salaryStructures ?? 0}</Link></>}>
       {showReview&&<section className="cs-card cs-wage-review" aria-live="polite">
        <div className="cs-wage-review-heading"><div><span className="cs-eyebrow">TEMPLATE REVIEW</span><h3>50% wage rule</h3></div>
          {reviewLoading?<span className="cs-tag">Calculating preview</span>:reviewConfigured?<span className={`cs-tag ${excludedShare>=50?"is-bad":"is-ok"}`}>{excludedShare.toFixed(1)}% excluded</span>:<span className="cs-tag">Needs review</span>}
        </div>
        {reviewError?<p className="cs-alert" role="alert">{reviewError}</p>:
          <p>{reviewLoading?"Calculating the selected template against the entered annual CTC.":reviewConfigured
            ?excludedShare>=50?"Configured exclusions reach 50% or more of the template’s earning lines. Review the wage treatment before proceeding.":"Configured exclusions are below 50% of the template’s earning lines."
            :"Choose a template and annual CTC, then configure every component’s wage treatment to review this rule."}</p>}
        <small>Indicative composition check only. Confirm applicable statutory treatment independently; this does not calculate contributions or alter payroll.</small>
         {wageReview&&<div className="cs-wage-breakdown">
           <section aria-label="Earnings review">
             <header><h4>Earnings</h4><strong>{formatReviewAmount(earningMonthlyTotal)}</strong></header>
             {earningReviewLines.length
               ?<ul>{earningReviewLines.map((line,index)=><li key={`${line.component_code}-${index}`}><span>{line.component_name}</span><strong>{formatReviewAmount(Number(line.monthly_amount))}</strong></li>)}</ul>
               :<p>No earning lines are configured in this template.</p>}
           </section>
           <section aria-label="Deductions review">
             <header><h4>Deductions</h4><strong>{formatReviewAmount(deductionMonthlyTotal)}</strong></header>
             {deductionReviewLines.length
               ?<ul>{deductionReviewLines.map((line,index)=><li key={`${line.component_code}-${index}`}><span>{line.component_name}</span><strong>{formatReviewAmount(Number(line.monthly_amount))}</strong></li>)}</ul>
               :<p>No deduction lines are configured in this template.</p>}
           </section>
         </div>}
       </section>}
     {!selectedTemplate ? <p className="cs-note">Select a salary template to see its earnings and deductions.</p>
     : !templateReady || items === null ? <p className="cs-note">Loading template components…</p>
     : <>
     {!showReview && <p className="cs-note">Enter the sample annual CTC to enable the wage, PF, ESI, bonus, gratuity and tax settings.</p>}
     <div className="cs-tabs" role="tablist" aria-label="Component types">
      {TABS.map(([key, label]) => <button type="button" role="tab" key={key} aria-selected={tab === key} onClick={() => setTab(key)}>{label} {templateItems.filter((item) => item.component_type === key).length}</button>)}
    </div>
    <div className="cs-table-wrap"><table className="cs-table cs-components-table">
        <thead><tr><th>Component</th><th>Calculation</th><th>Wages</th><th>PF</th><th>ESI</th><th>Bonus</th><th>Gratuity</th><th>Income tax</th></tr></thead>
      <tbody>
          {!shown.length && <tr><td colSpan={8}>This template has no components in this category.</td></tr>}
        {shown.map((item) => <tr key={item.id}>
           <td><strong>{item.name}</strong><small>{" "}{COMPONENT_KIND[item.code]??(item.calculation_basis==="fixed_amount"?"Fixed":item.calculation_basis==="formula"?"Auto":"Variable")}</small></td>
           <td>{percentOfGross(item)||item.description||BASIS[item.calculation_basis]}</td>
          <td>{flag(item,"counts_as_wages","counts as wages")}</td>
          <td>{flag(item,"pf_wage","counts for PF")}</td><td>{flag(item,"esi_wage","counts for ESI")}</td>
          <td>{flag(item,"bonus_wage","counts for bonus")}</td><td>{flag(item,"gratuity_wage","counts for gratuity")}</td>
           <td>{flag(item,"taxable","income tax")}</td>
        </tr>)}
      </tbody>
    </table></div>
    <p className="cs-note">Rule changes save to the master component. Amounts stay in the salary template, and locked payroll runs are not recalculated.</p>
    </>}
     <p className="cs-note">When excluded allowances reach 50% or more of total remuneration, check the 50% wage rule; any amount above 50% is added back to wages for statutory calculations.</p>
     </StepShell>
   </div>;
}
