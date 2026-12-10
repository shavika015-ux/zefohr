CREATE TABLE IF NOT EXISTS attendance_records (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  status text NOT NULL CHECK (status IN ('present','absent','half_day','work_from_home','on_leave')),
  check_in_at timestamptz,
  check_out_at timestamptz,
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,employee_id,work_date),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK (check_out_at IS NULL OR (check_in_at IS NOT NULL AND check_out_at >= check_in_at)),
  CHECK (
    status NOT IN ('absent','on_leave')
    OR (check_in_at IS NULL AND check_out_at IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS attendance_records_tenant_date_status_idx
  ON attendance_records(tenant_id,work_date,status,employee_id);

CREATE TABLE IF NOT EXISTS leave_requests (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  leave_type text NOT NULL CHECK (leave_type IN ('annual','sick','personal','unpaid','other')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','cancelled')),
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  submitted_by uuid NOT NULL,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK (starts_on <= ends_on),
  CHECK (
    (status IN ('pending','cancelled') AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS leave_requests_tenant_status_created_idx
  ON leave_requests(tenant_id,status,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS leave_requests_tenant_employee_dates_idx
  ON leave_requests(tenant_id,employee_id,starts_on,ends_on);

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['attendance_records','leave_requests'] LOOP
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
VALUES ('002_hrms_attendance')
ON CONFLICT (version) DO NOTHING;
