UPDATE plans
SET description='A 14-day trial with all current HRMS modules for up to 20 employees.',
    limits=COALESCE(limits,'{}'::jsonb) || '{"user_limit":null,"employee_limit":20}'::jsonb,
    updated_at=now()
WHERE code='trial';

INSERT INTO plan_modules(plan_code,module_code)
SELECT 'trial','payroll'
WHERE EXISTS (SELECT 1 FROM plans WHERE code='trial')
ON CONFLICT DO NOTHING;

INSERT INTO tenant_modules(tenant_id,module_code,enabled,enabled_at)
SELECT s.tenant_id,'payroll',true,now()
FROM subscriptions s
WHERE s.plan_code='trial' AND s.status='trial'
ON CONFLICT(tenant_id,module_code)
DO UPDATE SET enabled=true,enabled_at=COALESCE(tenant_modules.enabled_at,now());
