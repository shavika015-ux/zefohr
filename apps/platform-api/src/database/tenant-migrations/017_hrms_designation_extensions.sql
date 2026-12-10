-- Keep the existing tenant-wide name and employee links; these nullable fields
-- add structure without guessing mappings for legacy designations.
ALTER TABLE core_designations
  ADD COLUMN IF NOT EXISTS code text,
  ADD COLUMN IF NOT EXISTS grade_id uuid,
  ADD COLUMN IF NOT EXISTS band_id uuid,
  ADD COLUMN IF NOT EXISTS job_family_id uuid,
  ADD COLUMN IF NOT EXISTS department_id uuid,
  ADD COLUMN IF NOT EXISTS reporting_designation_id uuid,
  ADD COLUMN IF NOT EXISTS is_managerial boolean,
  ADD COLUMN IF NOT EXISTS is_active boolean GENERATED ALWAYS AS (archived_at IS NULL) STORED;

DO $constraints$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('designation_code_format','CHECK (code IS NULL OR code ~ ''^[A-Z0-9][A-Z0-9._/-]{0,39}$'')'),
    ('designation_code_company','CHECK (code IS NULL OR company_id IS NOT NULL)'),
    ('designation_structured_company','CHECK (company_id IS NOT NULL OR (grade_id IS NULL AND band_id IS NULL AND job_family_id IS NULL AND department_id IS NULL AND reporting_designation_id IS NULL AND is_managerial IS NULL))'),
    ('designation_grade_company_fk','FOREIGN KEY (tenant_id,company_id,grade_id) REFERENCES core_grades(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('designation_band_company_fk','FOREIGN KEY (tenant_id,company_id,band_id) REFERENCES core_bands(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('designation_job_family_company_fk','FOREIGN KEY (tenant_id,company_id,job_family_id) REFERENCES core_job_families(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('designation_department_company_fk','FOREIGN KEY (tenant_id,company_id,department_id) REFERENCES core_departments(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE'),
    ('designation_reporting_company_fk','FOREIGN KEY (tenant_id,company_id,reporting_designation_id) REFERENCES core_designations(tenant_id,company_id,id) DEFERRABLE INITIALLY IMMEDIATE')
  ) AS constraints(name,definition) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid='core_designations'::regclass AND conname=item.name
    ) THEN
      EXECUTE format('ALTER TABLE core_designations ADD CONSTRAINT %I %s',item.name,item.definition);
    END IF;
  END LOOP;
END $constraints$;

CREATE UNIQUE INDEX IF NOT EXISTS core_designations_company_code_unique
  ON core_designations(tenant_id,company_id,lower(code))
  WHERE code IS NOT NULL;
CREATE INDEX IF NOT EXISTS core_designations_grade_idx
  ON core_designations(tenant_id,company_id,grade_id) WHERE grade_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS core_designations_band_idx
  ON core_designations(tenant_id,company_id,band_id) WHERE band_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS core_designations_job_family_idx
  ON core_designations(tenant_id,company_id,job_family_id) WHERE job_family_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS core_designations_department_idx
  ON core_designations(tenant_id,company_id,department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS core_designations_reporting_idx
  ON core_designations(tenant_id,company_id,reporting_designation_id) WHERE reporting_designation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION guard_designation_company_ownership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'Designation ownership cannot be changed' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $guard$;

CREATE OR REPLACE FUNCTION check_designation_extensions() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE d public.core_designations%ROWTYPE;
  extension_changed boolean; reference_changed boolean;
  grade_changed boolean; band_changed boolean; family_changed boolean;
  department_changed boolean; reporting_changed boolean;
BEGIN
  IF TG_OP='UPDATE' AND
     ROW(NEW.code,NEW.grade_id,NEW.band_id,NEW.job_family_id,NEW.department_id,NEW.reporting_designation_id,NEW.is_managerial)
       IS NOT DISTINCT FROM
     ROW(OLD.code,OLD.grade_id,OLD.band_id,OLD.job_family_id,OLD.department_id,OLD.reporting_designation_id,OLD.is_managerial) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM public.core_designations WHERE tenant_id=NEW.tenant_id AND id=NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' THEN
    extension_changed:=true;reference_changed:=true;
    grade_changed:=true;band_changed:=true;family_changed:=true;
    department_changed:=true;reporting_changed:=true;
  ELSE
    extension_changed:=ROW(NEW.code,NEW.grade_id,NEW.band_id,NEW.job_family_id,NEW.department_id,NEW.reporting_designation_id,NEW.is_managerial)
      IS DISTINCT FROM ROW(OLD.code,OLD.grade_id,OLD.band_id,OLD.job_family_id,OLD.department_id,OLD.reporting_designation_id,OLD.is_managerial);
    reference_changed:=ROW(NEW.grade_id,NEW.band_id,NEW.job_family_id,NEW.department_id,NEW.reporting_designation_id)
      IS DISTINCT FROM ROW(OLD.grade_id,OLD.band_id,OLD.job_family_id,OLD.department_id,OLD.reporting_designation_id);
    grade_changed:=NEW.grade_id IS DISTINCT FROM OLD.grade_id;
    band_changed:=NEW.band_id IS DISTINCT FROM OLD.band_id;
    family_changed:=NEW.job_family_id IS DISTINCT FROM OLD.job_family_id;
    department_changed:=NEW.department_id IS DISTINCT FROM OLD.department_id;
    reporting_changed:=NEW.reporting_designation_id IS DISTINCT FROM OLD.reporting_designation_id;
  END IF;

  IF extension_changed AND d.company_id IS NOT NULL THEN
    PERFORM 1 FROM public.core_legal_entities c
      WHERE c.tenant_id=d.tenant_id AND c.id=d.company_id AND c.status='active'
        AND (c.effective_from IS NULL OR c.effective_from<=CURRENT_DATE)
        AND (c.effective_to IS NULL OR c.effective_to>=CURRENT_DATE)
      FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active, valid company for structured designation data' USING ERRCODE='23514'; END IF;
  END IF;

  IF d.code IS NOT NULL AND d.company_id IS NULL THEN
    RAISE EXCEPTION 'A designation code requires a company' USING ERRCODE='23514';
  END IF;

  IF d.grade_id IS NOT NULL AND grade_changed THEN
    PERFORM 1 FROM public.core_grades r WHERE r.tenant_id=d.tenant_id AND r.id=d.grade_id
      AND r.company_id=d.company_id AND r.status='active'
      AND (r.effective_from IS NULL OR r.effective_from<=CURRENT_DATE)
      AND (r.effective_to IS NULL OR r.effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active grade in the same company' USING ERRCODE='23514'; END IF;
  END IF;
  IF d.band_id IS NOT NULL AND band_changed THEN
    PERFORM 1 FROM public.core_bands r WHERE r.tenant_id=d.tenant_id AND r.id=d.band_id
      AND r.company_id=d.company_id AND r.status='active'
      AND (r.effective_from IS NULL OR r.effective_from<=CURRENT_DATE)
      AND (r.effective_to IS NULL OR r.effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active band in the same company' USING ERRCODE='23514'; END IF;
  END IF;
  IF d.job_family_id IS NOT NULL AND family_changed THEN
    PERFORM 1 FROM public.core_job_families r WHERE r.tenant_id=d.tenant_id AND r.id=d.job_family_id
      AND r.company_id=d.company_id AND r.status='active'
      AND (r.effective_from IS NULL OR r.effective_from<=CURRENT_DATE)
      AND (r.effective_to IS NULL OR r.effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active job family in the same company' USING ERRCODE='23514'; END IF;
  END IF;
  IF d.department_id IS NOT NULL AND department_changed THEN
    PERFORM 1 FROM public.core_departments r WHERE r.tenant_id=d.tenant_id AND r.id=d.department_id
      AND r.company_id=d.company_id AND r.archived_at IS NULL
      AND (r.effective_from IS NULL OR r.effective_from<=CURRENT_DATE)
      AND (r.effective_to IS NULL OR r.effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active department in the same company' USING ERRCODE='23514'; END IF;
  END IF;
  IF d.reporting_designation_id IS NOT NULL AND reporting_changed THEN
    PERFORM 1 FROM public.core_designations r WHERE r.tenant_id=d.tenant_id AND r.id=d.reporting_designation_id
      AND r.company_id IS NOT DISTINCT FROM d.company_id AND r.archived_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose an active reporting designation in the same company' USING ERRCODE='23514'; END IF;
  END IF;

  IF reference_changed THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      d.tenant_id::text||':designation-tree:'||COALESCE(d.company_id::text,'unassigned'),0
    ));
  END IF;
  IF d.reporting_designation_id IS NOT NULL AND reference_changed THEN
    IF EXISTS (
      WITH RECURSIVE reporting_chain(id) AS (
        SELECT d.reporting_designation_id
        UNION
        SELECT r.reporting_designation_id
        FROM public.core_designations r
        JOIN reporting_chain chain ON chain.id=r.id
        WHERE r.tenant_id=d.tenant_id AND r.company_id IS NOT DISTINCT FROM d.company_id
          AND r.reporting_designation_id IS NOT NULL
      )
      SELECT 1 FROM reporting_chain WHERE id=d.id
    ) THEN
      RAISE EXCEPTION 'Designation reporting relationships cannot contain a cycle' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END $guard$;

DO $triggers$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='core_designations'::regclass AND tgname='designation_ownership_immutable') THEN
    CREATE TRIGGER designation_ownership_immutable
      BEFORE UPDATE ON core_designations FOR EACH ROW
      EXECUTE FUNCTION guard_designation_company_ownership();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='core_designations'::regclass AND tgname='designation_extension_links') THEN
    CREATE CONSTRAINT TRIGGER designation_extension_links
      AFTER INSERT OR UPDATE ON core_designations
      DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW
      EXECUTE FUNCTION check_designation_extensions();
  END IF;
END $triggers$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('017_hrms_designation_extensions') ON CONFLICT (version) DO NOTHING;
