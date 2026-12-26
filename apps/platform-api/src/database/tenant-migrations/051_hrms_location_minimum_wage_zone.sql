ALTER TABLE core_locations
  ADD COLUMN IF NOT EXISTS minimum_wage_zone text;

DO $minimum_wage_zone_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.core_locations'::regclass
      AND conname='core_locations_minimum_wage_zone_check'
  ) THEN
    ALTER TABLE core_locations
      ADD CONSTRAINT core_locations_minimum_wage_zone_check
      CHECK (minimum_wage_zone IS NULL OR length(btrim(minimum_wage_zone)) BETWEEN 1 AND 120);
  END IF;
END $minimum_wage_zone_check$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('051_hrms_location_minimum_wage_zone')
ON CONFLICT (version) DO NOTHING;
