CREATE TABLE IF NOT EXISTS core_onboarding_tasks (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  description text CHECK (description IS NULL OR char_length(description) <= 1500),
  due_date date,
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','in_progress','completed')),
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK ((status='completed')=(completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS core_onboarding_tasks_employee_due_idx
  ON core_onboarding_tasks(tenant_id,employee_id,due_date,created_at);

ALTER TABLE core_onboarding_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_onboarding_tasks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON core_onboarding_tasks;
CREATE POLICY tenant_isolation ON core_onboarding_tasks
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('005_hrms_onboarding')
ON CONFLICT (version) DO NOTHING;
