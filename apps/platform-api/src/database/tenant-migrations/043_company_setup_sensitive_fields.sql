-- Store sensitive company-setup identifiers separately from plain preferences.
CREATE TABLE IF NOT EXISTS core_company_setup_secrets (
  tenant_id uuid NOT NULL,
  secret_key text NOT NULL CHECK (secret_key IN ('responsible_person_pan')),
  encrypted_data text NOT NULL,
  encryption_nonce bytea NOT NULL CHECK (octet_length(encryption_nonce)=12),
  encryption_tag bytea NOT NULL CHECK (octet_length(encryption_tag)=16),
  encryption_key_id text NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,secret_key)
);

ALTER TABLE core_company_setup_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_company_setup_secrets FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='core_company_setup_secrets' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_company_setup_secrets
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('043_company_setup_sensitive_fields')
ON CONFLICT (version) DO NOTHING;
