-- Additive payroll configuration masters. This migration stores setup only:
-- payroll calculation, approvals, and payment execution are unchanged.

ALTER TABLE core_pay_components
  ADD COLUMN IF NOT EXISTS taxable boolean,
  ADD COLUMN IF NOT EXISTS pf_wage boolean,
  ADD COLUMN IF NOT EXISTS esi_wage boolean;

ALTER TABLE core_statutory_contribution_rules
  ADD COLUMN IF NOT EXISTS epf_rate numeric(7,4)
    CHECK (epf_rate IS NULL OR epf_rate BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS eps_rate numeric(7,4)
    CHECK (eps_rate IS NULL OR eps_rate BETWEEN 0 AND 100);

ALTER TABLE core_pay_components
  DROP CONSTRAINT IF EXISTS core_pay_components_calculation_basis_check;
ALTER TABLE core_pay_components
  ADD CONSTRAINT core_pay_components_calculation_basis_check
  CHECK (calculation_basis IN ('manual','fixed_amount','percent_of_gross','formula'));

CREATE TABLE IF NOT EXISTS core_payroll_periods (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  pay_group_id uuid NOT NULL,
  period_code text NOT NULL CHECK (period_code ~ '^[a-z0-9][a-z0-9._/-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  period_start date NOT NULL,
  period_end date NOT NULL,
  cutoff_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,pay_group_id,period_code),
  FOREIGN KEY (tenant_id,pay_group_id) REFERENCES core_pay_groups(tenant_id,id),
  CHECK (period_end>=period_start)
);
CREATE INDEX IF NOT EXISTS core_payroll_periods_group_dates_idx
  ON core_payroll_periods(tenant_id,pay_group_id,period_start,period_end,status);

CREATE TABLE IF NOT EXISTS core_payroll_configuration_masters (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  master_type text NOT NULL CHECK (master_type IN (
    'professional_tax','lwf','income_tax','gratuity','bonus',
    'loan_advance','payment_mode','tax_declaration'
  )),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9._/-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description text CHECK (description IS NULL OR char_length(description)<=1000),
  state_code text CHECK (state_code IS NULL OR state_code ~ '^[A-Z0-9_-]{1,16}$'),
  regime text CHECK (regime IS NULL OR regime IN ('old','new')),
  effective_from date,
  effective_to date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  wage_ceiling numeric(15,2) CHECK (wage_ceiling IS NULL OR wage_ceiling>=0),
  employee_rate numeric(7,4) CHECK (employee_rate IS NULL OR employee_rate BETWEEN 0 AND 100),
  employer_rate numeric(7,4) CHECK (employer_rate IS NULL OR employer_rate BETWEEN 0 AND 100),
  epf_rate numeric(7,4) CHECK (epf_rate IS NULL OR epf_rate BETWEEN 0 AND 100),
  eps_rate numeric(7,4) CHECK (eps_rate IS NULL OR eps_rate BETWEEN 0 AND 100),
  standard_deduction numeric(15,2) CHECK (standard_deduction IS NULL OR standard_deduction>=0),
  minimum_service_years numeric(5,2) CHECK (minimum_service_years IS NULL OR minimum_service_years>=0),
  calculation_months_divisor numeric(7,3) CHECK (calculation_months_divisor IS NULL OR calculation_months_divisor>0),
  maximum_amount numeric(15,2) CHECK (maximum_amount IS NULL OR maximum_amount>=0),
  eligibility_wage_ceiling numeric(15,2) CHECK (eligibility_wage_ceiling IS NULL OR eligibility_wage_ceiling>=0),
  minimum_bonus_rate numeric(7,4) CHECK (minimum_bonus_rate IS NULL OR minimum_bonus_rate BETWEEN 0 AND 100),
  maximum_bonus_rate numeric(7,4) CHECK (maximum_bonus_rate IS NULL OR maximum_bonus_rate BETWEEN 0 AND 100),
  annual_limit numeric(15,2) CHECK (annual_limit IS NULL OR annual_limit>=0),
  requires_bank boolean,
  contribution_months smallint[] CHECK (
    contribution_months IS NULL OR
    (cardinality(contribution_months)<=12 AND contribution_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[])
  ),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to>=effective_from),
  CHECK (minimum_bonus_rate IS NULL OR maximum_bonus_rate IS NULL OR maximum_bonus_rate>=minimum_bonus_rate)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_payroll_configuration_masters_undated_code_idx
  ON core_payroll_configuration_masters(tenant_id,master_type,COALESCE(state_code,''),COALESCE(regime,''),code)
  WHERE effective_from IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS core_payroll_configuration_masters_dated_code_idx
  ON core_payroll_configuration_masters(tenant_id,master_type,COALESCE(state_code,''),COALESCE(regime,''),code,effective_from)
  WHERE effective_from IS NOT NULL;
CREATE INDEX IF NOT EXISTS core_payroll_configuration_masters_type_status_idx
  ON core_payroll_configuration_masters(tenant_id,master_type,status,name);

CREATE TABLE IF NOT EXISTS core_payroll_configuration_slabs (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  master_id uuid NOT NULL,
  display_order smallint NOT NULL CHECK (display_order BETWEEN 1 AND 100),
  range_from numeric(15,2) NOT NULL CHECK (range_from>=0),
  range_to numeric(15,2) CHECK (range_to IS NULL OR range_to>=range_from),
  fixed_amount numeric(15,2) CHECK (fixed_amount IS NULL OR fixed_amount>=0),
  rate_percent numeric(7,4) CHECK (rate_percent IS NULL OR rate_percent BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,master_id)
    REFERENCES core_payroll_configuration_masters(tenant_id,id) ON DELETE CASCADE,
  UNIQUE (tenant_id,master_id,display_order),
  CHECK (fixed_amount IS NOT NULL OR rate_percent IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS core_payroll_configuration_slabs_master_idx
  ON core_payroll_configuration_slabs(tenant_id,master_id,display_order);

ALTER TABLE core_salary_structures
  ALTER COLUMN grade_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS employment_type text;
ALTER TABLE core_salary_structures
  DROP CONSTRAINT IF EXISTS core_salary_structures_target_check;
ALTER TABLE core_salary_structures
  ADD CONSTRAINT core_salary_structures_target_check CHECK (
    num_nonnulls(grade_id,employment_type)=1
    AND (employment_type IS NULL OR employment_type IN ('full_time','part_time','contractor','intern'))
  );

CREATE OR REPLACE FUNCTION guard_salary_structure_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Salary structures are deactivated, not deleted' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND
     (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN
    RAISE EXCEPTION 'Salary structure tenant and company ownership cannot be changed' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.status<>'inactive'
       AND ROW(NEW.company_id,NEW.grade_id,NEW.employment_type,NEW.status)
         IS DISTINCT FROM ROW(OLD.company_id,OLD.grade_id,OLD.employment_type,OLD.status)) THEN
    PERFORM 1 FROM public.core_legal_entities c
    WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.company_id AND c.status='active'
      AND (c.effective_from IS NULL OR c.effective_from<=CURRENT_DATE)
      AND (c.effective_to IS NULL OR c.effective_to>=CURRENT_DATE);
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active company' USING ERRCODE='23514'; END IF;
    IF NEW.grade_id IS NOT NULL THEN
      PERFORM 1 FROM public.core_grades g
      WHERE g.tenant_id=NEW.tenant_id AND g.company_id=NEW.company_id AND g.id=NEW.grade_id
        AND g.status='active' AND (g.effective_from IS NULL OR g.effective_from<=CURRENT_DATE)
        AND (g.effective_to IS NULL OR g.effective_to>=CURRENT_DATE);
      IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active grade in this company' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  IF TG_OP='UPDATE' AND ROW(NEW.grade_id,NEW.employment_type)
       IS DISTINCT FROM ROW(OLD.grade_id,OLD.employment_type) THEN
    PERFORM 1
    FROM public.core_employees e
    LEFT JOIN public.core_designations d
      ON d.tenant_id=e.tenant_id AND d.company_id=e.company_id AND d.id=e.designation_id
    WHERE e.tenant_id=OLD.tenant_id AND e.salary_structure_id=OLD.id
      AND ((NEW.grade_id IS NOT NULL AND d.grade_id IS NOT NULL AND d.grade_id IS DISTINCT FROM NEW.grade_id)
        OR (NEW.employment_type IS NOT NULL AND e.employment_type IS DISTINCT FROM NEW.employment_type))
    LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'Reassign employees whose grade or employment type differs before changing this template target' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $guard$;

CREATE OR REPLACE FUNCTION guard_employee_salary_structure() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE
  structure_grade_id uuid;
  structure_employment_type text;
  employee_grade_id uuid;
BEGIN
  IF TG_OP='UPDATE' AND NEW.salary_structure_id IS NOT DISTINCT FROM OLD.salary_structure_id
     AND NEW.designation_id IS NOT DISTINCT FROM OLD.designation_id
     AND NEW.employment_type IS NOT DISTINCT FROM OLD.employment_type THEN
    RETURN NEW;
  END IF;
  IF NEW.salary_structure_id IS NULL THEN RETURN NEW; END IF;
  SELECT s.grade_id,s.employment_type INTO structure_grade_id,structure_employment_type
  FROM public.core_salary_structures s
  WHERE s.tenant_id=NEW.tenant_id AND s.company_id=NEW.company_id AND s.id=NEW.salary_structure_id
    AND s.status='active'
    AND (s.effective_from IS NULL OR s.effective_from<=CURRENT_DATE)
    AND (s.effective_to IS NULL OR s.effective_to>=CURRENT_DATE);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose an active salary structure in the employee company' USING ERRCODE='23514';
  END IF;
  IF structure_employment_type IS NOT NULL AND NEW.employment_type IS DISTINCT FROM structure_employment_type THEN
    RAISE EXCEPTION 'Salary structure employment type must match the employee' USING ERRCODE='23514';
  END IF;
  IF structure_grade_id IS NOT NULL AND NEW.designation_id IS NOT NULL THEN
    SELECT d.grade_id INTO employee_grade_id FROM public.core_designations d
    WHERE d.tenant_id=NEW.tenant_id AND d.company_id=NEW.company_id AND d.id=NEW.designation_id;
    IF employee_grade_id IS NOT NULL AND employee_grade_id IS DISTINCT FROM structure_grade_id THEN
      RAISE EXCEPTION 'Salary structure grade must match the employee designation grade' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;

DROP TRIGGER IF EXISTS employee_salary_structure_guard ON core_employees;
CREATE TRIGGER employee_salary_structure_guard
  BEFORE INSERT OR UPDATE OF salary_structure_id,designation_id,employment_type ON core_employees
  FOR EACH ROW EXECUTE FUNCTION guard_employee_salary_structure();

DO $payroll_setup_rls$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_payroll_periods',
    'core_payroll_configuration_masters',
    'core_payroll_configuration_slabs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        target
      );
    END IF;
  END LOOP;
END;
$payroll_setup_rls$;

GRANT SELECT,INSERT,UPDATE ON TABLE core_payroll_periods,core_payroll_configuration_masters TO zefohr_trial_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE core_payroll_configuration_slabs TO zefohr_trial_app;
REVOKE DELETE ON TABLE core_payroll_periods,core_payroll_configuration_masters FROM zefohr_trial_app;
GRANT SELECT,UPDATE ON TABLE core_pay_components TO zefohr_trial_app;
GRANT SELECT,UPDATE ON TABLE core_salary_structures TO zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('029_payroll_setup_masters')
ON CONFLICT (version) DO NOTHING;
