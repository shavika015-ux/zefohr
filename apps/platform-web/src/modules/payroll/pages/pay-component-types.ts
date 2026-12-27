export type PayFrequency = "monthly" | "weekly" | "biweekly" | "semi_monthly";

export type PayComponent = {
  id: string;
  code: string;
  name: string;
  name_on_payslip: string | null;
  description: string | null;
  component_type: "earning" | "deduction" | "employer_contribution" | "reimbursement";
  calculation_basis: "manual" | "fixed_amount" | "percent_of_gross" | "formula";
  pay_frequency: PayFrequency | null;
  amount_per_month: string | null;
  percentage?: string | null;
  rounding_rule: "nearest_rupee" | "round_up_rupee" | "round_down_rupee" | "exact_paise" | null;
  effective_from: string | null;
  taxable: boolean | null;
  pf_wage: boolean | null;
  esi_wage: boolean | null;
  prorate_by_paid_days: boolean | null;
  bonus_wage: boolean | null;
  gratuity_wage: boolean | null;
  counts_as_wages: boolean | null;
  max_amount_per_month: string | null;
  counts_for_overtime_rate: boolean | null;
  tax_exemption_section: "none" | "80c" | "80d" | "hra_rent" | "home_loan" | "nps" | "other" | null;
  show_on_payslip: boolean;
  is_active: boolean;
  archived_at: string | null;
};

export const percentOfGross = (component: { calculation_basis: string; percentage?: string | null }) =>
  component.calculation_basis === "percent_of_gross" && component.percentage
    ? `${Number(component.percentage)}% of gross` : "";
