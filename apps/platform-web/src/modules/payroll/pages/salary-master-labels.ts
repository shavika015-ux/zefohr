import { api } from "../../../lib/api";

export type SalaryMasterLabels = {
  component_type: Record<"earning" | "deduction" | "employer_contribution" | "reimbursement", string>;
  calculation_basis: Record<"manual" | "fixed_amount" | "percent_of_gross" | "formula", string>;
  template_calculation_method: Record<"fixed_monthly" | "percent_of_ctc" | "formula", string>;
};

export const defaultSalaryMasterLabels: SalaryMasterLabels = {
  component_type: {
    earning: "Earning",
    deduction: "Deduction",
    employer_contribution: "Employer contribution",
    reimbursement: "Reimbursement",
  },
  calculation_basis: {
    manual: "Not configured",
    fixed_amount: "Fixed amount",
    percent_of_gross: "Percentage of gross",
    formula: "Formula (configured on template)",
  },
  template_calculation_method: {
    fixed_monthly: "Fixed monthly amount",
    percent_of_ctc: "% of monthly CTC",
    formula: "Formula",
  },
};

type SalaryMasterRow = {
  master_key: string;
  code: string;
  name: string;
};

export async function loadSalaryMasterLabels() {
  const result = await api<{ items: SalaryMasterRow[]; systemSettingsReady: boolean }>(
    "/hrms/payroll/setup/salary-master-options",
  );
  const labels: SalaryMasterLabels = {
    component_type: { ...defaultSalaryMasterLabels.component_type },
    calculation_basis: { ...defaultSalaryMasterLabels.calculation_basis },
    template_calculation_method: { ...defaultSalaryMasterLabels.template_calculation_method },
  };
  const keys: Record<string, keyof SalaryMasterLabels> = {
    "company-setup:payroll:component_type": "component_type",
    "company-setup:payroll:calculation_basis": "calculation_basis",
    "company-setup:payroll:template_calculation_method": "template_calculation_method",
  };
  for (const item of result.items) {
    const group = keys[item.master_key];
    if (group && Object.hasOwn(labels[group], item.code)) {
      (labels[group] as Record<string, string>)[item.code] = item.name;
    }
  }
  return { labels, systemSettingsReady: result.systemSettingsReady };
}
