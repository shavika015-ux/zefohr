CREATE TABLE IF NOT EXISTS core_attendance_policy_masters (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  policy_type text NOT NULL CHECK (policy_type IN ('attendance','overtime')),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  employee_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  grade_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  location_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  half_day_hours numeric(4,2),
  full_day_hours numeric(4,2),
  late_marks_to_half_day integer,
  late_mark_period_days integer,
  early_exit_grace_minutes integer,
  early_exit_marks_to_half_day integer,
  absent_below_hours numeric(4,2),
  missed_punch_action text,
  overtime_enabled boolean,
  overtime_weekday_multiplier numeric(5,2),
  overtime_weekend_multiplier numeric(5,2),
  overtime_holiday_multiplier numeric(5,2),
  overtime_max_hours_month numeric(6,2),
  overtime_approval_required boolean,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  archived_by uuid,
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,policy_type,code),
  CHECK (employee_types <@ ARRAY['full_time','part_time','contractor','intern']::text[]),
  CHECK (cardinality(employee_types) <= 4),
  CHECK (
    (policy_type='attendance'
      AND half_day_hours BETWEEN 0.5 AND 12
      AND full_day_hours BETWEEN 1 AND 24
      AND half_day_hours < full_day_hours
      AND late_marks_to_half_day BETWEEN 0 AND 31
      AND late_mark_period_days BETWEEN 1 AND 366
      AND early_exit_grace_minutes BETWEEN 0 AND 240
      AND early_exit_marks_to_half_day BETWEEN 0 AND 31
      AND (absent_below_hours IS NULL OR absent_below_hours BETWEEN 0 AND 24)
      AND missed_punch_action IN ('review','absent')
      AND overtime_enabled IS NULL
      AND overtime_weekday_multiplier IS NULL
      AND overtime_weekend_multiplier IS NULL
      AND overtime_holiday_multiplier IS NULL
      AND overtime_max_hours_month IS NULL
      AND overtime_approval_required IS NULL)
    OR
    (policy_type='overtime'
      AND half_day_hours IS NULL
      AND full_day_hours IS NULL
      AND late_marks_to_half_day IS NULL
      AND late_mark_period_days IS NULL
      AND early_exit_grace_minutes IS NULL
      AND early_exit_marks_to_half_day IS NULL
      AND absent_below_hours IS NULL
      AND missed_punch_action IS NULL
      AND overtime_enabled IS NOT NULL
      AND overtime_approval_required IS NOT NULL
      AND (NOT overtime_enabled OR (
        overtime_weekday_multiplier BETWEEN 0.5 AND 10
        AND overtime_weekend_multiplier BETWEEN 0.5 AND 10
        AND overtime_holiday_multiplier BETWEEN 0.5 AND 10
      ))
      AND (overtime_max_hours_month IS NULL OR overtime_max_hours_month BETWEEN 0.5 AND 744))
  ),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);

ALTER TABLE core_attendance_requests
  ADD COLUMN IF NOT EXISTS decision_source text NOT NULL DEFAULT 'manual'
    CHECK (decision_source IN ('manual','policy'));

DO $attendance_request_decision_check$
DECLARE existing_check text;
BEGIN
  SELECT conname INTO existing_check
  FROM pg_constraint
  WHERE conrelid='public.core_attendance_requests'::regclass
    AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%decided_by IS NOT NULL%'
    AND pg_get_constraintdef(oid) LIKE '%decided_at IS NOT NULL%'
  LIMIT 1;
  IF existing_check IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.core_attendance_requests DROP CONSTRAINT %I',existing_check);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_attendance_requests'::regclass
      AND conname='core_attendance_requests_decision_state_check'
  ) THEN
    ALTER TABLE public.core_attendance_requests
      ADD CONSTRAINT core_attendance_requests_decision_state_check CHECK (
        (status IN ('pending','cancelled') AND decided_by IS NULL AND decided_at IS NULL
          AND decision_source='manual')
        OR (status='rejected' AND decided_by IS NOT NULL AND decided_at IS NOT NULL
          AND decision_source='manual')
        OR (status='approved' AND decided_at IS NOT NULL AND (
          (decided_by IS NOT NULL AND decision_source='manual')
          OR (decided_by IS NULL AND decision_source='policy')
        ))
      );
  END IF;
END;
$attendance_request_decision_check$;

CREATE UNIQUE INDEX IF NOT EXISTS core_attendance_policy_masters_active_name_idx
  ON core_attendance_policy_masters(tenant_id,policy_type,lower(name))
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS core_attendance_policy_masters_scope_idx
  ON core_attendance_policy_masters(tenant_id,policy_type,status)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS core_attendance_policy_masters_grade_scope_idx
  ON core_attendance_policy_masters USING gin(grade_ids);
CREATE INDEX IF NOT EXISTS core_attendance_policy_masters_location_scope_idx
  ON core_attendance_policy_masters USING gin(location_ids);

ALTER TABLE core_attendance_policy_masters ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_attendance_policy_masters FORCE ROW LEVEL SECURITY;
DO $attendance_policy_rls$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='core_attendance_policy_masters'
      AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_attendance_policy_masters
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END;
$attendance_policy_rls$;

GRANT SELECT,INSERT,UPDATE ON TABLE core_attendance_policy_masters TO zefohr_trial_app;
GRANT SELECT,INSERT ON TABLE core_master_audit TO zefohr_trial_app;
REVOKE DELETE ON TABLE core_attendance_policy_masters FROM zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('031_attendance_overtime_policy_masters')
ON CONFLICT (version) DO NOTHING;
