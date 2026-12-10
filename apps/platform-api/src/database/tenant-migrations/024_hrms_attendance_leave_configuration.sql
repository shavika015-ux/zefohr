-- Expand the existing attendance and leave settings without changing stored records.
ALTER TABLE core_shifts
  ADD COLUMN IF NOT EXISTS shift_type text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS rotation_cycle_weeks integer;

DO $shift_constraints$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='public.core_shifts'::regclass
      AND pg_get_constraintdef(oid) ILIKE '%starts_at < ends_at%'
  LOOP
    EXECUTE format('ALTER TABLE core_shifts DROP CONSTRAINT %I',item.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_shifts'::regclass
      AND conname='core_shifts_time_not_equal_check'
  ) THEN
    ALTER TABLE core_shifts
      ADD CONSTRAINT core_shifts_time_not_equal_check CHECK (starts_at<>ends_at);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_shifts'::regclass
      AND conname='core_shifts_type_rotation_check'
  ) THEN
    ALTER TABLE core_shifts
      ADD CONSTRAINT core_shifts_type_rotation_check CHECK (
        shift_type IN ('general','night','rotational')
        AND (
          (shift_type='rotational' AND rotation_cycle_weeks BETWEEN 2 AND 12)
          OR (shift_type<>'rotational' AND rotation_cycle_weeks IS NULL)
        )
      );
  END IF;
END;
$shift_constraints$;

ALTER TABLE core_work_settings
  ADD COLUMN IF NOT EXISTS late_marks_to_half_day integer NOT NULL DEFAULT 0
    CHECK (late_marks_to_half_day BETWEEN 0 AND 31),
  ADD COLUMN IF NOT EXISTS late_mark_period_days integer NOT NULL DEFAULT 30
    CHECK (late_mark_period_days BETWEEN 1 AND 366),
  ADD COLUMN IF NOT EXISTS early_exit_grace_minutes integer NOT NULL DEFAULT 0
    CHECK (early_exit_grace_minutes BETWEEN 0 AND 240),
  ADD COLUMN IF NOT EXISTS early_exit_marks_to_half_day integer NOT NULL DEFAULT 0
    CHECK (early_exit_marks_to_half_day BETWEEN 0 AND 31),
  ADD COLUMN IF NOT EXISTS absent_below_hours numeric(4,2)
    CHECK (absent_below_hours IS NULL OR absent_below_hours BETWEEN 0 AND 24),
  ADD COLUMN IF NOT EXISTS missed_punch_action text NOT NULL DEFAULT 'review'
    CHECK (missed_punch_action IN ('review','absent')),
  ADD COLUMN IF NOT EXISTS overtime_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS overtime_weekday_multiplier numeric(4,2)
    CHECK (overtime_weekday_multiplier IS NULL OR overtime_weekday_multiplier BETWEEN 0.5 AND 10),
  ADD COLUMN IF NOT EXISTS overtime_weekend_multiplier numeric(4,2)
    CHECK (overtime_weekend_multiplier IS NULL OR overtime_weekend_multiplier BETWEEN 0.5 AND 10),
  ADD COLUMN IF NOT EXISTS overtime_holiday_multiplier numeric(4,2)
    CHECK (overtime_holiday_multiplier IS NULL OR overtime_holiday_multiplier BETWEEN 0.5 AND 10),
  ADD COLUMN IF NOT EXISTS overtime_max_hours_month numeric(5,2)
    CHECK (overtime_max_hours_month IS NULL OR overtime_max_hours_month BETWEEN 0.5 AND 744),
  ADD COLUMN IF NOT EXISTS overtime_approval_required boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS comp_off_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS comp_off_minimum_hours numeric(4,2)
    CHECK (comp_off_minimum_hours IS NULL OR comp_off_minimum_hours BETWEEN 0.5 AND 24),
  ADD COLUMN IF NOT EXISTS comp_off_expiry_days integer
    CHECK (comp_off_expiry_days IS NULL OR comp_off_expiry_days BETWEEN 1 AND 730),
  ADD COLUMN IF NOT EXISTS comp_off_approval_required boolean NOT NULL DEFAULT true;

ALTER TABLE core_holidays
  ADD COLUMN IF NOT EXISTS location_id uuid;

DO $holiday_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_holidays'::regclass
      AND conname='core_holidays_location_fk'
  ) THEN
    ALTER TABLE core_holidays
      ADD CONSTRAINT core_holidays_location_fk
      FOREIGN KEY (tenant_id,location_id) REFERENCES core_locations(tenant_id,id);
  END IF;
END;
$holiday_constraints$;

DROP INDEX IF EXISTS core_holidays_active_date_idx;
CREATE UNIQUE INDEX IF NOT EXISTS core_holidays_active_date_location_idx
  ON core_holidays(tenant_id,holiday_date,COALESCE(location_id,'00000000-0000-0000-0000-000000000000'::uuid))
  WHERE archived_at IS NULL;

ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS capture_method text NOT NULL DEFAULT 'manual'
    CHECK (capture_method IN ('manual','excel_import'));

ALTER TABLE core_leave_types
  ADD COLUMN IF NOT EXISTS carry_forward_limit numeric(7,2)
    CHECK (carry_forward_limit IS NULL OR carry_forward_limit BETWEEN 0 AND 3650),
  ADD COLUMN IF NOT EXISTS carry_forward_expiry_months integer
    CHECK (carry_forward_expiry_months IS NULL OR carry_forward_expiry_months BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS encashment_timing text NOT NULL DEFAULT 'never'
    CHECK (encashment_timing IN ('never','year_end','exit','both')),
  ADD COLUMN IF NOT EXISTS encashment_limit numeric(7,2)
    CHECK (encashment_limit IS NULL OR encashment_limit BETWEEN 0.01 AND 3650),
  ADD COLUMN IF NOT EXISTS encashment_basis text
    CHECK (encashment_basis IS NULL OR encashment_basis IN ('basic','basic_plus_da','gross'));

DO $leave_accrual_constraints$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='public.core_leave_types'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) ~* 'accrual_(mode|amount)'
  LOOP
    EXECUTE format('ALTER TABLE core_leave_types DROP CONSTRAINT %I',item.conname);
  END LOOP;
  ALTER TABLE core_leave_types
    ADD CONSTRAINT core_leave_types_accrual_rules_check CHECK (
      accrual_mode IN ('none','manual','monthly','annual')
      AND accrual_amount BETWEEN 0 AND 500
      AND ((accrual_mode IN ('monthly','annual') AND accrual_amount>0)
        OR (accrual_mode IN ('none','manual') AND accrual_amount=0))
    );
END;
$leave_accrual_constraints$;

DO $attendance_rule_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_work_settings'::regclass
      AND conname='core_work_settings_overtime_values_check'
  ) THEN
    ALTER TABLE core_work_settings ADD CONSTRAINT core_work_settings_overtime_values_check CHECK (
      NOT overtime_enabled OR (
        overtime_weekday_multiplier IS NOT NULL
        AND overtime_weekend_multiplier IS NOT NULL
        AND overtime_holiday_multiplier IS NOT NULL
      )
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_work_settings'::regclass
      AND conname='core_work_settings_comp_off_values_check'
  ) THEN
    ALTER TABLE core_work_settings ADD CONSTRAINT core_work_settings_comp_off_values_check CHECK (
      NOT comp_off_enabled OR (
        comp_off_minimum_hours IS NOT NULL
        AND comp_off_expiry_days IS NOT NULL
      )
    );
  END IF;
END;
$attendance_rule_constraints$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('024_hrms_attendance_leave_configuration')
ON CONFLICT (version) DO NOTHING;
