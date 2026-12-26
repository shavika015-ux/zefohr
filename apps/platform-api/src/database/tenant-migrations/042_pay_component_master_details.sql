-- Extend the tenant pay-component master with optional display, frequency,
-- calculation, effective-date, and classification settings.
-- Existing payroll values and locked payroll snapshots are not rewritten.

ALTER TABLE core_pay_components
  ADD COLUMN IF NOT EXISTS name_on_payslip text
    CHECK (name_on_payslip IS NULL OR char_length(btrim(name_on_payslip)) BETWEEN 1 AND 100),
  ADD COLUMN IF NOT EXISTS pay_frequency text
    CHECK (pay_frequency IS NULL OR pay_frequency IN ('monthly','weekly','biweekly','semi_monthly')),
  ADD COLUMN IF NOT EXISTS amount_per_month numeric(15,2)
    CHECK (amount_per_month IS NULL OR amount_per_month >= 0),
  ADD COLUMN IF NOT EXISTS rounding_rule text
    CHECK (rounding_rule IS NULL OR rounding_rule IN ('nearest_rupee','round_up_rupee','round_down_rupee','exact_paise')),
  ADD COLUMN IF NOT EXISTS effective_from date,
  ADD COLUMN IF NOT EXISTS prorate_by_paid_days boolean,
  ADD COLUMN IF NOT EXISTS bonus_wage boolean,
  ADD COLUMN IF NOT EXISTS gratuity_wage boolean,
  ADD COLUMN IF NOT EXISTS counts_as_wages boolean;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('042_pay_component_master_details')
ON CONFLICT (version) DO NOTHING;
