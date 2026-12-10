ALTER TABLE tenant_roles
  ADD COLUMN IF NOT EXISTS base_role text;

UPDATE tenant_roles
SET base_role = CASE code
  WHEN 'super_admin' THEN 'owner'
  WHEN 'hr_admin' THEN 'hr_admin'
  WHEN 'payroll_admin' THEN 'payroll_admin'
  WHEN 'manager' THEN 'manager'
  WHEN 'employee' THEN 'employee'
  ELSE 'employee'
END
WHERE base_role IS NULL;

ALTER TABLE tenant_roles
  ALTER COLUMN base_role SET DEFAULT 'employee',
  ALTER COLUMN base_role SET NOT NULL;

ALTER TABLE tenant_roles
  DROP CONSTRAINT IF EXISTS tenant_roles_base_role_check;

ALTER TABLE tenant_roles
  ADD CONSTRAINT tenant_roles_base_role_check
  CHECK (base_role IN ('owner','hr_admin','payroll_admin','manager','employee'));
