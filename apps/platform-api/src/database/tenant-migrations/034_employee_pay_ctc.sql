-- Store employee-specific CTC encrypted, separately from general employee profile data.
CREATE TABLE IF NOT EXISTS core_employee_pay_ctc (
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  ciphertext bytea NOT NULL,
  nonce bytea NOT NULL CHECK (octet_length(nonce)=12),
  authentication_tag bytea NOT NULL CHECK (octet_length(authentication_tag)=16),
  key_id text NOT NULL CHECK (key_id='hrms-v1'),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,employee_id),
  FOREIGN KEY (tenant_id,employee_id) REFERENCES core_employees(tenant_id,id)
);

ALTER TABLE core_employee_pay_ctc ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_employee_pay_ctc FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON core_employee_pay_ctc;
CREATE POLICY tenant_isolation ON core_employee_pay_ctc
  USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('034_employee_pay_ctc') ON CONFLICT (version) DO NOTHING;
