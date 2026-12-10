BEGIN;

ALTER TABLE organisations
  ADD COLUMN IF NOT EXISTS platform_tenant_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS organisations_platform_tenant_id_idx
  ON organisations(platform_tenant_id)
  WHERE platform_tenant_id IS NOT NULL;

COMMIT;
