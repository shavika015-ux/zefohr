CREATE TABLE IF NOT EXISTS attendance_correction_requests (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  requested_status text NOT NULL
    CHECK (requested_status IN ('present','absent','half_day','work_from_home','on_leave')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected')),
  check_in_at timestamptz,
  check_out_at timestamptz,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  submitted_by uuid NOT NULL,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK (check_out_at IS NULL OR (check_in_at IS NOT NULL AND check_out_at >= check_in_at)),
  CHECK (requested_status NOT IN ('absent','on_leave') OR (check_in_at IS NULL AND check_out_at IS NULL)),
  CHECK (
    (status='pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS attendance_corrections_one_pending_idx
  ON attendance_correction_requests(tenant_id,employee_id,work_date)
  WHERE status='pending';
CREATE INDEX IF NOT EXISTS attendance_corrections_tenant_status_created_idx
  ON attendance_correction_requests(tenant_id,status,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS attendance_corrections_tenant_employee_date_idx
  ON attendance_correction_requests(tenant_id,employee_id,work_date DESC);

ALTER TABLE attendance_correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_correction_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON attendance_correction_requests;
CREATE POLICY tenant_isolation ON attendance_correction_requests
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('008_hrms_attendance_corrections')
ON CONFLICT (version) DO NOTHING;

GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE attendance_correction_requests TO zefohr_trial_app;
