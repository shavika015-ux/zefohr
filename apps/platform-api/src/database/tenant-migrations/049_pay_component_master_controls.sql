ALTER TABLE core_pay_components
  ADD COLUMN IF NOT EXISTS max_amount_per_month numeric(15,2)
    CHECK (max_amount_per_month IS NULL OR max_amount_per_month >= 0),
  ADD COLUMN IF NOT EXISTS counts_for_overtime_rate boolean,
  ADD COLUMN IF NOT EXISTS tax_exemption_section text
    CHECK (tax_exemption_section IS NULL OR tax_exemption_section IN ('none','80c','80d','hra_rent','home_loan','nps','other')),
  ADD COLUMN IF NOT EXISTS show_on_payslip boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('049_pay_component_master_controls') ON CONFLICT (version) DO NOTHING;
