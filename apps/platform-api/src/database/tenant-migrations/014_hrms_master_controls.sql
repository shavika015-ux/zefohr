-- New master screens only; existing screens and central role behavior are unchanged.
CREATE TABLE IF NOT EXISTS core_master_action_permissions (
  tenant_id uuid NOT NULL,
  master_key text NOT NULL,
  role_code text NOT NULL CHECK (role_code IN ('owner','admin','hr_admin')),
  action text NOT NULL CHECK (action IN ('view','create','edit','deactivate','import','export')),
  allowed boolean NOT NULL,
  PRIMARY KEY (tenant_id,master_key,role_code,action)
);

-- Audit commits in the SAME tenant transaction as the mutation, not a second
-- control-plane write which could fail after the data has already committed.
CREATE TABLE IF NOT EXISTS core_master_audit (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  master_key text NOT NULL,
  record_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  action text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}',
  before_value jsonb,
  after_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id)
);
ALTER TABLE core_master_audit ADD COLUMN IF NOT EXISTS changed_fields text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS core_master_audit_record_idx
  ON core_master_audit(tenant_id,master_key,record_id,created_at DESC,id);

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['core_master_action_permissions','core_master_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation') THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)
         WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',target);
    END IF;
  END LOOP;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('014_hrms_master_controls') ON CONFLICT (version) DO NOTHING;
