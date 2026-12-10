-- Tenant-scoped location-code catalogue. Existing location codes remain unchanged.
CREATE TABLE IF NOT EXISTS core_hr_location_codes (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code)
);
CREATE UNIQUE INDEX IF NOT EXISTS core_hr_location_codes_name_unique
  ON core_hr_location_codes(tenant_id,lower(name));
CREATE INDEX IF NOT EXISTS core_hr_location_codes_active_idx
  ON core_hr_location_codes(tenant_id,status,code);

ALTER TABLE core_hr_location_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_hr_location_codes FORCE ROW LEVEL SECURITY;
DO $location_code_policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='core_hr_location_codes' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_hr_location_codes
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $location_code_policy$;

GRANT SELECT,INSERT,UPDATE ON TABLE core_hr_location_codes TO zefohr_trial_app;
REVOKE DELETE ON TABLE core_hr_location_codes FROM zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('032_hrms_location_code_master')
ON CONFLICT (version) DO NOTHING;
