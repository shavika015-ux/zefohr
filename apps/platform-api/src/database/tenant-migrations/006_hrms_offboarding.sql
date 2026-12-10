CREATE TABLE IF NOT EXISTS core_offboarding_cases (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  last_working_day date NOT NULL,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress','completed','cancelled')),
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,id,employee_id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK ((status='completed')=(completed_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS core_offboarding_cases_open_employee_idx
  ON core_offboarding_cases(tenant_id,employee_id)
  WHERE status='in_progress';
CREATE INDEX IF NOT EXISTS core_offboarding_cases_tenant_status_date_idx
  ON core_offboarding_cases(tenant_id,status,last_working_day DESC,created_at DESC);

CREATE TABLE IF NOT EXISTS core_offboarding_tasks (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  offboarding_case_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  due_date date,
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','in_progress','completed')),
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,offboarding_case_id,employee_id)
    REFERENCES core_offboarding_cases(tenant_id,id,employee_id),
  CHECK ((status='completed')=(completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS core_offboarding_tasks_case_due_idx
  ON core_offboarding_tasks(tenant_id,offboarding_case_id,due_date,created_at);

ALTER TABLE core_offboarding_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_offboarding_cases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_offboarding_cases;
CREATE POLICY tenant_isolation ON core_offboarding_cases
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE core_offboarding_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_offboarding_tasks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_offboarding_tasks;
CREATE POLICY tenant_isolation ON core_offboarding_tasks
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('006_hrms_offboarding')
ON CONFLICT (version) DO NOTHING;
