CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS platform_tenant_schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS core_departments (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL,
  parent_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,code),
  FOREIGN KEY (tenant_id,parent_id) REFERENCES core_departments(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS core_designations (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  level text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,name)
);

CREATE TABLE IF NOT EXISTS core_locations (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  city text,
  state text,
  country_code char(2) NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,name)
);

CREATE TABLE IF NOT EXISTS core_employees (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_code text NOT NULL,
  full_name text NOT NULL,
  work_email text,
  phone text,
  employment_type text NOT NULL CHECK (employment_type IN ('full_time','part_time','contractor','intern')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_leave','terminated')),
  hire_date date,
  job_title text,
  department_id uuid,
  designation_id uuid,
  location_id uuid,
  manager_id uuid,
  salary_encrypted text,
  bank_account_encrypted text,
  government_id_encrypted text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,employee_code),
  FOREIGN KEY (tenant_id,department_id) REFERENCES core_departments(tenant_id,id),
  FOREIGN KEY (tenant_id,designation_id) REFERENCES core_designations(tenant_id,id),
  FOREIGN KEY (tenant_id,location_id) REFERENCES core_locations(tenant_id,id),
  FOREIGN KEY (tenant_id,manager_id) REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS core_employees_tenant_status_idx
  ON core_employees(tenant_id,status,employee_code);

CREATE TABLE IF NOT EXISTS core_employment_history (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  change_type text NOT NULL,
  effective_date date NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS core_employment_history_tenant_employee_idx
  ON core_employment_history(tenant_id,employee_id,effective_date DESC);

CREATE TABLE IF NOT EXISTS core_employee_documents (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  object_key text NOT NULL,
  file_name text NOT NULL,
  media_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
  uploaded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id)
);

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'core_departments',
    'core_designations',
    'core_locations',
    'core_employees',
    'core_employment_history',
    'core_employee_documents'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=table_name
        AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        table_name
      );
    END IF;
  END LOOP;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('001_hrms_core')
ON CONFLICT (version) DO NOTHING;
