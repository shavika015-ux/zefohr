ALTER TABLE core_employees
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS middle_name text,
  ADD COLUMN IF NOT EXISTS last_name text,
  ADD COLUMN IF NOT EXISTS religion text,
  ADD COLUMN IF NOT EXISTS marriage_date date,
  ADD COLUMN IF NOT EXISTS country_of_birth text,
  ADD COLUMN IF NOT EXISTS state_of_birth text,
  ADD COLUMN IF NOT EXISTS city_of_birth text,
  ADD COLUMN IF NOT EXISTS identification_mark text,
  ADD COLUMN IF NOT EXISTS extra_activity text,
  ADD COLUMN IF NOT EXISTS blood_group text,
  ADD COLUMN IF NOT EXISTS company_email text,
  ADD COLUMN IF NOT EXISTS pay_group_id uuid,
  ADD COLUMN IF NOT EXISTS tax_location_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='core_employees_pay_group_fk' AND conrelid='core_employees'::regclass) THEN
    ALTER TABLE core_employees ADD CONSTRAINT core_employees_pay_group_fk
      FOREIGN KEY (tenant_id,pay_group_id) REFERENCES core_pay_groups(tenant_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='core_employees_tax_location_fk' AND conrelid='core_employees'::regclass) THEN
    ALTER TABLE core_employees ADD CONSTRAINT core_employees_tax_location_fk
      FOREIGN KEY (tenant_id,tax_location_id) REFERENCES core_locations(tenant_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='core_employees_blood_group_check' AND conrelid='core_employees'::regclass) THEN
    ALTER TABLE core_employees ADD CONSTRAINT core_employees_blood_group_check
      CHECK (blood_group IS NULL OR blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS core_employees_pay_group_idx
  ON core_employees(tenant_id,pay_group_id) WHERE pay_group_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS core_employee_detail_sections (
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  section_key text NOT NULL CHECK (section_key IN (
    'family_details','nominee_details','previous_details','qualification_details','bank_details','pf_tax_location'
  )),
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data)='object'),
  encrypted_data text,
  encryption_nonce bytea,
  encryption_tag bytea,
  encryption_key_id text,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,employee_id,section_key),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id),
  CHECK (
    (section_key IN ('bank_details','pf_tax_location')
      AND encrypted_data IS NOT NULL AND encryption_nonce IS NOT NULL
      AND encryption_tag IS NOT NULL AND encryption_key_id IS NOT NULL
      AND octet_length(encryption_nonce)=12 AND octet_length(encryption_tag)=16)
    OR
    (section_key NOT IN ('bank_details','pf_tax_location')
      AND encrypted_data IS NULL AND encryption_nonce IS NULL
      AND encryption_tag IS NULL AND encryption_key_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS core_employee_detail_sections_tenant_key_idx
  ON core_employee_detail_sections(tenant_id,section_key,updated_at DESC);

ALTER TABLE core_employee_detail_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_employee_detail_sections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_employee_detail_sections;
CREATE POLICY tenant_isolation ON core_employee_detail_sections
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('020_hrms_employee_detail_sections')
ON CONFLICT (version) DO NOTHING;
