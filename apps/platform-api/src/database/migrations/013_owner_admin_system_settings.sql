CREATE TABLE IF NOT EXISTS platform_company_setup_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_key text NOT NULL CHECK (
    master_key ~ '^company-setup:[a-z0-9-]{2,40}:[a-z0-9_-]{1,80}$'
  ),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text,
  metadata jsonb NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id),
  updated_by uuid REFERENCES users(id),
  UNIQUE (master_key,code)
);
CREATE INDEX IF NOT EXISTS platform_company_setup_options_active_idx
  ON platform_company_setup_options(master_key,is_active,sort_order,name);

GRANT SELECT,INSERT,UPDATE ON TABLE platform_company_setup_options TO zefohr_platform_app;
REVOKE DELETE ON TABLE platform_company_setup_options FROM zefohr_platform_app;

-- Seed only values already supported by the HRMS code and Company Setup
-- masters. These rows contain labels and stable codes, not salary or legal data.
WITH options(master_key,code,name,sort_order) AS (VALUES
  ('company-setup:payroll:component_type','earning','Earning',10),
  ('company-setup:payroll:component_type','deduction','Deduction',20),
  ('company-setup:payroll:component_type','employer_contribution','Employer contribution',30),
  ('company-setup:payroll:component_type','reimbursement','Reimbursement',40),
  ('company-setup:payroll:calculation_basis','manual','Not configured',10),
  ('company-setup:payroll:calculation_basis','fixed_amount','Fixed amount',20),
  ('company-setup:payroll:calculation_basis','percent_of_gross','Percentage of gross',30),
  ('company-setup:payroll:calculation_basis','formula','Formula (configured on template)',40),
  ('company-setup:payroll:template_calculation_method','fixed_monthly','Fixed monthly amount',10),
  ('company-setup:payroll:template_calculation_method','percent_of_ctc','% of monthly CTC',20),
  ('company-setup:payroll:template_calculation_method','formula','Formula',30),
  ('company-setup:pay-cycle:per_day_basis','calendar_days','Calendar days',10),
  ('company-setup:pay-cycle:per_day_basis','fixed_30','Fixed 30 days',20),
  ('company-setup:pay-cycle:per_day_basis','fixed_26','Fixed 26 days',30),
  ('company-setup:pay-cycle:per_day_basis','working_days','Working days',40),
  ('company-setup:pay-cycle:work_days','sun','SUN',10),
  ('company-setup:pay-cycle:work_days','mon','MON',20),
  ('company-setup:pay-cycle:work_days','tue','TUE',30),
  ('company-setup:pay-cycle:work_days','wed','WED',40),
  ('company-setup:pay-cycle:work_days','thu','THU',50),
  ('company-setup:pay-cycle:work_days','fri','FRI',60),
  ('company-setup:pay-cycle:work_days','sat','SAT',70)
)
INSERT INTO platform_company_setup_options(master_key,code,name,sort_order,metadata,is_active)
SELECT master_key,code,name,sort_order,
       CASE WHEN master_key LIKE 'company-setup:payroll:%'
         THEN '{"fixed_code":true}'::jsonb ELSE '{}'::jsonb END,
       true
FROM options
ON CONFLICT (master_key,code) DO NOTHING;
