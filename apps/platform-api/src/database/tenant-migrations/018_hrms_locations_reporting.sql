-- Add location profile data and typed employee reporting relationships.
-- Existing location and primary-manager rows are not rewritten.
ALTER TABLE core_locations
  ADD COLUMN IF NOT EXISTS code text,
  ADD COLUMN IF NOT EXISTS company_id uuid,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS postal_code text,
  ADD COLUMN IF NOT EXISTS gst_state_code text,
  ADD COLUMN IF NOT EXISTS professional_tax_applicable boolean,
  ADD COLUMN IF NOT EXISTS is_head_office boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS latitude numeric(9,6),
  ADD COLUMN IF NOT EXISTS longitude numeric(9,6),
  ADD COLUMN IF NOT EXISTS contact_name text,
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS contact_phone text,
  ADD COLUMN IF NOT EXISTS weekly_off_pattern_id uuid,
  ADD COLUMN IF NOT EXISTS holiday_calendar_id uuid,
  ADD COLUMN IF NOT EXISTS source_references jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_active boolean GENERATED ALWAYS AS (archived_at IS NULL) STORED;

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.core_locations'::regclass AND conname='core_locations_code_format_check') THEN
    ALTER TABLE core_locations ADD CONSTRAINT core_locations_code_format_check
      CHECK (code IS NULL OR code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.core_locations'::regclass AND conname='core_locations_gst_state_code_check') THEN
    ALTER TABLE core_locations ADD CONSTRAINT core_locations_gst_state_code_check
      CHECK (gst_state_code IS NULL OR gst_state_code ~ '^[0-9]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.core_locations'::regclass AND conname='core_locations_coordinates_check') THEN
    ALTER TABLE core_locations ADD CONSTRAINT core_locations_coordinates_check CHECK (
      (latitude IS NULL AND longitude IS NULL) OR
      (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.core_locations'::regclass AND conname='core_locations_source_references_check') THEN
    ALTER TABLE core_locations ADD CONSTRAINT core_locations_source_references_check
      CHECK (jsonb_typeof(source_references)='array');
  END IF;
END $constraints$;

CREATE UNIQUE INDEX IF NOT EXISTS core_locations_tenant_code_unique
  ON core_locations(tenant_id,code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS core_locations_head_office_per_company_unique
  ON core_locations(tenant_id,company_id) WHERE is_head_office AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS core_reporting_types (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text CHECK (length(description)<=2000),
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
  CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_reporting_types_company_name_unique
  ON core_reporting_types(tenant_id,company_id,lower(regexp_replace(btrim(name),'\s+',' ','g')));
ALTER TABLE core_reporting_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_reporting_types FORCE ROW LEVEL SECURITY;
DO $reporting_type_policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='core_reporting_types' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON core_reporting_types
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $reporting_type_policy$;

CREATE TABLE IF NOT EXISTS core_employee_reporting_relationships (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  manager_employee_id uuid NOT NULL,
  reporting_type_id uuid NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,company_id,id),
  FOREIGN KEY (tenant_id,company_id) REFERENCES core_legal_entities(tenant_id,id),
  FOREIGN KEY (tenant_id,company_id,employee_id) REFERENCES core_employees(tenant_id,company_id,id),
  FOREIGN KEY (tenant_id,company_id,manager_employee_id) REFERENCES core_employees(tenant_id,company_id,id),
  FOREIGN KEY (tenant_id,company_id,reporting_type_id) REFERENCES core_reporting_types(tenant_id,company_id,id),
  CHECK (employee_id<>manager_employee_id),
  CHECK (effective_to IS NULL OR effective_to>=effective_from)
);
CREATE INDEX IF NOT EXISTS core_employee_reporting_company_active_idx
  ON core_employee_reporting_relationships(tenant_id,company_id,employee_id,effective_from)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS core_employee_reporting_manager_active_idx
  ON core_employee_reporting_relationships(tenant_id,company_id,manager_employee_id,effective_from)
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS core_employee_reporting_active_identity_unique
  ON core_employee_reporting_relationships(tenant_id,company_id,employee_id,manager_employee_id,reporting_type_id,effective_from)
  WHERE archived_at IS NULL;
ALTER TABLE core_employee_reporting_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_employee_reporting_relationships FORCE ROW LEVEL SECURITY;
DO $reporting_relationship_policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='core_employee_reporting_relationships' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON core_employee_reporting_relationships
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $reporting_relationship_policy$;

CREATE OR REPLACE FUNCTION guard_reporting_type_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Reporting types are deactivated, never deleted' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND
    (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.id IS DISTINCT FROM OLD.id) THEN
    RAISE EXCEPTION 'Reporting type ownership cannot be changed' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.status='active' AND OLD.status<>'active') THEN
    PERFORM 1 FROM public.core_legal_entities WHERE tenant_id=NEW.tenant_id AND id=NEW.company_id
      AND status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
      AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active, currently valid company' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;

CREATE OR REPLACE FUNCTION guard_employee_reporting_relationship() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
DECLARE relationship_type record;
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Reporting relationships are archived, never deleted' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND
    (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.id IS DISTINCT FROM OLD.id) THEN
    RAISE EXCEPTION 'Reporting relationship ownership cannot be changed' USING ERRCODE='23514';
  END IF;
  IF NEW.employee_id=NEW.manager_employee_id THEN
    RAISE EXCEPTION 'An employee cannot report to themselves' USING ERRCODE='23514';
  END IF;
  IF NEW.effective_to IS NOT NULL AND NEW.effective_to<NEW.effective_from THEN
    RAISE EXCEPTION 'Reporting relationship end date precedes its start date' USING ERRCODE='23514';
  END IF;
  IF NEW.archived_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT status,effective_from,effective_to INTO relationship_type
  FROM public.core_reporting_types
  WHERE tenant_id=NEW.tenant_id AND company_id=NEW.company_id AND id=NEW.reporting_type_id
  FOR SHARE;
  IF NOT FOUND OR relationship_type.status<>'active'
    OR (relationship_type.effective_from IS NOT NULL AND relationship_type.effective_from>NEW.effective_from)
    OR (relationship_type.effective_to IS NOT NULL AND COALESCE(NEW.effective_to,'infinity'::date)>relationship_type.effective_to) THEN
    RAISE EXCEPTION 'Choose an active reporting type valid for the full relationship period' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.core_master_seed_claims
    WHERE tenant_id=NEW.tenant_id AND company_id=NEW.company_id
      AND master_key='reporting-types' AND seed_code='PRIMARY_MANAGER' AND record_id=NEW.reporting_type_id
  ) OR (relationship_type.effective_from IS NULL AND EXISTS (
    SELECT 1 FROM public.core_reporting_types
    WHERE tenant_id=NEW.tenant_id AND company_id=NEW.company_id AND id=NEW.reporting_type_id AND code='PRIMARY_MANAGER'
  )) THEN
    RAISE EXCEPTION 'Primary manager links remain managed by Employee Master' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text||':reporting-relationships',0));
  IF EXISTS (
    WITH RECURSIVE edges(employee_id,manager_employee_id,valid_from,valid_to) AS (
      SELECT e.id,e.manager_id,'-infinity'::date,'infinity'::date
      FROM public.core_employees e
      WHERE e.tenant_id=NEW.tenant_id AND e.manager_id IS NOT NULL
      UNION ALL
      SELECT r.employee_id,r.manager_employee_id,r.effective_from,COALESCE(r.effective_to,'infinity'::date)
      FROM public.core_employee_reporting_relationships r
      WHERE r.tenant_id=NEW.tenant_id AND r.archived_at IS NULL AND r.id IS DISTINCT FROM NEW.id
    ),
    walk(current_id,valid_from,valid_to,path) AS (
      SELECT NEW.manager_employee_id,NEW.effective_from,COALESCE(NEW.effective_to,'infinity'::date),ARRAY[NEW.manager_employee_id]
      UNION ALL
      SELECT edge.manager_employee_id,GREATEST(walk.valid_from,edge.valid_from),LEAST(walk.valid_to,edge.valid_to),
        walk.path||edge.manager_employee_id
      FROM walk JOIN edges edge ON edge.employee_id=walk.current_id
      WHERE edge.manager_employee_id<>ALL(walk.path)
        AND GREATEST(walk.valid_from,edge.valid_from)<=LEAST(walk.valid_to,edge.valid_to)
    )
    SELECT 1 FROM walk WHERE current_id=NEW.employee_id
  ) THEN
    RAISE EXCEPTION 'Reporting relationships cannot create a dated reporting cycle' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_reporting_type_scope_trigger ON core_reporting_types;
CREATE TRIGGER guard_reporting_type_scope_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON core_reporting_types
  FOR EACH ROW EXECUTE FUNCTION guard_reporting_type_scope();
DROP TRIGGER IF EXISTS guard_employee_reporting_relationship_trigger ON core_employee_reporting_relationships;
CREATE TRIGGER guard_employee_reporting_relationship_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON core_employee_reporting_relationships
  FOR EACH ROW EXECUTE FUNCTION guard_employee_reporting_relationship();

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('018_hrms_locations_reporting')
ON CONFLICT (version) DO NOTHING;
