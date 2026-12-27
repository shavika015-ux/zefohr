-- Employees ask for a change of bank account, PAN or address; HR approves before the record changes.
-- The requested values are encrypted and removed once the request is decided or withdrawn.
CREATE TABLE IF NOT EXISTS core_profile_change_requests (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bank','pan','address')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 200),
  encrypted_data text,
  encryption_nonce bytea,
  encryption_tag bytea,
  encryption_key_id text,
  comment text CHECK (comment IS NULL OR char_length(comment) <= 1000),
  requested_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK ((status='pending')=(decided_at IS NULL) AND (decided_at IS NULL)=(decided_by IS NULL)),
  CHECK ((status='pending')=(encrypted_data IS NOT NULL)),
  CHECK (num_nonnulls(encrypted_data,encryption_nonce,encryption_tag,encryption_key_id) IN (0,4))
);
CREATE UNIQUE INDEX IF NOT EXISTS core_profile_change_requests_open_idx
  ON core_profile_change_requests(tenant_id,employee_id,kind) WHERE status='pending';
CREATE INDEX IF NOT EXISTS core_profile_change_requests_status_idx
  ON core_profile_change_requests(tenant_id,status,created_at DESC);

ALTER TABLE core_profile_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_profile_change_requests FORCE ROW LEVEL SECURITY;
DO $policies$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='core_profile_change_requests' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON core_profile_change_requests
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='core_profile_change_requests' AND policyname='location_access') THEN
    CREATE POLICY location_access ON core_profile_change_requests AS RESTRICTIVE USING (
      NULLIF(current_setting('app.location_ids',true),'') IS NULL
      OR EXISTS (
        SELECT 1 FROM core_employees visible
        WHERE visible.tenant_id=core_profile_change_requests.tenant_id
          AND visible.id=core_profile_change_requests.employee_id
      )
    );
  END IF;
END $policies$;

ALTER TABLE core_hrms_notifications DROP CONSTRAINT IF EXISTS core_hrms_notifications_category_check;
ALTER TABLE core_hrms_notifications ADD CONSTRAINT core_hrms_notifications_category_check
  CHECK (category IN ('leave','attendance','payroll','tax_declaration','letter','profile'));

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('057_profile_change_requests') ON CONFLICT (version) DO NOTHING;
