CREATE TABLE IF NOT EXISTS core_salary_structures (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  grade_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description text CHECK (description IS NULL OR char_length(description)<=1000),
  currency_code text NOT NULL DEFAULT 'INR' CHECK (currency_code ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  effective_from date,
  effective_to date,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,company_id,id),
  UNIQUE (tenant_id,company_id,code),
  FOREIGN KEY (tenant_id,company_id) REFERENCES core_legal_entities(tenant_id,id),
  FOREIGN KEY (tenant_id,company_id,grade_id) REFERENCES core_grades(tenant_id,company_id,id),
  CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
);

CREATE INDEX IF NOT EXISTS core_salary_structures_grade_status_idx
  ON core_salary_structures(tenant_id,company_id,grade_id,status,effective_from,effective_to);

CREATE TABLE IF NOT EXISTS core_salary_structure_lines (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  salary_structure_id uuid NOT NULL,
  pay_component_id uuid NOT NULL,
  display_order smallint NOT NULL CHECK (display_order BETWEEN 1 AND 100),
  calculation_method text NOT NULL
    CHECK (calculation_method IN ('fixed_monthly','percent_of_ctc','formula')),
  fixed_monthly_amount numeric(15,2),
  percent_of_ctc numeric(9,4),
  formula text CHECK (formula IS NULL OR char_length(btrim(formula)) BETWEEN 1 AND 250),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,company_id,salary_structure_id)
    REFERENCES core_salary_structures(tenant_id,company_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,pay_component_id)
    REFERENCES core_pay_components(tenant_id,id),
  UNIQUE (tenant_id,salary_structure_id,pay_component_id),
  UNIQUE (tenant_id,salary_structure_id,display_order),
  CHECK (
    (calculation_method='fixed_monthly' AND fixed_monthly_amount IS NOT NULL
      AND fixed_monthly_amount>=0 AND percent_of_ctc IS NULL AND formula IS NULL)
    OR
    (calculation_method='percent_of_ctc' AND fixed_monthly_amount IS NULL
      AND percent_of_ctc BETWEEN 0 AND 1000 AND formula IS NULL)
    OR
    (calculation_method='formula' AND fixed_monthly_amount IS NULL
      AND percent_of_ctc IS NULL AND formula IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS core_salary_structure_lines_order_idx
  ON core_salary_structure_lines(tenant_id,salary_structure_id,display_order);
CREATE INDEX IF NOT EXISTS core_salary_structure_lines_component_idx
  ON core_salary_structure_lines(tenant_id,pay_component_id);

ALTER TABLE core_salary_structures ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_salary_structures FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_salary_structures;
CREATE POLICY tenant_isolation ON core_salary_structures
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_salary_structure_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_salary_structure_lines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_salary_structure_lines;
CREATE POLICY tenant_isolation ON core_salary_structure_lines
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_employees ADD COLUMN IF NOT EXISTS salary_structure_id uuid;
DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='core_employees'::regclass AND conname='core_employees_salary_structure_company_fk'
  ) THEN
    ALTER TABLE core_employees ADD CONSTRAINT core_employees_salary_structure_company_fk
      FOREIGN KEY (tenant_id,company_id,salary_structure_id)
      REFERENCES core_salary_structures(tenant_id,company_id,id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='core_employees'::regclass AND conname='core_employees_salary_structure_company_check'
  ) THEN
    ALTER TABLE core_employees ADD CONSTRAINT core_employees_salary_structure_company_check
      CHECK (salary_structure_id IS NULL OR company_id IS NOT NULL);
  END IF;
END $constraints$;

CREATE INDEX IF NOT EXISTS core_employees_salary_structure_idx
  ON core_employees(tenant_id,company_id,salary_structure_id)
  WHERE salary_structure_id IS NOT NULL;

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
  IF TG_OP='INSERT' THEN
    PERFORM 1 FROM public.core_legal_entities c
    WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.company_id AND c.status='active'
      AND (c.effective_from IS NULL OR c.effective_from<=CURRENT_DATE)
      AND (c.effective_to IS NULL OR c.effective_to>=CURRENT_DATE);
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active company' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM public.core_grades g
    WHERE g.tenant_id=NEW.tenant_id AND g.company_id=NEW.company_id AND g.id=NEW.grade_id
      AND g.status='active' AND (g.effective_from IS NULL OR g.effective_from<=CURRENT_DATE)
      AND (g.effective_to IS NULL OR g.effective_to>=CURRENT_DATE);
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active grade in this company' USING ERRCODE='23514'; END IF;
  ELSIF NEW.status<>'inactive' AND ROW(NEW.company_id,NEW.grade_id,NEW.status)
       IS DISTINCT FROM ROW(OLD.company_id,OLD.grade_id,OLD.status) THEN
    PERFORM 1 FROM public.core_legal_entities c
    WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.company_id AND c.status='active'
      AND (c.effective_from IS NULL OR c.effective_from<=CURRENT_DATE)
      AND (c.effective_to IS NULL OR c.effective_to>=CURRENT_DATE);
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active company' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM public.core_grades g
    WHERE g.tenant_id=NEW.tenant_id AND g.company_id=NEW.company_id AND g.id=NEW.grade_id
      AND g.status='active' AND (g.effective_from IS NULL OR g.effective_from<=CURRENT_DATE)
      AND (g.effective_to IS NULL OR g.effective_to>=CURRENT_DATE);
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active grade in this company' USING ERRCODE='23514'; END IF;
  END IF;
  IF TG_OP='UPDATE' AND NEW.grade_id IS DISTINCT FROM OLD.grade_id THEN
    PERFORM 1
    FROM public.core_employees e
    JOIN public.core_designations d
      ON d.tenant_id=e.tenant_id AND d.company_id=e.company_id AND d.id=e.designation_id
    WHERE e.tenant_id=OLD.tenant_id AND e.salary_structure_id=OLD.id
      AND d.grade_id IS NOT NULL AND d.grade_id IS DISTINCT FROM NEW.grade_id
    LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'Reassign employees whose designation grade differs before changing this template grade' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $guard$;

DROP TRIGGER IF EXISTS salary_structure_identity_guard ON core_salary_structures;
CREATE TRIGGER salary_structure_identity_guard
  BEFORE INSERT OR UPDATE OR DELETE ON core_salary_structures
  FOR EACH ROW EXECUTE FUNCTION guard_salary_structure_identity();

CREATE OR REPLACE FUNCTION guard_employee_salary_structure() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE
  structure_grade_id uuid;
  employee_grade_id uuid;
BEGIN
  IF TG_OP='UPDATE' AND NEW.salary_structure_id IS NOT DISTINCT FROM OLD.salary_structure_id
     AND NEW.designation_id IS NOT DISTINCT FROM OLD.designation_id THEN
    RETURN NEW;
  END IF;
  IF NEW.salary_structure_id IS NULL THEN RETURN NEW; END IF;
  SELECT s.grade_id INTO structure_grade_id FROM public.core_salary_structures s
  WHERE s.tenant_id=NEW.tenant_id AND s.company_id=NEW.company_id AND s.id=NEW.salary_structure_id
    AND s.status='active'
    AND (s.effective_from IS NULL OR s.effective_from<=CURRENT_DATE)
    AND (s.effective_to IS NULL OR s.effective_to>=CURRENT_DATE);
  IF structure_grade_id IS NULL THEN
    RAISE EXCEPTION 'Choose an active salary structure in the employee company' USING ERRCODE='23514';
  END IF;
  IF NEW.designation_id IS NOT NULL THEN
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
  BEFORE INSERT OR UPDATE OF salary_structure_id,designation_id ON core_employees
  FOR EACH ROW EXECUTE FUNCTION guard_employee_salary_structure();

GRANT SELECT,INSERT,UPDATE ON TABLE core_salary_structures TO zefohr_trial_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE core_salary_structure_lines TO zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('022_hrms_salary_structures')
ON CONFLICT (version) DO NOTHING;
