-- Remaining tenant-owned employee setup catalogues and location holiday calendars.
-- Existing employee, document, offboarding, and holiday values are preserved.

DO $catalogues$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_employee_categories',
    'core_education_levels',
    'core_qualifications',
    'core_specializations',
    'core_institutions',
    'core_skills',
    'core_employee_relationship_types',
    'core_separation_reasons',
    'core_asset_types'
  ] LOOP
    EXECUTE format($ddl$
      CREATE TABLE IF NOT EXISTS %I (
        tenant_id uuid NOT NULL,
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
        name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
        description text CHECK (length(description)<=2000),
        category text CHECK (category IS NULL OR length(category)<=120),
        status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
        is_active boolean GENERATED ALWAYS AS (status='active') STORED,
        effective_from date,
        effective_to date,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id,id),
        UNIQUE (tenant_id,code),
        CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
      )
    $ddl$,target);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I
      (tenant_id,lower(regexp_replace(btrim(name),''\s+'','' '',''g'')))',
      target||'_name_unique',target);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)
         WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        target
      );
    END IF;
  END LOOP;
END $catalogues$;

-- Insert-only claims let catalogue top-ups match existing user-edited code/name
-- without changing those records or duplicating them on a later seed.
CREATE TABLE IF NOT EXISTS core_tenant_master_seed_claims (
  tenant_id uuid NOT NULL,
  master_key text NOT NULL CHECK (master_key ~ '^[a-z][a-z0-9-]{0,63}$'),
  seed_code text NOT NULL,
  record_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,master_key,seed_code)
);
ALTER TABLE core_tenant_master_seed_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_tenant_master_seed_claims FORCE ROW LEVEL SECURITY;
DO $claim_policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='core_tenant_master_seed_claims' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_tenant_master_seed_claims
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $claim_policy$;

ALTER TABLE core_employees
  ADD COLUMN IF NOT EXISTS employee_category_id uuid;
DO $employee_category_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_employees'::regclass
      AND conname='core_employees_category_fk'
  ) THEN
    ALTER TABLE core_employees ADD CONSTRAINT core_employees_category_fk
      FOREIGN KEY (tenant_id,employee_category_id)
      REFERENCES core_employee_categories(tenant_id,id);
  END IF;
END $employee_category_fk$;
CREATE INDEX IF NOT EXISTS core_employees_category_idx
  ON core_employees(tenant_id,employee_category_id)
  WHERE employee_category_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS core_document_checklist_templates (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text CHECK (description IS NULL OR length(description)<=2000),
  employee_category_id uuid,
  employee_type text CHECK (employee_type IS NULL OR employee_type IN ('full_time','part_time','contractor','intern')),
  document_type_codes text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(document_type_codes)<=50),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  is_active boolean GENERATED ALWAYS AS (status='active') STORED,
  effective_from date,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  FOREIGN KEY (tenant_id,employee_category_id)
    REFERENCES core_employee_categories(tenant_id,id),
  CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_document_checklist_templates_name_unique
  ON core_document_checklist_templates(tenant_id,lower(regexp_replace(btrim(name),'\s+',' ','g')));
CREATE INDEX IF NOT EXISTS core_document_checklist_templates_category_idx
  ON core_document_checklist_templates(tenant_id,employee_category_id,employee_type,status);

ALTER TABLE core_offboarding_cases
  ADD COLUMN IF NOT EXISTS separation_reason_id uuid;
DO $separation_reason_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_offboarding_cases'::regclass
      AND conname='core_offboarding_cases_separation_reason_fk'
  ) THEN
    ALTER TABLE core_offboarding_cases ADD CONSTRAINT core_offboarding_cases_separation_reason_fk
      FOREIGN KEY (tenant_id,separation_reason_id)
      REFERENCES core_separation_reasons(tenant_id,id);
  END IF;
END $separation_reason_fk$;
CREATE INDEX IF NOT EXISTS core_offboarding_cases_separation_reason_idx
  ON core_offboarding_cases(tenant_id,separation_reason_id)
  WHERE separation_reason_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS core_holiday_calendars (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  calendar_year integer NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2200),
  optional_holiday_limit integer NOT NULL DEFAULT 0
    CHECK (optional_holiday_limit BETWEEN 0 AND 30),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK (length(btrim(name))>0)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_holiday_calendars_year_name_unique
  ON core_holiday_calendars(tenant_id,calendar_year,lower(regexp_replace(btrim(name),'\s+',' ','g')));
CREATE INDEX IF NOT EXISTS core_holiday_calendars_year_status_idx
  ON core_holiday_calendars(tenant_id,calendar_year,status,name);

CREATE TABLE IF NOT EXISTS core_holiday_calendar_locations (
  tenant_id uuid NOT NULL,
  calendar_id uuid NOT NULL,
  location_id uuid NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,calendar_id,location_id),
  FOREIGN KEY (tenant_id,calendar_id)
    REFERENCES core_holiday_calendars(tenant_id,id),
  FOREIGN KEY (tenant_id,location_id)
    REFERENCES core_locations(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS core_holiday_calendar_locations_location_idx
  ON core_holiday_calendar_locations(tenant_id,location_id,calendar_id);

ALTER TABLE core_holidays
  ADD COLUMN IF NOT EXISTS calendar_id uuid;
DO $holiday_calendar_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_holidays'::regclass
      AND conname='core_holidays_calendar_fk'
  ) THEN
    ALTER TABLE core_holidays ADD CONSTRAINT core_holidays_calendar_fk
      FOREIGN KEY (tenant_id,calendar_id)
      REFERENCES core_holiday_calendars(tenant_id,id);
  END IF;
END $holiday_calendar_fk$;
CREATE INDEX IF NOT EXISTS core_holidays_calendar_date_idx
  ON core_holidays(tenant_id,calendar_id,holiday_date)
  WHERE calendar_id IS NOT NULL;

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_tenant_master_seed_claims',
    'core_document_checklist_templates',
    'core_holiday_calendars',
    'core_holiday_calendar_locations'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)
         WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        target
      );
    END IF;
  END LOOP;
END $policies$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('026_hrms_remaining_setup_masters')
ON CONFLICT (version) DO NOTHING;
