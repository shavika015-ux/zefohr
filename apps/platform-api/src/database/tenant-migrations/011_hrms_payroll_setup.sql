CREATE TABLE IF NOT EXISTS core_pay_groups (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  currency_code text NOT NULL DEFAULT 'INR' CHECK (currency_code ~ '^[A-Z]{3}$'),
  pay_frequency text NOT NULL DEFAULT 'monthly'
    CHECK (pay_frequency IN ('monthly','weekly','biweekly','semi_monthly')),
  archived_at timestamptz,
  archived_by uuid,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);

CREATE TABLE IF NOT EXISTS core_pay_components (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  component_type text NOT NULL
    CHECK (component_type IN ('earning','deduction','employer_contribution')),
  calculation_basis text NOT NULL
    CHECK (calculation_basis IN ('manual','fixed_amount','percent_of_gross')),
  archived_at timestamptz,
  archived_by uuid,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);

CREATE INDEX IF NOT EXISTS core_pay_groups_tenant_archived_idx
  ON core_pay_groups(tenant_id,archived_at,name);
CREATE INDEX IF NOT EXISTS core_pay_components_tenant_archived_idx
  ON core_pay_components(tenant_id,archived_at,component_type,name);

ALTER TABLE core_pay_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_pay_groups FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_pay_groups;
CREATE POLICY tenant_isolation ON core_pay_groups
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_pay_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_pay_components FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_pay_components;
CREATE POLICY tenant_isolation ON core_pay_components
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('011_hrms_payroll_setup')
ON CONFLICT (version) DO NOTHING;

GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE core_pay_groups,core_pay_components TO zefohr_trial_app;
