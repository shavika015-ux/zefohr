-- Additive attendance and leave setup: reusable weekly-off policies, shift
-- rosters, and group-based leave eligibility. Existing settings remain intact.
ALTER TABLE core_shifts
  ADD COLUMN IF NOT EXISTS half_day_hours numeric(4,2) NOT NULL DEFAULT 4
    CHECK (half_day_hours BETWEEN 0.5 AND 12);

ALTER TABLE core_work_settings
  ADD COLUMN IF NOT EXISTS overtime_eligible_employee_types text[] NOT NULL DEFAULT ARRAY[]::text[];

DO $attendance_setup_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_work_settings'::regclass
      AND conname='core_work_settings_overtime_employee_types_check'
  ) THEN
    ALTER TABLE core_work_settings
      ADD CONSTRAINT core_work_settings_overtime_employee_types_check CHECK (
        overtime_eligible_employee_types <@ ARRAY['full_time','part_time','contractor','intern']::text[]
      );
  END IF;
END;
$attendance_setup_constraints$;

CREATE TABLE IF NOT EXISTS core_weekly_off_policies (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  working_days boolean[] NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  archived_by uuid,
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK (cardinality(working_days)=7 AND true=ANY(working_days)),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS core_weekly_off_policies_active_name_idx
  ON core_weekly_off_policies(tenant_id,lower(name)) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS core_weekly_off_policy_locations (
  tenant_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  location_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,policy_id,location_id),
  FOREIGN KEY (tenant_id,policy_id) REFERENCES core_weekly_off_policies(tenant_id,id),
  FOREIGN KEY (tenant_id,location_id) REFERENCES core_locations(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS core_weekly_off_policy_locations_policy_idx
  ON core_weekly_off_policy_locations(tenant_id,policy_id,location_id);
CREATE INDEX IF NOT EXISTS core_weekly_off_policy_locations_location_idx
  ON core_weekly_off_policy_locations(tenant_id,location_id,policy_id);

CREATE TABLE IF NOT EXISTS core_shift_rosters (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  shift_ids uuid[] NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  archived_by uuid,
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK (cardinality(shift_ids) BETWEEN 1 AND 12),
  CHECK (ends_on IS NULL OR ends_on>=starts_on),
  CHECK ((archived_at IS NULL)=(archived_by IS NULL))
);
CREATE INDEX IF NOT EXISTS core_shift_rosters_employee_dates_idx
  ON core_shift_rosters(tenant_id,employee_id,starts_on,ends_on) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS core_leave_type_scopes (
  tenant_id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  employee_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  grade_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  location_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,leave_type_id),
  FOREIGN KEY (tenant_id,leave_type_id) REFERENCES core_leave_types(tenant_id,id),
  CHECK (employee_types <@ ARRAY['full_time','part_time','contractor','intern']::text[])
);
CREATE INDEX IF NOT EXISTS core_leave_type_scopes_grades_idx
  ON core_leave_type_scopes USING gin(grade_ids);
CREATE INDEX IF NOT EXISTS core_leave_type_scopes_locations_idx
  ON core_leave_type_scopes USING gin(location_ids);

DO $policies$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_weekly_off_policies',
    'core_weekly_off_policy_locations',
    'core_shift_rosters',
    'core_leave_type_scopes'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        target
      );
    END IF;
  END LOOP;
END;
$policies$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('027_attendance_leave_setup_masters')
ON CONFLICT (version) DO NOTHING;
