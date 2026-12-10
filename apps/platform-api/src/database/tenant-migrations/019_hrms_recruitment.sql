-- Lightweight candidate pipeline under HRMS Core. No external recruitment
-- entitlement is required; access is restricted in the API to HR administrators.
CREATE TABLE IF NOT EXISTS recruitment_candidates (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (length(trim(full_name)) BETWEEN 1 AND 160),
  email text CHECK (email IS NULL OR length(email) <= 254),
  phone text CHECK (phone IS NULL OR length(phone) <= 40),
  position_title text NOT NULL CHECK (length(trim(position_title)) BETWEEN 1 AND 120),
  source text CHECK (source IS NULL OR length(source) <= 100),
  stage text NOT NULL DEFAULT 'applied'
    CHECK (stage IN ('applied','screening','interview','offer','hired','rejected','withdrawn')),
  applied_on date NOT NULL DEFAULT current_date,
  notes text CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id)
);

CREATE INDEX IF NOT EXISTS recruitment_candidates_stage_date_idx
  ON recruitment_candidates(tenant_id,stage,applied_on DESC,id);
CREATE INDEX IF NOT EXISTS recruitment_candidates_name_idx
  ON recruitment_candidates(tenant_id,lower(full_name));

ALTER TABLE recruitment_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruitment_candidates FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='recruitment_candidates'
      AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON recruitment_candidates
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('019_hrms_recruitment') ON CONFLICT (version) DO NOTHING;
