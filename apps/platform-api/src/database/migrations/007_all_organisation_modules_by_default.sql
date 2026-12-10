WITH enabled_modules AS (
  INSERT INTO tenant_modules(tenant_id,module_code,enabled,enabled_at)
  SELECT t.id,m.code,true,now()
  FROM tenants t
  CROSS JOIN modules m
  WHERE m.is_enabled=true
  ON CONFLICT(tenant_id,module_code) DO UPDATE
    SET enabled=true,enabled_at=COALESCE(tenant_modules.enabled_at,now())
    WHERE tenant_modules.enabled IS DISTINCT FROM true
  RETURNING tenant_id,module_code
)
INSERT INTO audit_log(
  actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value
)
SELECT NULL,tenant_id,'platform.organisation.feature_enabled','tenant_module',module_code,
       jsonb_build_object('enabled',false,'source','all_organisation_modules_default'),
       jsonb_build_object('enabled',true,'source','all_organisation_modules_default')
FROM enabled_modules;
