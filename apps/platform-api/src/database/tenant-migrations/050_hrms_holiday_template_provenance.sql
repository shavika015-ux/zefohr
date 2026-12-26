ALTER TABLE core_holiday_calendars
  ADD COLUMN IF NOT EXISTS source_template_id uuid,
  ADD COLUMN IF NOT EXISTS source_template_version integer,
  ADD COLUMN IF NOT EXISTS source_template_name text;

DO $template_provenance_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_holiday_calendars'::regclass
      AND conname='core_holiday_calendars_template_provenance_check'
  ) THEN
    ALTER TABLE core_holiday_calendars
      ADD CONSTRAINT core_holiday_calendars_template_provenance_check
      CHECK (
        (source_template_id IS NULL AND source_template_version IS NULL AND source_template_name IS NULL)
        OR
        (source_template_id IS NOT NULL AND source_template_version IS NOT NULL AND source_template_version > 0
          AND source_template_name IS NOT NULL AND length(btrim(source_template_name)) BETWEEN 1 AND 160)
      );
  END IF;
END $template_provenance_constraint$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('050_hrms_holiday_template_provenance')
ON CONFLICT (version) DO NOTHING;
