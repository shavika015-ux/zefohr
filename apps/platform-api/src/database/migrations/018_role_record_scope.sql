-- Whose attendance and leave a manager-type role can see. NULL keeps the default (own team).
ALTER TABLE tenant_roles ADD COLUMN IF NOT EXISTS record_scope text;

DO $role_record_scope$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.tenant_roles'::regclass AND conname='tenant_roles_record_scope_check'
  ) THEN
    ALTER TABLE tenant_roles ADD CONSTRAINT tenant_roles_record_scope_check
      CHECK (record_scope IS NULL OR (record_scope IN ('own','team','all') AND base_role='manager'));
  END IF;
END $role_record_scope$;
