CREATE TABLE IF NOT EXISTS core_minimum_wage_rates (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  state_id uuid NOT NULL,
  zone_name text NOT NULL CHECK (length(btrim(zone_name)) BETWEEN 1 AND 120),
  skill_option_id uuid NOT NULL REFERENCES core_company_setup_option_masters(id),
  basic_rate numeric(12,2) NOT NULL CHECK (basic_rate >= 0),
  vda_rate numeric(12,2) NOT NULL CHECK (vda_rate >= 0),
  effective_from date NOT NULL,
  effective_to date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','inactive')),
  is_verified boolean NOT NULL DEFAULT false,
  source_reference text,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,state_id) REFERENCES core_hr_states(tenant_id,id),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (status <> 'active' OR (is_verified AND source_reference IS NOT NULL AND length(btrim(source_reference)) > 0))
);
CREATE INDEX IF NOT EXISTS core_minimum_wage_rates_lookup_idx
  ON core_minimum_wage_rates(tenant_id,state_id,zone_name,skill_option_id,status,effective_from,effective_to);
ALTER TABLE core_minimum_wage_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_minimum_wage_rates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_minimum_wage_rates;
CREATE POLICY tenant_isolation ON core_minimum_wage_rates
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON TABLE core_minimum_wage_rates TO zefohr_trial_app;
REVOKE DELETE ON TABLE core_minimum_wage_rates FROM zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('047_minimum_wage_rate_master') ON CONFLICT (version) DO NOTHING;
