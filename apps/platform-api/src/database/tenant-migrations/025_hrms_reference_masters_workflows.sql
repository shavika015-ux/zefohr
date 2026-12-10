-- Tenant-scoped geographic, banking and approval-configuration references.
-- Approval definitions are configuration only; existing live approval paths
-- continue to operate exactly as they did before this migration.

CREATE TABLE IF NOT EXISTS core_hr_countries (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,12}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_hr_countries_name_unique
  ON core_hr_countries(tenant_id,lower(name));

CREATE TABLE IF NOT EXISTS core_hr_states (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  country_id uuid NOT NULL,
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 24),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,country_id,code),
  FOREIGN KEY (tenant_id,country_id) REFERENCES core_hr_countries(tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_hr_states_name_unique
  ON core_hr_states(tenant_id,country_id,lower(name));

CREATE TABLE IF NOT EXISTS core_hr_cities (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  state_id uuid NOT NULL,
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 32),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  district text CHECK (length(district)<=120),
  pincode_prefix text CHECK (pincode_prefix IS NULL OR pincode_prefix ~ '^[0-9]{1,6}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,state_id,code),
  FOREIGN KEY (tenant_id,state_id) REFERENCES core_hr_states(tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_hr_cities_name_unique
  ON core_hr_cities(tenant_id,state_id,lower(name));

CREATE TABLE IF NOT EXISTS core_hr_banks (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,32}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  ifsc_prefix text CHECK (ifsc_prefix IS NULL OR ifsc_prefix ~ '^[A-Z0-9]{2,8}$'),
  swift_code text CHECK (swift_code IS NULL OR swift_code ~ '^[A-Z0-9]{4,11}$'),
  advice_format text CHECK (advice_format IS NULL OR length(advice_format)<=80),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_hr_banks_name_unique
  ON core_hr_banks(tenant_id,lower(name));

CREATE TABLE IF NOT EXISTS core_approval_workflows (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,40}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  module_code text NOT NULL CHECK (module_code IN
    ('leave','attendance','on_duty','reimbursement','loan','resignation','transfer','payroll')),
  description text CHECK (length(description)<=2000),
  steps jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps)='array' AND jsonb_array_length(steps)<=8),
  escalation_after_days integer CHECK (escalation_after_days IS NULL OR escalation_after_days BETWEEN 1 AND 365),
  allow_delegation boolean NOT NULL DEFAULT false,
  auto_approve_when_no_match boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_approval_workflows_name_unique
  ON core_approval_workflows(tenant_id,module_code,lower(name));

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_hr_countries','core_hr_states','core_hr_cities','core_hr_banks','core_approval_workflows'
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
END $$;

CREATE INDEX IF NOT EXISTS core_hr_states_country_idx
  ON core_hr_states(tenant_id,country_id,status,name);
CREATE INDEX IF NOT EXISTS core_hr_cities_state_idx
  ON core_hr_cities(tenant_id,state_id,status,name);
CREATE INDEX IF NOT EXISTS core_approval_workflows_module_idx
  ON core_approval_workflows(tenant_id,module_code,status,name);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('025_hrms_reference_masters_workflows')
ON CONFLICT (version) DO NOTHING;
