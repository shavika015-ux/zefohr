-- Let the API-enforced Super Admin override complete a self-submitted payroll run.
DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid='public.payroll_runs'::regclass
      AND c.contype='c'
      AND (
        (
          pg_get_constraintdef(c.oid) ILIKE '%reviewed_by%'
          AND pg_get_constraintdef(c.oid) ILIKE '%submitted_by%'
          AND pg_get_constraintdef(c.oid) ILIKE '%<>%'
        )
        OR
        (
          pg_get_constraintdef(c.oid) ILIKE '%locked_by%'
          AND pg_get_constraintdef(c.oid) ILIKE '%submitted_by%'
          AND pg_get_constraintdef(c.oid) ILIKE '%<>%'
        )
      )
  LOOP
    EXECUTE format('ALTER TABLE public.payroll_runs DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('037_super_admin_payroll_override')
ON CONFLICT (version) DO NOTHING;
