-- Additive, company-scoped extensions to the built-in designation catalogue.
-- Entries are append-only and become designations only when explicitly seeded.
CREATE TABLE IF NOT EXISTS core_designation_catalogue_entries (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  seed_code text NOT NULL CHECK (seed_code ~ '^company:[0-9a-f-]{36}$'),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  group_name text NOT NULL CHECK (length(btrim(group_name)) BETWEEN 1 AND 80),
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,company_id,seed_code),
  FOREIGN KEY (tenant_id,company_id) REFERENCES core_legal_entities(tenant_id,id)
);

CREATE UNIQUE INDEX IF NOT EXISTS core_designation_catalogue_entries_code_unique
  ON core_designation_catalogue_entries(tenant_id,company_id,lower(code));
CREATE UNIQUE INDEX IF NOT EXISTS core_designation_catalogue_entries_name_unique
  ON core_designation_catalogue_entries
  (tenant_id,company_id,lower(regexp_replace(btrim(name),'\s+',' ','g')));

ALTER TABLE core_designation_catalogue_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_designation_catalogue_entries FORCE ROW LEVEL SECURITY;
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='core_designation_catalogue_entries' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_designation_catalogue_entries
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $policy$;

CREATE OR REPLACE FUNCTION protect_designation_catalogue_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM 1 FROM public.core_legal_entities
      WHERE tenant_id=NEW.tenant_id AND id=NEW.company_id AND status='active'
        AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
        AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active, currently valid company' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Company catalogue entries are append-only' USING ERRCODE='23514';
END $guard$;
DROP TRIGGER IF EXISTS designation_catalogue_entry_immutable ON core_designation_catalogue_entries;
CREATE TRIGGER designation_catalogue_entry_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON core_designation_catalogue_entries
  FOR EACH ROW EXECUTE FUNCTION protect_designation_catalogue_entry();

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('033_company_designation_catalogue_entries') ON CONFLICT (version) DO NOTHING;
