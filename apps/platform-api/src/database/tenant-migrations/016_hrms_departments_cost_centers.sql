-- Additive only: no seeds, employee changes, company mappings or archive-rule replacement.
ALTER TABLE core_departments
  ADD COLUMN IF NOT EXISTS department_head_id uuid,
  ADD COLUMN IF NOT EXISTS business_unit_id uuid,
  ADD COLUMN IF NOT EXISTS cost_center_id uuid,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS effective_from date,
  ADD COLUMN IF NOT EXISTS effective_to date,
  ADD COLUMN IF NOT EXISTS is_active boolean GENERATED ALWAYS AS (archived_at IS NULL) STORED;

CREATE TABLE IF NOT EXISTS core_cost_centers (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text CHECK (length(description)<=2000),
  department_id uuid NOT NULL,
  owner_id uuid,
  budget_code text CHECK (length(budget_code)<=80),
  gl_code text CHECK (length(gl_code)<=80),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  is_active boolean GENERATED ALWAYS AS (status='active') STORED,
  effective_from date,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,company_id,id),
  UNIQUE (tenant_id,company_id,code),
  FOREIGN KEY (tenant_id,company_id) REFERENCES core_legal_entities(tenant_id,id),
  FOREIGN KEY (tenant_id,company_id,department_id)
    REFERENCES core_departments(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE,
  FOREIGN KEY (tenant_id,company_id,owner_id)
    REFERENCES core_employees(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE,
  CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_cost_centers_name_unique ON core_cost_centers
  (tenant_id,company_id,lower(regexp_replace(btrim(name),'\s+',' ','g')));
CREATE INDEX IF NOT EXISTS core_cost_centers_department_idx ON core_cost_centers(tenant_id,department_id);
CREATE INDEX IF NOT EXISTS core_departments_head_idx ON core_departments(tenant_id,department_head_id);

-- Create the center first, then the nullable reverse link. Neither direction is auto-populated.
DO $constraints$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('department_description_length','CHECK (description IS NULL OR length(description)<=2000)'),
    ('department_effective_dates','CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)'),
    ('department_head_tenant_fk','FOREIGN KEY (tenant_id,department_head_id) REFERENCES core_employees(tenant_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('department_head_company_fk','FOREIGN KEY (tenant_id,company_id,department_head_id) REFERENCES core_employees(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('department_business_unit_fk','FOREIGN KEY (tenant_id,company_id,business_unit_id) REFERENCES core_business_units(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('department_cost_center_fk','FOREIGN KEY (tenant_id,company_id,cost_center_id) REFERENCES core_cost_centers(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE')
  ) AS constraints(name,definition) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='core_departments'::regclass AND conname=item.name) THEN
      EXECUTE format('ALTER TABLE core_departments ADD CONSTRAINT %I %s',item.name,item.definition);
    END IF;
  END LOOP;
END $constraints$;

ALTER TABLE core_cost_centers ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_cost_centers FORCE ROW LEVEL SECURITY;
DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='core_cost_centers' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON core_cost_centers
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $policy$;

CREATE OR REPLACE FUNCTION check_department_extensions() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE d public.core_departments%ROWTYPE; new_head boolean; new_bu boolean; new_center boolean; parent_changed boolean;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.parent_id,NEW.company_id,NEW.department_head_id,NEW.business_unit_id,NEW.cost_center_id)
      IS NOT DISTINCT FROM ROW(OLD.parent_id,OLD.company_id,OLD.department_head_id,OLD.business_unit_id,OLD.cost_center_id) THEN
      RETURN NULL;
    END IF;
  END IF;
  -- Read the final row so reviewed, deferred whole-graph company mapping remains possible.
  SELECT * INTO d FROM public.core_departments WHERE tenant_id=NEW.tenant_id AND id=NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' THEN parent_changed:=true;
  ELSE parent_changed:=NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.company_id IS DISTINCT FROM OLD.company_id;
  END IF;
  IF d.parent_id IS NOT NULL AND parent_changed THEN
    PERFORM 1 FROM public.core_departments p WHERE p.tenant_id=d.tenant_id AND p.id=d.parent_id
      AND p.company_id IS NOT DISTINCT FROM d.company_id AND p.archived_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Parent department must be in the same company scope' USING ERRCODE='23514'; END IF;
    IF EXISTS (
      WITH RECURSIVE ancestors(id) AS (
        SELECT d.parent_id
        UNION
        SELECT p.parent_id FROM public.core_departments p JOIN ancestors a ON a.id=p.id
          WHERE p.tenant_id=d.tenant_id AND p.parent_id IS NOT NULL
      ) SELECT 1 FROM ancestors WHERE id=d.id
    ) THEN RAISE EXCEPTION 'Department hierarchy cycle' USING ERRCODE='23514'; END IF;
  END IF;
  IF TG_OP='INSERT' THEN
    new_head:=true;new_bu:=true;new_center:=true;
  ELSE
    new_head:=NEW.department_head_id IS DISTINCT FROM OLD.department_head_id;
    new_bu:=NEW.business_unit_id IS DISTINCT FROM OLD.business_unit_id;
    new_center:=NEW.cost_center_id IS DISTINCT FROM OLD.cost_center_id;
  END IF;
  IF d.department_head_id IS NOT NULL THEN
    PERFORM 1 FROM public.core_employees e WHERE e.tenant_id=d.tenant_id AND e.id=d.department_head_id
      AND e.company_id IS NOT DISTINCT FROM d.company_id AND (NOT new_head OR e.status='active') FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid department head scope or state' USING ERRCODE='23514'; END IF;
  END IF;
  IF d.business_unit_id IS NOT NULL THEN
    PERFORM 1 FROM public.core_business_units b WHERE b.tenant_id=d.tenant_id AND b.id=d.business_unit_id
      AND b.company_id=d.company_id AND (NOT new_bu OR (b.status='active'
        AND (b.effective_from IS NULL OR b.effective_from<=CURRENT_DATE)
        AND (b.effective_to IS NULL OR b.effective_to>=CURRENT_DATE))) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid department business unit scope or state' USING ERRCODE='23514'; END IF;
  END IF;
  IF d.cost_center_id IS NOT NULL THEN
    PERFORM 1 FROM public.core_cost_centers c WHERE c.tenant_id=d.tenant_id AND c.id=d.cost_center_id
      AND c.company_id=d.company_id AND (NOT new_center OR (c.status='active'
        AND (c.effective_from IS NULL OR c.effective_from<=CURRENT_DATE)
        AND (c.effective_to IS NULL OR c.effective_to>=CURRENT_DATE))) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid department cost center scope or state' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END $guard$;

CREATE OR REPLACE FUNCTION check_cost_center_links() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE c public.core_cost_centers%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.core_cost_centers WHERE tenant_id=NEW.tenant_id AND id=NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' THEN
    PERFORM 1 FROM public.core_departments d WHERE d.tenant_id=c.tenant_id AND d.id=c.department_id
      AND d.company_id=c.company_id AND d.archived_at IS NULL
      AND (d.effective_from IS NULL OR d.effective_from<=CURRENT_DATE)
      AND (d.effective_to IS NULL OR d.effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active department in this company' USING ERRCODE='23514'; END IF;
  ELSIF NEW.department_id IS DISTINCT FROM OLD.department_id OR (NEW.status='active' AND OLD.status<>'active') THEN
    PERFORM 1 FROM public.core_departments d WHERE d.tenant_id=c.tenant_id AND d.id=c.department_id
      AND d.company_id=c.company_id AND d.archived_at IS NULL
      AND (d.effective_from IS NULL OR d.effective_from<=CURRENT_DATE)
      AND (d.effective_to IS NULL OR d.effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active department in this company' USING ERRCODE='23514'; END IF;
  END IF;
  IF TG_OP='INSERT' AND c.owner_id IS NOT NULL THEN
    PERFORM 1 FROM public.core_employees e WHERE e.tenant_id=c.tenant_id AND e.id=c.owner_id
      AND e.company_id=c.company_id AND e.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active owner in this company' USING ERRCODE='23514'; END IF;
  ELSIF TG_OP='UPDATE' AND c.owner_id IS NOT NULL
      AND (NEW.owner_id IS DISTINCT FROM OLD.owner_id OR (NEW.status='active' AND OLD.status<>'active')) THEN
    PERFORM 1 FROM public.core_employees e WHERE e.tenant_id=c.tenant_id AND e.id=c.owner_id
      AND e.company_id=c.company_id AND e.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active owner in this company' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END $guard$;

CREATE OR REPLACE FUNCTION check_department_head_reverse_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE current_company uuid;
BEGIN
  IF NEW.company_id IS NOT DISTINCT FROM OLD.company_id THEN RETURN NULL; END IF;
  SELECT company_id INTO current_company FROM public.core_employees WHERE tenant_id=NEW.tenant_id AND id=NEW.id;
  IF FOUND AND EXISTS (SELECT 1 FROM public.core_departments d WHERE d.tenant_id=NEW.tenant_id
    AND d.department_head_id=NEW.id AND d.company_id IS DISTINCT FROM current_company) THEN
    RAISE EXCEPTION 'Review the complete department-head company mapping' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $guard$;

DO $triggers$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='core_departments'::regclass AND tgname='department_extension_links') THEN
    CREATE CONSTRAINT TRIGGER department_extension_links AFTER INSERT OR UPDATE ON core_departments
      DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION check_department_extensions();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='core_cost_centers'::regclass AND tgname='guard_reference_scope') THEN
    CREATE TRIGGER guard_reference_scope BEFORE INSERT OR UPDATE OR DELETE ON core_cost_centers
      FOR EACH ROW EXECUTE FUNCTION guard_organisation_reference_scope();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='core_cost_centers'::regclass AND tgname='cost_center_links') THEN
    CREATE CONSTRAINT TRIGGER cost_center_links AFTER INSERT OR UPDATE ON core_cost_centers
      DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION check_cost_center_links();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='core_employees'::regclass AND tgname='department_head_reverse_scope') THEN
    CREATE CONSTRAINT TRIGGER department_head_reverse_scope AFTER UPDATE ON core_employees
      DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION check_department_head_reverse_scope();
  END IF;
END $triggers$;
INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('016_hrms_departments_cost_centers') ON CONFLICT (version) DO NOTHING;
