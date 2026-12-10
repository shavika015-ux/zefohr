CREATE TABLE IF NOT EXISTS core_leave_types (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  accrual_mode text NOT NULL CHECK (accrual_mode IN ('monthly','annual')),
  accrual_amount numeric(7,2) NOT NULL CHECK (accrual_amount BETWEEN 0.01 AND 500),
  prorate_partial_periods boolean NOT NULL DEFAULT false,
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

CREATE TABLE IF NOT EXISTS core_employee_leave_balances (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  accrual_start_on date NOT NULL,
  opening_balance numeric(7,2) NOT NULL DEFAULT 0 CHECK (opening_balance BETWEEN -3650 AND 3650),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,employee_id,leave_type_id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  FOREIGN KEY (tenant_id,leave_type_id) REFERENCES core_leave_types(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS core_leave_balance_adjustments (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  effective_on date NOT NULL,
  amount numeric(7,2) NOT NULL CHECK (amount BETWEEN -365 AND 365 AND amount<>0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  FOREIGN KEY (tenant_id,leave_type_id) REFERENCES core_leave_types(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS core_leave_types_tenant_archived_idx
  ON core_leave_types(tenant_id,archived_at,name);
CREATE INDEX IF NOT EXISTS core_employee_leave_balances_tenant_type_idx
  ON core_employee_leave_balances(tenant_id,leave_type_id,employee_id);
CREATE INDEX IF NOT EXISTS core_leave_balance_adjustments_tenant_employee_type_idx
  ON core_leave_balance_adjustments(tenant_id,employee_id,leave_type_id,effective_on);

ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS leave_requests_leave_type_check;
ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS leave_requests_leave_type_code_check;
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_leave_type_code_check
  CHECK (leave_type ~ '^[a-z0-9][a-z0-9_-]{1,39}$');

ALTER TABLE core_leave_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_leave_types FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_leave_types;
CREATE POLICY tenant_isolation ON core_leave_types
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_employee_leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_employee_leave_balances FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_employee_leave_balances;
CREATE POLICY tenant_isolation ON core_employee_leave_balances
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_leave_balance_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_leave_balance_adjustments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_leave_balance_adjustments;
CREATE POLICY tenant_isolation ON core_leave_balance_adjustments
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('009_hrms_leave_policies')
ON CONFLICT (version) DO NOTHING;

GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE
  core_leave_types,core_employee_leave_balances,core_leave_balance_adjustments
  TO zefohr_trial_app;
