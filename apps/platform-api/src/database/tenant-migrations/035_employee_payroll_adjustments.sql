-- Store employee-specific advance recoveries and deductions per payroll run.
CREATE TABLE IF NOT EXISTS core_employee_payroll_adjustments (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  adjustment_type text NOT NULL
    CHECK (adjustment_type IN ('advance_recovery','deduction')),
  ciphertext bytea NOT NULL,
  nonce bytea NOT NULL CHECK (octet_length(nonce)=12),
  authentication_tag bytea NOT NULL CHECK (octet_length(authentication_tag)=16),
  key_id text NOT NULL CHECK (key_id='hrms-v1'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','voided')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,run_id) REFERENCES payroll_runs(tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS core_employee_payroll_adjustments_run_employee_idx
  ON core_employee_payroll_adjustments(tenant_id,run_id,employee_id,status,created_at);

ALTER TABLE core_employee_payroll_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_employee_payroll_adjustments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_employee_payroll_adjustments;
CREATE POLICY tenant_isolation ON core_employee_payroll_adjustments
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('035_employee_payroll_adjustments') ON CONFLICT (version) DO NOTHING;
