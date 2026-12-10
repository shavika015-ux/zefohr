ALTER TABLE core_employees
  ADD COLUMN IF NOT EXISTS confirmation_date date,
  ADD COLUMN IF NOT EXISTS date_of_birth date,
  ADD COLUMN IF NOT EXISTS gender text
    CHECK (gender IS NULL OR gender IN ('male','female','transgender','non_binary','prefer_not_to_say')),
  ADD COLUMN IF NOT EXISTS marital_status text
    CHECK (marital_status IS NULL OR marital_status IN ('single','married','divorced','widowed','prefer_not_to_say')),
  ADD COLUMN IF NOT EXISTS nationality text,
  ADD COLUMN IF NOT EXISTS personal_email text,
  ADD COLUMN IF NOT EXISTS current_address text,
  ADD COLUMN IF NOT EXISTS current_city text,
  ADD COLUMN IF NOT EXISTS current_state text,
  ADD COLUMN IF NOT EXISTS current_postal_code text,
  ADD COLUMN IF NOT EXISTS current_country_code char(2),
  ADD COLUMN IF NOT EXISTS permanent_address text,
  ADD COLUMN IF NOT EXISTS permanent_city text,
  ADD COLUMN IF NOT EXISTS permanent_state text,
  ADD COLUMN IF NOT EXISTS permanent_postal_code text,
  ADD COLUMN IF NOT EXISTS permanent_country_code char(2),
  ADD COLUMN IF NOT EXISTS permanent_same_as_current boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS emergency_contact_name text,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone text,
  ADD COLUMN IF NOT EXISTS emergency_contact_relationship text,
  ADD COLUMN IF NOT EXISTS government_id_nonce bytea,
  ADD COLUMN IF NOT EXISTS government_id_tag bytea,
  ADD COLUMN IF NOT EXISTS government_id_key_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='core_employees_government_id_encryption_metadata_check'
      AND conrelid='core_employees'::regclass
  ) THEN
    ALTER TABLE core_employees
      ADD CONSTRAINT core_employees_government_id_encryption_metadata_check
      CHECK (
        (government_id_nonce IS NULL AND government_id_tag IS NULL AND government_id_key_id IS NULL)
        OR
        (government_id_nonce IS NOT NULL AND government_id_tag IS NOT NULL
         AND octet_length(government_id_nonce)=12 AND octet_length(government_id_tag)=16
         AND government_id_key_id IS NOT NULL)
      );
  END IF;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('012_hrms_employee_profile')
ON CONFLICT (version) DO NOTHING;
