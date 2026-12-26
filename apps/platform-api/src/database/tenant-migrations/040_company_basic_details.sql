-- Additive, nullable organisation profile fields shown on Manage Account.
ALTER TABLE core_legal_entities
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS organization_type text,
  ADD COLUMN IF NOT EXISTS contact_person text,
  ADD COLUMN IF NOT EXISTS contact_number text,
  ADD COLUMN IF NOT EXISTS contact_email text,
  ADD COLUMN IF NOT EXISTS address_line1 text,
  ADD COLUMN IF NOT EXISTS address_line2 text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS postal_code text;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('040_company_basic_details') ON CONFLICT (version) DO NOTHING;
