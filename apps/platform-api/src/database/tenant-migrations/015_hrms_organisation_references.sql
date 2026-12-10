-- New company-owned reference masters only. No seed data or legacy mappings.
DO $migration$
DECLARE target text; policy_columns text;
BEGIN
  FOREACH target IN ARRAY ARRAY['core_business_units','core_job_families','core_grades','core_bands'] LOOP
    policy_columns := CASE WHEN target IN ('core_grades','core_bands') THEN '
      level integer CHECK (level BETWEEN 0 AND 36500),
      min_ctc numeric(16,2) CHECK (min_ctc BETWEEN 0 AND 999999999999.99),
      max_ctc numeric(16,2) CHECK (max_ctc BETWEEN 0 AND 999999999999.99),
      notice_period_days integer CHECK (notice_period_days BETWEEN 0 AND 36500),
      probation_months integer CHECK (probation_months BETWEEN 0 AND 36500),
      leave_entitlement_group text CHECK (length(leave_entitlement_group)<=120),
      travel_class text CHECK (length(travel_class)<=120),
      laptop_eligible boolean,
      mediclaim_sum_insured numeric(16,2) CHECK (mediclaim_sum_insured BETWEEN 0 AND 999999999999.99),
      CHECK (min_ctc IS NULL OR max_ctc IS NULL OR min_ctc<=max_ctc),
    ' ELSE '' END;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I (
      tenant_id uuid NOT NULL,
      id uuid NOT NULL DEFAULT gen_random_uuid(),
      company_id uuid NOT NULL,
      code text NOT NULL CHECK (code ~ ''^[A-Z0-9][A-Z0-9._/-]{0,39}$''),
      name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
      description text CHECK (length(description)<=2000),
      status text NOT NULL DEFAULT ''draft'' CHECK (status IN (''draft'',''active'',''inactive'')),
      is_active boolean GENERATED ALWAYS AS (status=''active'') STORED,
      effective_from date,
      effective_to date,
      %s
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (tenant_id,id),
      UNIQUE (tenant_id,company_id,id),
      UNIQUE (tenant_id,company_id,code),
      FOREIGN KEY (tenant_id,company_id) REFERENCES core_legal_entities(tenant_id,id),
      CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
    )',target,policy_columns);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I
      (tenant_id,company_id,lower(regexp_replace(btrim(name),''\s+'','' '',''g'')))',target||'_name_unique',target);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I
        USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)
        WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',target);
    END IF;
  END LOOP;
END $migration$;

-- A separate append-only claim preserves catalogue provenance even when BOTH
-- code and name are edited, including manual records matched by a first seed.
-- Matching never UPDATEs the user's record.
CREATE TABLE IF NOT EXISTS core_master_seed_claims (
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  master_key text NOT NULL CHECK (master_key ~ '^[a-z][a-z0-9-]{0,63}$'),
  seed_code text NOT NULL,
  record_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,company_id,master_key,seed_code),
  FOREIGN KEY (tenant_id,company_id) REFERENCES core_legal_entities(tenant_id,id)
);
ALTER TABLE core_master_seed_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_master_seed_claims FORCE ROW LEVEL SECURITY;
DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='core_master_seed_claims' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON core_master_seed_claims
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $policy$;

CREATE OR REPLACE FUNCTION guard_organisation_reference_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $guard$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Reference records are soft-deactivated, never deleted' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND
    (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.id IS DISTINCT FROM OLD.id) THEN
    RAISE EXCEPTION 'Reference record ownership cannot be changed' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.status='active' AND OLD.status<>'active') THEN
    PERFORM 1 FROM public.core_legal_entities WHERE tenant_id=NEW.tenant_id AND id=NEW.company_id
      AND status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
      AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active, currently valid company' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;
DO $triggers$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['core_business_units','core_job_families','core_grades','core_bands'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||target) AND tgname='guard_reference_scope') THEN
      EXECUTE format('CREATE TRIGGER guard_reference_scope BEFORE INSERT OR UPDATE OR DELETE ON %I
        FOR EACH ROW EXECUTE FUNCTION guard_organisation_reference_scope()',target);
    END IF;
  END LOOP;
END $triggers$;
INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('015_hrms_organisation_references') ON CONFLICT (version) DO NOTHING;
