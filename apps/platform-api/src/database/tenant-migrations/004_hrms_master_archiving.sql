ALTER TABLE core_departments
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE core_designations
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE core_locations
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS core_departments_active_name_idx
  ON core_departments(tenant_id,name) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS core_designations_active_name_idx
  ON core_designations(tenant_id,name) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS core_locations_active_name_idx
  ON core_locations(tenant_id,name) WHERE archived_at IS NULL;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('004_hrms_master_archiving')
ON CONFLICT (version) DO NOTHING;
