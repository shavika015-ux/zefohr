-- Foundation only: no company seeds and no automatic legacy assignments.
CREATE TABLE IF NOT EXISTS core_legal_entities (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  legal_name text CHECK (legal_name IS NULL OR char_length(btrim(legal_name)) BETWEEN 1 AND 200),
  trade_name text CHECK (trade_name IS NULL OR char_length(btrim(trade_name)) BETWEEN 1 AND 200),
  cin text CHECK (cin IS NULL OR cin ~ '^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$'),
  pan text CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  tan text CHECK (tan IS NULL OR tan ~ '^[A-Z]{4}[0-9]{5}[A-Z]$'),
  gstin text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  pf_establishment_code text CHECK (pf_establishment_code IS NULL OR char_length(btrim(pf_establishment_code)) BETWEEN 1 AND 60),
  esi_code text CHECK (esi_code IS NULL OR char_length(btrim(esi_code)) BETWEEN 1 AND 60),
  registered_address text CHECK (registered_address IS NULL OR char_length(btrim(registered_address)) BETWEEN 1 AND 1000),
  registered_country_code char(2) CHECK (registered_country_code IS NULL OR registered_country_code ~ '^[A-Z]{2}$'),
  logo_object_key text CHECK (
    logo_object_key IS NULL OR (
      char_length(logo_object_key) BETWEEN 1 AND 1024
      AND logo_object_key ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]*$'
      AND logo_object_key !~ '(^|/)\.\.?(/|$)'
    )
  ),
  financial_year_start_month smallint CHECK (financial_year_start_month BETWEEN 1 AND 12),
  currency_code char(3) CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'),
  date_format text CHECK (date_format IN ('DD/MM/YYYY','MM/DD/YYYY','YYYY-MM-DD','DD-MMM-YYYY')),
  timezone text CHECK (timezone IS NULL OR char_length(btrim(timezone)) BETWEEN 1 AND 80),
  legal_details_confirmed boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  is_active boolean GENERATED ALWAYS AS (status='active') STORED,
  effective_from date,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from),
  CONSTRAINT core_legal_entities_activation_check CHECK (
    status<>'active' OR (
      legal_name IS NOT NULL AND registered_address IS NOT NULL
      AND registered_country_code IS NOT NULL
      AND financial_year_start_month IS NOT NULL AND currency_code IS NOT NULL
      AND date_format IS NOT NULL AND timezone IS NOT NULL
      AND legal_details_confirmed
      AND (registered_country_code<>'IN' OR pan IS NOT NULL)
    )
  )
);

ALTER TABLE core_legal_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_legal_entities FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='core_legal_entities' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_legal_entities
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $$;

-- Existing tenant-wide identifiers/unique constraints are deliberately retained.
-- Nullable company_id means "unassigned legacy data", never "shared by all companies".
ALTER TABLE core_departments ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE core_designations ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE core_locations ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE core_employees ADD COLUMN IF NOT EXISTS company_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS core_departments_company_identity_idx
  ON core_departments(tenant_id,company_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS core_designations_company_identity_idx
  ON core_designations(tenant_id,company_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS core_locations_company_identity_idx
  ON core_locations(tenant_id,company_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS core_employees_company_identity_idx
  ON core_employees(tenant_id,company_id,id);

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['core_departments','core_designations','core_locations','core_employees']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid=target::regclass AND conname=target||'_company_fk'
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (tenant_id,company_id)
         REFERENCES core_legal_entities(tenant_id,id) DEFERRABLE INITIALLY IMMEDIATE',
        target,target||'_company_fk'
      );
    END IF;
  END LOOP;
END $$;

-- MATCH SIMPLE permits legacy source rows with company_id=NULL.
-- Once a source is mapped, each linked target must be mapped to the SAME company.
-- Deferred checking supports an explicitly approved atomic mapping of a whole graph.
DO $$
DECLARE
  relation record;
BEGIN
  FOR relation IN SELECT * FROM (VALUES
    ('core_departments','parent_id','core_departments','core_departments_company_parent_fk'),
    ('core_employees','department_id','core_departments','core_employees_company_department_fk'),
    ('core_employees','designation_id','core_designations','core_employees_company_designation_fk'),
    ('core_employees','location_id','core_locations','core_employees_company_location_fk'),
    ('core_employees','manager_id','core_employees','core_employees_company_manager_fk')
  ) AS links(source_table,source_column,target_table,constraint_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conrelid=relation.source_table::regclass
        AND conname=relation.constraint_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (tenant_id,company_id,%I)
         REFERENCES %I(tenant_id,company_id,id) MATCH SIMPLE DEFERRABLE INITIALLY IMMEDIATE',
        relation.source_table,relation.constraint_name,relation.source_column,relation.target_table
      );
    END IF;
  END LOOP;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('013_hrms_legal_entity_boundaries')
ON CONFLICT (version) DO NOTHING;
