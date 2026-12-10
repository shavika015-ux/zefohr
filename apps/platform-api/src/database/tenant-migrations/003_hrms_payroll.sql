CREATE TABLE IF NOT EXISTS payroll_runs (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  period_start date NOT NULL,
  period_end date NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending_review','changes_requested','approved','locked')),
  created_by uuid NOT NULL,
  submitted_by uuid,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 500),
  locked_by uuid,
  locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,period_start),
  CHECK (period_start <= period_end),
  CHECK (reviewed_by IS NULL OR reviewed_by <> submitted_by),
  CHECK (locked_by IS NULL OR locked_by <> submitted_by),
  CHECK (
    (status='draft' AND submitted_by IS NULL AND submitted_at IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND locked_at IS NULL AND locked_by IS NULL)
    OR (status='changes_requested' AND submitted_by IS NOT NULL AND submitted_at IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND locked_at IS NULL AND locked_by IS NULL)
    OR (status='pending_review' AND submitted_by IS NOT NULL AND submitted_at IS NOT NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND locked_at IS NULL AND locked_by IS NULL)
    OR (status='approved' AND submitted_by IS NOT NULL AND submitted_at IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND locked_at IS NULL AND locked_by IS NULL)
    OR (status='locked' AND submitted_by IS NOT NULL AND submitted_at IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND locked_at IS NOT NULL AND locked_by IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS payroll_runs_tenant_status_period_idx
  ON payroll_runs(tenant_id,status,period_start DESC,id DESC);

CREATE TABLE IF NOT EXISTS payroll_entries (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  run_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  encrypted_compensation bytea NOT NULL,
  encryption_nonce bytea NOT NULL CHECK (octet_length(encryption_nonce)=12),
  encryption_tag bytea NOT NULL CHECK (octet_length(encryption_tag)=16),
  key_id text NOT NULL,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,run_id,employee_id),
  FOREIGN KEY (tenant_id,run_id) REFERENCES payroll_runs(tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS payroll_entries_tenant_run_employee_idx
  ON payroll_entries(tenant_id,run_id,employee_id);

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['payroll_runs','payroll_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=table_name
        AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        table_name
      );
    END IF;
  END LOOP;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('003_hrms_payroll')
ON CONFLICT (version) DO NOTHING;
