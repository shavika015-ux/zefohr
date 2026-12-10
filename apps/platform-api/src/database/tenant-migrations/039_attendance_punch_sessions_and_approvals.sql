CREATE TABLE IF NOT EXISTS attendance_punch_events (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  punch_type text NOT NULL CHECK (punch_type IN ('in','out')),
  punched_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'employee_punch'
    CHECK (source IN ('employee_punch','auto_shift_end')),
  location_meta jsonb,
  selfie_meta jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id)
    REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS attendance_punch_events_employee_day_idx
  ON attendance_punch_events(tenant_id,employee_id,work_date DESC,punched_at ASC,id ASC);

CREATE INDEX IF NOT EXISTS attendance_punch_events_open_sweep_idx
  ON attendance_punch_events(tenant_id,work_date DESC,employee_id,punched_at DESC);

ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS worked_minutes integer NOT NULL DEFAULT 0
    CHECK (worked_minutes >= 0),
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'not_submitted'
    CHECK (approval_status IN (
      'not_submitted','working','submitted','approved','rejected','missing_punch_out'
    )),
  ADD COLUMN IF NOT EXISTS approval_comment text,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by uuid,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS missed_punch_out boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS attendance_records_approval_queue_idx
  ON attendance_records(tenant_id,approval_status,work_date DESC)
  WHERE approval_status IN ('submitted','missing_punch_out');

DO $$
BEGIN
  ALTER TABLE attendance_punch_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance_punch_events FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public'
      AND tablename='attendance_punch_events'
      AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON attendance_punch_events
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('039_attendance_punch_sessions_and_approvals')
ON CONFLICT (version) DO NOTHING;
