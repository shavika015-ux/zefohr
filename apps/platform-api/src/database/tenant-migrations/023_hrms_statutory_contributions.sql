CREATE TABLE IF NOT EXISTS core_statutory_contribution_rules (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  contribution_type text NOT NULL CHECK (contribution_type IN ('pf','esi')),
  wage_ceiling numeric(15,2) CHECK (wage_ceiling IS NULL OR wage_ceiling>=0),
  employee_rate numeric(7,4) NOT NULL CHECK (employee_rate BETWEEN 0 AND 100),
  employer_rate numeric(7,4) NOT NULL CHECK (employer_rate BETWEEN 0 AND 100),
  effective_from date NOT NULL,
  effective_to date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  CHECK (effective_to IS NULL OR effective_to>=effective_from)
);

CREATE INDEX IF NOT EXISTS core_statutory_contribution_rules_period_idx
  ON core_statutory_contribution_rules(tenant_id,contribution_type,status,effective_from,effective_to);

ALTER TABLE core_statutory_contribution_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_statutory_contribution_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_statutory_contribution_rules;
CREATE POLICY tenant_isolation ON core_statutory_contribution_rules
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

GRANT SELECT,INSERT,UPDATE ON TABLE core_statutory_contribution_rules TO zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('023_hrms_statutory_contributions')
ON CONFLICT (version) DO NOTHING;
