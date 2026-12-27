-- State levies need more than the shared payroll master held: Labour Welfare Fund is mostly a fixed
-- rupee amount, and Professional Tax can differ for women, for one month a year, and by local body.
ALTER TABLE core_payroll_configuration_masters
  ADD COLUMN IF NOT EXISTS employee_amount numeric(15,2) CHECK (employee_amount IS NULL OR employee_amount>=0),
  ADD COLUMN IF NOT EXISTS employer_amount numeric(15,2) CHECK (employer_amount IS NULL OR employer_amount>=0),
  ADD COLUMN IF NOT EXISTS employee_maximum numeric(15,2) CHECK (employee_maximum IS NULL OR employee_maximum>=0),
  ADD COLUMN IF NOT EXISTS employer_maximum numeric(15,2) CHECK (employer_maximum IS NULL OR employer_maximum>=0),
  ADD COLUMN IF NOT EXISTS wage_period text CHECK (wage_period IS NULL OR wage_period IN ('monthly','half_yearly')),
  ADD COLUMN IF NOT EXISTS special_month smallint CHECK (special_month IS NULL OR special_month BETWEEN 1 AND 12),
  ADD COLUMN IF NOT EXISTS locality text CHECK (locality IS NULL OR char_length(btrim(locality)) BETWEEN 1 AND 80);

ALTER TABLE core_payroll_configuration_slabs
  ADD COLUMN IF NOT EXISTS gender text CHECK (gender IS NULL OR gender IN ('male','female')),
  ADD COLUMN IF NOT EXISTS special_amount numeric(15,2) CHECK (special_amount IS NULL OR special_amount>=0);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('055_state_levy_details') ON CONFLICT (version) DO NOTHING;
