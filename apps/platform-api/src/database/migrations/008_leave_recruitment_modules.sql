INSERT INTO modules(code,name,depends_on,manifest,is_enabled)
VALUES
  ('leave','Leave',ARRAY['hrms_core']::text[],'{"seeded":true}'::jsonb,true),
  ('recruitment','Recruitment',ARRAY['hrms_core']::text[],'{"seeded":true}'::jsonb,true)
ON CONFLICT(code) DO UPDATE SET
  name=EXCLUDED.name,
  depends_on=EXCLUDED.depends_on,
  manifest=modules.manifest || EXCLUDED.manifest,
  is_enabled=true;

UPDATE permissions
SET module_code='leave'
WHERE code IN (
  'hrms.leave.view',
  'hrms.leave.request',
  'hrms.leave.approve',
  'hrms.leave.manage'
);

UPDATE permissions
SET module_code='recruitment'
WHERE code IN (
  'hrms.recruitment.view',
  'hrms.recruitment.create',
  'hrms.recruitment.edit'
);

INSERT INTO plan_modules(plan_code,module_code)
SELECT plans.code,modules.code
FROM plans
CROSS JOIN modules
WHERE modules.code IN ('leave','recruitment')
ON CONFLICT(plan_code,module_code) DO NOTHING;

WITH newly_enabled AS (
  INSERT INTO tenant_modules(tenant_id,module_code,enabled,enabled_at)
  SELECT tenants.id,modules.code,true,now()
  FROM tenants
  CROSS JOIN modules
  WHERE modules.code IN ('leave','recruitment')
  ON CONFLICT(tenant_id,module_code) DO NOTHING
  RETURNING tenant_id,module_code
)
INSERT INTO audit_log(
  actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value
)
SELECT NULL,tenant_id,'platform.organisation.feature_enabled','tenant_module',module_code,
       jsonb_build_object('enabled',false,'source','leave_recruitment_module_default'),
       jsonb_build_object('enabled',true,'source','leave_recruitment_module_default')
FROM newly_enabled;
