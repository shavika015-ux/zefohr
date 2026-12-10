-- Tenant-owned document-type catalogue and link to uploaded employee files.
CREATE TABLE IF NOT EXISTS core_document_types (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  description text CHECK (length(description)<=2000),
  mandatory boolean NOT NULL DEFAULT false,
  expiry_applicable boolean NOT NULL DEFAULT false,
  applicable_employee_types text NOT NULL DEFAULT '' CHECK (length(applicable_employee_types)<=200),
  max_size_mb integer NOT NULL DEFAULT 10 CHECK (max_size_mb BETWEEN 1 AND 10),
  allowed_formats text NOT NULL DEFAULT 'pdf,jpg,jpeg,png' CHECK (length(allowed_formats) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','inactive')),
  is_active boolean GENERATED ALWAYS AS (status='active') STORED,
  effective_from date,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_to>=effective_from)
);

CREATE UNIQUE INDEX IF NOT EXISTS core_document_types_name_unique
  ON core_document_types(tenant_id,lower(regexp_replace(btrim(name),'\s+',' ','g')));

ALTER TABLE core_document_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_document_types FORCE ROW LEVEL SECURITY;
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='core_document_types' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_document_types
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $policy$;

-- Populate the standard reference types for tenants already using the HR schema.
-- No mandatory/expiry policy is inferred from a document name.
WITH tenant_list AS (
  SELECT tenant_id FROM core_legal_entities
  UNION
  SELECT tenant_id FROM core_employees
), defaults(code,name) AS (
  VALUES
    ('AADHAAR','Aadhaar'),('PAN','PAN'),('PASSPORT','Passport'),
    ('DRIVING_LICENCE','Driving Licence'),('VOTER_ID','Voter ID'),('UAN','UAN'),
    ('BANK_PASSBOOK','Bank Passbook'),('CANCELLED_CHEQUE','Cancelled Cheque'),
    ('DEGREE_CERTIFICATE','Degree Certificate'),('EXPERIENCE_LETTER','Experience Letter'),
    ('RELIEVING_LETTER','Relieving Letter'),('OFFER_LETTER','Offer Letter'),
    ('ADDRESS_PROOF','Address Proof'),('PHOTO','Photo'),('POLICE_VERIFICATION','Police Verification'),
    ('FORM_16','Form 16'),('MEDICAL_FITNESS','Medical Fitness')
)
INSERT INTO core_document_types(
  tenant_id,code,name,mandatory,expiry_applicable,applicable_employee_types,
  max_size_mb,allowed_formats,status
)
SELECT tenants.tenant_id,defaults.code,defaults.name,false,false,'',10,'pdf,jpg,jpeg,png','active'
FROM tenant_list AS tenants CROSS JOIN defaults
ON CONFLICT (tenant_id,code) DO NOTHING;

CREATE TABLE IF NOT EXISTS core_document_type_seed_claims (
  tenant_id uuid NOT NULL,
  seed_code text NOT NULL,
  record_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,seed_code),
  FOREIGN KEY (tenant_id,record_id) REFERENCES core_document_types(tenant_id,id)
);
ALTER TABLE core_document_type_seed_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_document_type_seed_claims FORCE ROW LEVEL SECURITY;
DO $claim_policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='core_document_type_seed_claims' AND policyname='tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON core_document_type_seed_claims
      USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
      WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
  END IF;
END $claim_policy$;

INSERT INTO core_document_type_seed_claims(tenant_id,seed_code,record_id)
SELECT tenant_id,code,id FROM core_document_types
WHERE code IN (
  'AADHAAR','PAN','PASSPORT','DRIVING_LICENCE','VOTER_ID','UAN','BANK_PASSBOOK',
  'CANCELLED_CHEQUE','DEGREE_CERTIFICATE','EXPERIENCE_LETTER','RELIEVING_LETTER',
  'OFFER_LETTER','ADDRESS_PROOF','PHOTO','POLICE_VERIFICATION','FORM_16','MEDICAL_FITNESS'
)
ON CONFLICT (tenant_id,seed_code) DO NOTHING;

ALTER TABLE core_employee_documents
  ADD COLUMN IF NOT EXISTS document_type_id uuid;
DO $document_type_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='core_employee_documents_document_type_fk'
      AND conrelid='core_employee_documents'::regclass
  ) THEN
    ALTER TABLE core_employee_documents
      ADD CONSTRAINT core_employee_documents_document_type_fk
      FOREIGN KEY (tenant_id,document_type_id) REFERENCES core_document_types(tenant_id,id);
  END IF;
END $document_type_fk$;
CREATE INDEX IF NOT EXISTS core_employee_documents_document_type_idx
  ON core_employee_documents(tenant_id,document_type_id)
  WHERE document_type_id IS NOT NULL;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('021_hrms_document_types')
ON CONFLICT (version) DO NOTHING;
