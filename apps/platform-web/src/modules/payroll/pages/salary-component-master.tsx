import { useEffect, useState, type FormEvent } from "react";
import { useLocation, Link } from "wouter";
import { Save } from "lucide-react";
import { api } from "../../../lib/api";
import { PageHeading } from "../../../components/workspace-layout";
import { LoadingState } from "../../../components/ui";
import type { PayComponent, PayFrequency } from "./pay-component-types";
import { defaultSalaryMasterLabels, loadSalaryMasterLabels } from "./salary-master-labels";
import "./payroll-component-master.css";

type ComponentForm = {
  code: string;
  name: string;
  name_on_payslip: string;
  description: string;
  component_type: PayComponent["component_type"];
  calculation_basis: PayComponent["calculation_basis"];
  pay_frequency: PayFrequency | null;
  amount_per_month: string;
  percentage: string;
  rounding_rule: PayComponent["rounding_rule"];
  effective_from: string;
  taxable: boolean | null;
  pf_wage: boolean | null;
  esi_wage: boolean | null;
  prorate_by_paid_days: boolean | null;
  bonus_wage: boolean | null;
  gratuity_wage: boolean | null;
  counts_as_wages: boolean | null;
  max_amount_per_month: string;
  counts_for_overtime_rate: boolean | null;
  tax_exemption_section: NonNullable<PayComponent["tax_exemption_section"]> | "";
  show_on_payslip: boolean;
  is_active: boolean;
};

const emptyComponent: ComponentForm = {
  code: "",
  name: "",
  name_on_payslip: "",
  description: "",
  component_type: "earning",
  calculation_basis: "fixed_amount",
  pay_frequency: "monthly",
  amount_per_month: "",
  percentage: "",
  rounding_rule: "nearest_rupee",
  effective_from: "",
  taxable: null,
  pf_wage: null,
  esi_wage: null,
  prorate_by_paid_days: null,
  bonus_wage: null,
  gratuity_wage: null,
  counts_as_wages: null,
  max_amount_per_month: "",
  counts_for_overtime_rate: null,
  tax_exemption_section: "",
  show_on_payslip: true,
  is_active: true,
};

const frequencyLabel: Record<PayFrequency, string> = {
  monthly: "Monthly",
  weekly: "Weekly",
  biweekly: "Every two weeks",
  semi_monthly: "Twice monthly",
};
const roundingLabel: Record<NonNullable<PayComponent["rounding_rule"]>, string> = {
  nearest_rupee: "Nearest rupee",
  round_up_rupee: "Round up to rupee",
  round_down_rupee: "Round down to rupee",
  exact_paise: "Exact paise",
};
const componentRules = [
  ["taxable", "Taxable", "Counts toward income tax classification."],
  ["prorate_by_paid_days", "Prorate by paid days", "Reduces for loss of pay."],
  ["pf_wage", "Part of PF wages", "Use for PF wage classification."],
  ["esi_wage", "Part of ESI wages", "Use for ESI wage classification."],
] as const;
const componentLimitRules = [
  ["counts_as_wages", "Counts as wages", "Employer-defined wage classification."],
  ["bonus_wage", "Counts towards bonus wages", "Use when confirmed for this component."],
  ["gratuity_wage", "Counts towards gratuity wages", "Use when confirmed for this component."],
  ["counts_for_overtime_rate", "Counts for overtime rate", "Use when confirmed for this component."],
] as const;

function RuleSwitch({
  label,
  help,
  value,
  onChange,
  allowUnset = true,
}: {
  label: string;
  help: string;
  value: boolean | null;
  onChange: (value: boolean | null) => void;
  allowUnset?: boolean;
}) {
  return <div className="pay-component-rule">
    <span className="pay-component-rule-copy"><strong>{label}</strong><small>{help}</small></span>
    <div className="pay-component-rule-control">
      <button type="button" role="switch" aria-checked={value === true}
        aria-label={`${label}: ${value === null ? "Not configured" : value ? "Yes" : "No"}`}
        className={`pay-component-switch ${value === true ? "is-on" : ""} ${value === null ? "is-unset" : ""}`}
        onClick={() => onChange(value === true ? false : true)}><span /></button>
      <span className={`pay-component-rule-value ${value === null ? "is-unset" : ""}`}>
        {value === null ? "Not configured" : value ? "Yes" : "No"}
      </span>
      {allowUnset && value !== null && <button type="button" className="pay-component-rule-reset" onClick={() => onChange(null)}>Reset</button>}
    </div>
  </div>;
}

function formFromComponent(component: PayComponent): ComponentForm {
  return {
    code: component.code,
    name: component.name,
    name_on_payslip: component.name_on_payslip ?? "",
    description: component.description ?? "",
    component_type: component.component_type,
    calculation_basis: component.calculation_basis,
    pay_frequency: component.pay_frequency,
    amount_per_month: component.amount_per_month ?? "",
    percentage: component.percentage ? String(Number(component.percentage)) : "",
    rounding_rule: component.rounding_rule,
    effective_from: component.effective_from?.slice(0, 10) ?? "",
    taxable: component.taxable,
    pf_wage: component.pf_wage,
    esi_wage: component.esi_wage,
    prorate_by_paid_days: component.prorate_by_paid_days,
    bonus_wage: component.bonus_wage,
    gratuity_wage: component.gratuity_wage,
    counts_as_wages: component.counts_as_wages,
    max_amount_per_month: component.max_amount_per_month ?? "",
    counts_for_overtime_rate: component.counts_for_overtime_rate,
    tax_exemption_section: component.tax_exemption_section ?? "",
    show_on_payslip: component.show_on_payslip,
    is_active: component.is_active,
  };
}

export function SalaryComponentMasterPage({ componentId }: { componentId?: string }) {
  const [, setLocation] = useLocation();
  const editing = Boolean(componentId);
  const [form, setForm] = useState<ComponentForm>(emptyComponent);
  const [loading, setLoading] = useState(editing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [salaryLabels, setSalaryLabels] = useState(defaultSalaryMasterLabels);
  const [labelsWarning, setLabelsWarning] = useState("");

  useEffect(() => {
    let live = true;
    void loadSalaryMasterLabels().then(({ labels, systemSettingsReady }) => {
      if (!live) return;
      setSalaryLabels(labels);
      if (!systemSettingsReady) setLabelsWarning("Owner Admin salary labels are not connected yet; built-in labels are shown.");
    }).catch(() => {
      if (live) setLabelsWarning("Shared salary labels could not be loaded; built-in labels are shown.");
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    setLoadFailed(false);
    if (!componentId) {
      setForm(emptyComponent);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setError("");
    void api<{ items: PayComponent[] }>("/hrms/payroll/setup/components")
      .then(({ items }) => {
        if (!live) return;
        const component = items.find((item) => item.id === componentId);
        if (!component) {
          setError("Salary component not found.");
          setLoadFailed(true);
        } else if (component.archived_at) {
          setError("This salary component is archived. Restore it from the component master before editing.");
          setLoadFailed(true);
        } else {
          setForm(formFromComponent(component));
        }
      })
      .catch((problem) => {
        if (!live) return;
        setError(problem instanceof Error ? problem.message : "Could not load the salary component.");
        setLoadFailed(true);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, [componentId]);

  const saveComponent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const keepAdding = submitter?.dataset.saveAnother === "true";
    const { code, ...updates } = form;
    const byPercentage = updates.calculation_basis === "percent_of_gross";
    const data = {
      ...updates,
      name: updates.name.trim(),
      name_on_payslip: updates.name_on_payslip.trim() || null,
      description: updates.description.trim() || null,
      amount_per_month: byPercentage ? null : updates.amount_per_month.trim() || null,
      percentage: byPercentage ? updates.percentage.trim() || null : null,
      effective_from: updates.effective_from || null,
      max_amount_per_month: updates.max_amount_per_month.trim() || null,
      tax_exemption_section: updates.tax_exemption_section || null,
    };
    try {
      await api(editing ? `/hrms/payroll/setup/components/${componentId}` : "/hrms/payroll/setup/components", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(editing ? data : { ...data, code: code.trim().toLowerCase() }),
      });
      if (keepAdding) {
        setForm(emptyComponent);
        setNotice("Salary component created. Add another component or return to the master.");
      } else {
        setLocation("/payroll/salary-components");
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the salary component.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusy(false);
    }
  };

  const title = editing ? "Edit salary component" : "Add salary component";
  return <div className="hrms-page">
    <PageHeading title={title}
      description="Save this component to the salary component master, then select it in salary templates."
      action={<Link className="secondary-button" href="/payroll/salary-components">Back to component master</Link>} />
    {error && <div className="hr-alert error" role="alert">{error}</div>}
    {notice && <div className="hr-alert success" role="status">{notice}</div>}
    {labelsWarning && <div className="hr-alert" role="status">{labelsWarning}</div>}
    {loading ? <LoadingState label="Loading salary component…" /> : !loadFailed && <form className="pay-component-editor" onSubmit={(event) => void saveComponent(event)}>
      <div className="pay-component-editor-main">
        <section className="pay-component-form-section">
          <header><h3>Basics</h3></header>
          <div className="pay-component-form-grid">
            <label>Component name<input required minLength={2} maxLength={100} value={form.name}
              onChange={(event) => setForm(current => ({ ...current, name: event.target.value,
                code: editing ? current.code : event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) }))} /></label>
            <label>Name on payslip<input maxLength={100} value={form.name_on_payslip}
              onChange={(event) => setForm(current => ({ ...current, name_on_payslip: event.target.value }))}
              placeholder={form.name || "Same as component name"} /></label>
            <label>Component type<select value={form.component_type}
              onChange={(event) => setForm(current => ({ ...current, component_type: event.target.value as PayComponent["component_type"] }))}>
              {Object.entries(salaryLabels.component_type).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Pay frequency<select value={form.pay_frequency ?? "unset"}
              onChange={(event) => setForm(current => ({ ...current, pay_frequency: event.target.value === "unset" ? null : event.target.value as PayFrequency }))}>
              <option value="unset">Not configured</option>
              {Object.entries(frequencyLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          </div>
          <details className="pay-component-code"><summary>Description</summary>
            <div className="pay-component-form-grid">
              <label className="pay-component-wide">Description<textarea rows={2} maxLength={500} value={form.description}
                onChange={(event) => setForm(current => ({ ...current, description: event.target.value }))} /></label>
            </div>
          </details>
        </section>
        <section className="pay-component-form-section">
          <header><h3>Calculation</h3></header>
          <div className="pay-component-form-grid">
            <label>Calculated as<select value={form.calculation_basis}
              onChange={(event) => setForm(current => ({ ...current, calculation_basis: event.target.value as PayComponent["calculation_basis"] }))}>
              {Object.entries(salaryLabels.calculation_basis).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            {form.calculation_basis === "percent_of_gross" ? <label>Percentage of gross (%)<input type="number" required min="0.0001" max="100" step="0.0001"
              value={form.percentage} onChange={(event) => setForm(current => ({ ...current, percentage: event.target.value }))} placeholder="For example 12" /></label>
            : <label>Amount per month (₹)<input type="number" min="0" step="0.01" value={form.amount_per_month}
              onChange={(event) => setForm(current => ({ ...current, amount_per_month: event.target.value }))} placeholder="Leave blank to configure later" /></label>}
            <label>Rounding<select value={form.rounding_rule ?? "unset"}
              onChange={(event) => setForm(current => ({ ...current, rounding_rule: event.target.value === "unset" ? null : event.target.value as NonNullable<PayComponent["rounding_rule"]> }))}>
              <option value="unset">Not configured</option>
              {Object.entries(roundingLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Effective from<input type="date" value={form.effective_from}
              onChange={(event) => setForm(current => ({ ...current, effective_from: event.target.value }))} /></label>
          </div>
        </section>
        <section className="pay-component-form-section">
          <header><h3>Limits and statutory treatment</h3></header>
          <div className="pay-component-form-grid">
            <label>Component code<input required minLength={2} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{1,39}"
              disabled={editing} value={form.code} onChange={(event) => setForm(current => ({ ...current, code: event.target.value }))} /></label>
            <label>Maximum per month (₹)<input type="number" min="0" step="0.01" value={form.max_amount_per_month}
              onChange={(event) => setForm(current => ({ ...current, max_amount_per_month: event.target.value }))} placeholder="No limit configured" /></label>
            <label>Tax exemption section<select value={form.tax_exemption_section}
              onChange={(event) => setForm(current => ({ ...current, tax_exemption_section: event.target.value as ComponentForm["tax_exemption_section"] }))}>
              <option value="">Not configured</option><option value="none">None</option><option value="80c">Section 80C</option>
              <option value="80d">Section 80D</option><option value="hra_rent">HRA / rent</option><option value="home_loan">Home loan</option>
              <option value="nps">NPS</option><option value="other">Other</option>
            </select></label>
          </div>
          <div className="pay-component-rule-grid">
            {componentLimitRules.map(([key, label, help]) => <RuleSwitch key={key} label={label} help={help} value={form[key]}
              onChange={(value) => setForm(current => ({ ...current, [key]: value }))} />)}
          </div>
        </section>
        <section className="pay-component-form-section">
          <header><h3>Rules</h3></header>
          <div className="pay-component-rule-grid">
            {componentRules.map(([key, label, help]) => <RuleSwitch key={key} label={label} help={help} value={form[key]}
              onChange={(value) => setForm(current => ({ ...current, [key]: value }))} />)}
            <RuleSwitch label="Show on payslip" help="Visible to the employee." value={form.show_on_payslip} allowUnset={false}
              onChange={(value) => setForm(current => ({ ...current, show_on_payslip: value === true }))} />
            <RuleSwitch label="Active" help="Available in new salary templates." value={form.is_active} allowUnset={false}
              onChange={(value) => setForm(current => ({ ...current, is_active: value === true }))} />
          </div>
        </section>
      </div>
      <aside className="pay-component-editor-rail">
        <section className="pay-component-preview">
          <h3>Preview · sample CTC ₹12,00,000</h3>
          <div><span>Basic</span><strong>₹50,000</strong></div>
          <div><span>House rent allowance</span><strong>₹25,000</strong></div>
          <div className="pay-component-preview-current"><span>{form.name_on_payslip.trim() || form.name || "New component"}</span>
            <strong>{form.calculation_basis === "percent_of_gross" ? form.percentage ? `${form.percentage}% of gross` : "Not configured"
              : form.amount_per_month ? `₹${Number(form.amount_per_month).toLocaleString("en-IN")}` : "Not configured"}</strong></div>
          <div><span>Special allowance</span><strong>Balance</strong></div>
          <small>Illustrative breakdown only. The component stays unconfigured until its amount or percentage is entered.</small>
        </section>
        <section className="pay-component-side-note"><strong>Who can add this</strong><p>Users with payroll setup permissions can configure components.</p></section>
        <section className="pay-component-side-note is-caution"><strong>Effective date</strong><p>Record the intended effective date. Locked payroll runs are not recalculated.</p></section>
      </aside>
      <div className="hr-form-actions pay-component-editor-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setLocation("/payroll/salary-components")}>Cancel</button>
        {!editing && <button type="submit" className="secondary-button" data-save-another="true" disabled={busy}>
          {busy ? "Saving…" : "Save and add another"}
        </button>}
        <button type="submit" className="primary-button" disabled={busy}><Save size={14} />{busy ? "Saving…" : editing ? "Update component" : "Save component"}</button>
      </div>
    </form>}
  </div>;
}
