-- Add calculated attendance outcomes, approved employee requests, and a
-- payroll-ready monthly snapshot. Raw manual/Excel attendance stays unchanged.

CREATE TABLE IF NOT EXISTS core_attendance_requests (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  request_type text NOT NULL
    CHECK (request_type IN ('on_duty','work_from_home','comp_off','overtime')),
  work_date date NOT NULL,
  hours numeric(5,2),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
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
  CHECK (
    (request_type IN ('comp_off','overtime') AND hours IS NOT NULL AND hours BETWEEN 0.5 AND 24)
    OR (request_type IN ('on_duty','work_from_home') AND hours IS NULL)
  ),
  CHECK (
    (status IN ('pending','cancelled') AND decided_by IS NULL AND decided_at IS NULL)
    OR (status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS core_attendance_requests_one_active_idx
  ON core_attendance_requests(tenant_id,employee_id,request_type,work_date)
  WHERE status IN ('pending','approved');
CREATE INDEX IF NOT EXISTS core_attendance_requests_tenant_status_date_idx
  ON core_attendance_requests(tenant_id,status,work_date,request_type);
CREATE INDEX IF NOT EXISTS core_attendance_requests_employee_date_idx
  ON core_attendance_requests(tenant_id,employee_id,work_date DESC);

CREATE TABLE IF NOT EXISTS core_attendance_daily_results (
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  day_status text NOT NULL CHECK (day_status IN (
    'present','absent','half_day','late','weekly_off','holiday',
    'on_leave','on_duty','work_from_home','unconfigured'
  )),
  payable_days numeric(4,2) NOT NULL CHECK (payable_days BETWEEN 0 AND 1),
  lop_days numeric(4,2) NOT NULL CHECK (lop_days BETWEEN 0 AND 1),
  overtime_hours numeric(5,2) NOT NULL DEFAULT 0 CHECK (overtime_hours BETWEEN 0 AND 24),
  shift_id uuid,
  source_record_id uuid,
  calculation_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  processed_by uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,employee_id,work_date),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  FOREIGN KEY (tenant_id,shift_id) REFERENCES core_shifts(tenant_id,id),
  FOREIGN KEY (tenant_id,source_record_id) REFERENCES attendance_records(tenant_id,id),
  CHECK (payable_days + lop_days <= 1)
);
CREATE INDEX IF NOT EXISTS core_attendance_daily_results_date_status_idx
  ON core_attendance_daily_results(tenant_id,work_date,day_status,employee_id);

CREATE TABLE IF NOT EXISTS core_attendance_month_closures (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  month_start date NOT NULL,
  employee_count integer NOT NULL CHECK (employee_count >= 0),
  payable_days numeric(10,2) NOT NULL CHECK (payable_days >= 0),
  lop_days numeric(10,2) NOT NULL CHECK (lop_days >= 0),
  overtime_hours numeric(10,2) NOT NULL CHECK (overtime_hours >= 0),
  locked_by uuid NOT NULL,
  locked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,month_start),
  CHECK (month_start=date_trunc('month',month_start)::date)
);

CREATE TABLE IF NOT EXISTS core_attendance_month_employee_totals (
  tenant_id uuid NOT NULL,
  closure_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  payable_days numeric(6,2) NOT NULL CHECK (payable_days >= 0),
  lop_days numeric(6,2) NOT NULL CHECK (lop_days >= 0),
  overtime_hours numeric(7,2) NOT NULL CHECK (overtime_hours >= 0),
  PRIMARY KEY (tenant_id,closure_id,employee_id),
  FOREIGN KEY (tenant_id,closure_id)
    REFERENCES core_attendance_month_closures(tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id)
    REFERENCES core_employees(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS core_attendance_month_employee_totals_employee_idx
  ON core_attendance_month_employee_totals(tenant_id,employee_id,closure_id);

DO $attendance_processing_rls$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_attendance_requests',
    'core_attendance_daily_results',
    'core_attendance_month_closures',
    'core_attendance_month_employee_totals'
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
$attendance_processing_rls$;

-- Lock protection also covers the existing correction and leave paths so a
-- late edit cannot silently alter a payroll-ready snapshot.
CREATE OR REPLACE FUNCTION ensure_attendance_month_open(payload jsonb)
RETURNS void
LANGUAGE plpgsql
AS $check_open$
DECLARE
  row_tenant uuid := (payload->>'tenant_id')::uuid;
  range_start date;
  range_end date;
  lock_month date;
BEGIN
  IF payload ? 'work_date' THEN
    range_start := (payload->>'work_date')::date;
    range_end := range_start;
  ELSE
    range_start := (payload->>'starts_on')::date;
    range_end := (payload->>'ends_on')::date;
  END IF;
  IF row_tenant IS NOT NULL AND range_start IS NOT NULL AND range_end IS NOT NULL THEN
    FOR lock_month IN
      SELECT generate_series(
        date_trunc('month',range_start)::date,
        date_trunc('month',range_end)::date,
        interval '1 month'
      )::date
    LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended(
        row_tenant::text||':attendance-month-close:'||to_char(lock_month,'YYYY-MM'),0
      ));
    END LOOP;
  END IF;
  IF row_tenant IS NOT NULL AND range_start IS NOT NULL AND EXISTS (
    SELECT 1 FROM core_attendance_month_closures c
    WHERE c.tenant_id=row_tenant
      AND c.month_start<=range_end
      AND (c.month_start+interval '1 month')::date>range_start
  ) THEN
    RAISE EXCEPTION 'Attendance month is locked; changes for this date are not allowed.'
      USING ERRCODE='55000';
  END IF;
END;
$check_open$;

CREATE OR REPLACE FUNCTION guard_locked_attendance_month()
RETURNS trigger
LANGUAGE plpgsql
AS $guard$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN
    PERFORM ensure_attendance_month_open(to_jsonb(OLD));
  END IF;
  IF TG_OP<>'DELETE' THEN
    PERFORM ensure_attendance_month_open(to_jsonb(NEW));
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$guard$;

REVOKE ALL ON FUNCTION ensure_attendance_month_open(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION guard_locked_attendance_month() FROM PUBLIC;

DROP TRIGGER IF EXISTS attendance_records_locked_month_guard ON attendance_records;
CREATE TRIGGER attendance_records_locked_month_guard
  BEFORE INSERT OR UPDATE OR DELETE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION guard_locked_attendance_month();
DROP TRIGGER IF EXISTS attendance_corrections_locked_month_guard ON attendance_correction_requests;
CREATE TRIGGER attendance_corrections_locked_month_guard
  BEFORE INSERT OR UPDATE OR DELETE ON attendance_correction_requests
  FOR EACH ROW EXECUTE FUNCTION guard_locked_attendance_month();
DROP TRIGGER IF EXISTS leave_requests_locked_month_guard ON leave_requests;
CREATE TRIGGER leave_requests_locked_month_guard
  BEFORE INSERT OR UPDATE OR DELETE ON leave_requests
  FOR EACH ROW EXECUTE FUNCTION guard_locked_attendance_month();
DROP TRIGGER IF EXISTS attendance_requests_locked_month_guard ON core_attendance_requests;
CREATE TRIGGER attendance_requests_locked_month_guard
  BEFORE INSERT OR UPDATE OR DELETE ON core_attendance_requests
  FOR EACH ROW EXECUTE FUNCTION guard_locked_attendance_month();
DROP TRIGGER IF EXISTS attendance_daily_results_locked_month_guard ON core_attendance_daily_results;
CREATE TRIGGER attendance_daily_results_locked_month_guard
  BEFORE INSERT OR UPDATE OR DELETE ON core_attendance_daily_results
  FOR EACH ROW EXECUTE FUNCTION guard_locked_attendance_month();

CREATE OR REPLACE FUNCTION invalidate_attendance_results_for(payload jsonb)
RETURNS void
LANGUAGE plpgsql
AS $invalidate$
DECLARE
  row_tenant uuid := (payload->>'tenant_id')::uuid;
  row_employee uuid := (payload->>'employee_id')::uuid;
  range_start date;
  range_end date;
BEGIN
  IF payload ? 'work_date' THEN
    range_start := (payload->>'work_date')::date;
    range_end := range_start;
  ELSE
    range_start := (payload->>'starts_on')::date;
    range_end := (payload->>'ends_on')::date;
  END IF;
  IF row_tenant IS NOT NULL AND row_employee IS NOT NULL
     AND range_start IS NOT NULL AND range_end IS NOT NULL THEN
    DELETE FROM core_attendance_daily_results
    WHERE tenant_id=row_tenant AND employee_id=row_employee
      AND work_date BETWEEN range_start AND range_end;
  END IF;
END;
$invalidate$;

CREATE OR REPLACE FUNCTION invalidate_changed_attendance_sources()
RETURNS trigger
LANGUAGE plpgsql
AS $invalidate_source$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN
    PERFORM invalidate_attendance_results_for(to_jsonb(OLD));
  END IF;
  IF TG_OP<>'DELETE' THEN
    PERFORM invalidate_attendance_results_for(to_jsonb(NEW));
  END IF;
  RETURN NULL;
END;
$invalidate_source$;

REVOKE ALL ON FUNCTION invalidate_attendance_results_for(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION invalidate_changed_attendance_sources() FROM PUBLIC;

DROP TRIGGER IF EXISTS attendance_records_results_invalidator ON attendance_records;
CREATE TRIGGER attendance_records_results_invalidator
  AFTER INSERT OR UPDATE OR DELETE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION invalidate_changed_attendance_sources();
DROP TRIGGER IF EXISTS attendance_corrections_results_invalidator ON attendance_correction_requests;
CREATE TRIGGER attendance_corrections_results_invalidator
  AFTER INSERT OR UPDATE OR DELETE ON attendance_correction_requests
  FOR EACH ROW EXECUTE FUNCTION invalidate_changed_attendance_sources();
DROP TRIGGER IF EXISTS leave_requests_results_invalidator ON leave_requests;
CREATE TRIGGER leave_requests_results_invalidator
  AFTER INSERT OR UPDATE OR DELETE ON leave_requests
  FOR EACH ROW EXECUTE FUNCTION invalidate_changed_attendance_sources();
DROP TRIGGER IF EXISTS attendance_requests_results_invalidator ON core_attendance_requests;
CREATE TRIGGER attendance_requests_results_invalidator
  AFTER INSERT OR UPDATE OR DELETE ON core_attendance_requests
  FOR EACH ROW EXECUTE FUNCTION invalidate_changed_attendance_sources();

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('028_attendance_processing_month_close')
ON CONFLICT (version) DO NOTHING;

GRANT SELECT,INSERT,UPDATE ON TABLE core_attendance_requests TO zefohr_trial_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE core_attendance_daily_results TO zefohr_trial_app;
GRANT SELECT,INSERT ON TABLE core_attendance_month_closures,core_attendance_month_employee_totals TO zefohr_trial_app;
GRANT EXECUTE ON FUNCTION ensure_attendance_month_open(jsonb) TO zefohr_trial_app;
GRANT EXECUTE ON FUNCTION guard_locked_attendance_month() TO zefohr_trial_app;
GRANT EXECUTE ON FUNCTION invalidate_attendance_results_for(jsonb) TO zefohr_trial_app;
GRANT EXECUTE ON FUNCTION invalidate_changed_attendance_sources() TO zefohr_trial_app;
