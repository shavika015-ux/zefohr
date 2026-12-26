ALTER TABLE core_company_setup_settings
  ADD COLUMN IF NOT EXISTS validated_at timestamptz;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('046_company_setup_validation_state') ON CONFLICT (version) DO NOTHING;
