DO $attendance_capture_constraint$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='public.attendance_records'::regclass
      AND contype='c'
      AND pg_get_constraintdef(oid) ILIKE '%capture_method%'
  LOOP
    EXECUTE format('ALTER TABLE attendance_records DROP CONSTRAINT %I',item.conname);
  END LOOP;
  ALTER TABLE attendance_records
    ADD CONSTRAINT attendance_records_capture_method_check
    CHECK (capture_method IN ('manual','excel_import','employee_punch'));
END;
$attendance_capture_constraint$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('038_employee_self_service_dashboard')
ON CONFLICT (version) DO NOTHING;
