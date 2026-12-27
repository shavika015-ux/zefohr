-- Members limited to chosen locations only reach employees of those locations, plus their own record.
-- TenantDbService sets app.location_ids (comma-separated) and app.user_email for each transaction;
-- an empty app.location_ids means no location limit.
-- A later migration that adds a table with employee_id must add the same location_access policy.
DO $location_access$
DECLARE
  target record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='core_employees' AND policyname='location_access'
  ) THEN
    CREATE POLICY location_access ON core_employees AS RESTRICTIVE
      USING (
        NULLIF(current_setting('app.location_ids',true),'') IS NULL
        OR location_id=ANY(string_to_array(current_setting('app.location_ids',true),',')::uuid[])
        OR lower(work_email)=lower(NULLIF(current_setting('app.user_email',true),''))
      );
  END IF;

  FOR target IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    JOIN pg_attribute e ON e.attrelid=c.oid AND e.attname='employee_id' AND NOT e.attisdropped
    JOIN pg_attribute t ON t.attrelid=c.oid AND t.attname='tenant_id' AND NOT t.attisdropped
    WHERE c.relkind IN ('r','p') AND c.relrowsecurity
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname='public' AND p.tablename=c.relname AND p.policyname='location_access'
      )
  LOOP
    -- The lookup is itself subject to the core_employees policy above.
    EXECUTE format(
      'CREATE POLICY location_access ON %1$I AS RESTRICTIVE USING (
         NULLIF(current_setting(''app.location_ids'',true),'''') IS NULL
         OR EXISTS (
           SELECT 1 FROM core_employees visible
           WHERE visible.tenant_id=%1$I.tenant_id AND visible.id=%1$I.employee_id
         )
       )',
      target.relname
    );
  END LOOP;
END $location_access$;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('053_hrms_location_access')
ON CONFLICT (version) DO NOTHING;
