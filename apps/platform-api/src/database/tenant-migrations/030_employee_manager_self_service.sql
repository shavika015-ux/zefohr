CREATE TABLE IF NOT EXISTS core_employee_tax_declarations (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL,
  financial_year text NOT NULL CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  regime text NOT NULL CHECK (regime IN ('old','new')),
  encrypted_payload bytea NOT NULL,
  encryption_nonce bytea NOT NULL CHECK (octet_length(encryption_nonce)=12),
  encryption_tag bytea NOT NULL CHECK (octet_length(encryption_tag)=16),
  key_id text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','submitted','approved','needs_changes')),
  employee_note text,
  reviewer_note text,
  submitted_by uuid,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,employee_id,financial_year),
  UNIQUE (tenant_id,id,employee_id),
  FOREIGN KEY (tenant_id,employee_id)
    REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS core_employee_tax_declarations_review_idx
  ON core_employee_tax_declarations(tenant_id,status,submitted_at DESC);
CREATE INDEX IF NOT EXISTS core_employee_tax_declarations_employee_idx
  ON core_employee_tax_declarations(tenant_id,employee_id,financial_year DESC);

ALTER TABLE core_employee_documents
  ADD COLUMN IF NOT EXISTS tax_declaration_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='core_employee_documents_tax_declaration_fk'
      AND conrelid='core_employee_documents'::regclass
  ) THEN
    ALTER TABLE core_employee_documents
      ADD CONSTRAINT core_employee_documents_tax_declaration_fk
      FOREIGN KEY (tenant_id,tax_declaration_id,employee_id)
      REFERENCES core_employee_tax_declarations(tenant_id,id,employee_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS core_employee_documents_tax_declaration_idx
  ON core_employee_documents(tenant_id,tax_declaration_id,created_at DESC)
  WHERE tax_declaration_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS core_hrms_notifications (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  recipient_employee_id uuid NOT NULL,
  event_key text NOT NULL,
  category text NOT NULL CHECK (
    category IN ('leave','attendance','payroll','tax_declaration','letter')
  ),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  href text NOT NULL CHECK (href LIKE '/%'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,recipient_employee_id,event_key),
  FOREIGN KEY (tenant_id,recipient_employee_id)
    REFERENCES core_employees(tenant_id,id)
);

CREATE INDEX IF NOT EXISTS core_hrms_notifications_inbox_idx
  ON core_hrms_notifications(tenant_id,recipient_employee_id,created_at DESC);
CREATE INDEX IF NOT EXISTS core_hrms_notifications_unread_idx
  ON core_hrms_notifications(tenant_id,recipient_employee_id,created_at DESC)
  WHERE read_at IS NULL;

WITH tenant_list AS (
  SELECT tenant_id FROM core_legal_entities
  UNION
  SELECT tenant_id FROM core_employees
)
INSERT INTO core_document_types(
  tenant_id,code,name,mandatory,expiry_applicable,applicable_employee_types,
  max_size_mb,allowed_formats,status
)
SELECT tenant_id,'INCREMENT_LETTER','Increment Letter',false,false,'',10,'pdf,jpg,jpeg,png','active'
FROM tenant_list
WHERE NOT EXISTS (
  SELECT 1 FROM core_document_types existing
  WHERE existing.tenant_id=tenant_list.tenant_id
    AND lower(regexp_replace(btrim(existing.name),'\s+',' ','g'))='increment letter'
)
ON CONFLICT (tenant_id,code) DO NOTHING;

INSERT INTO core_document_type_seed_claims(tenant_id,seed_code,record_id)
SELECT tenant_id,code,id FROM core_document_types WHERE code='INCREMENT_LETTER'
ON CONFLICT (tenant_id,seed_code) DO NOTHING;

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'core_employee_tax_declarations',
    'core_hrms_notifications'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname='public' AND tablename=target AND policyname='tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',
        target
      );
    END IF;
  END LOOP;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('030_employee_manager_self_service')
ON CONFLICT (version) DO NOTHING;
