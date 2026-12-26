-- Additive: the choices a company records on each Company setup step.
-- These are stored preferences; payroll calculations do not read them.
CREATE TABLE IF NOT EXISTS core_company_setup_settings (
  tenant_id uuid NOT NULL,
  step_key text NOT NULL CHECK (step_key ~ '^[a-z-]{2,40}$'),
  data jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(data)='object' AND octet_length(data::text)<=65536),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,step_key)
);

ALTER TABLE core_company_setup_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_company_setup_settings FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='core_company_setup_settings' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_company_setup_settings
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('041_company_setup_settings') ON CONFLICT (version) DO NOTHING;
