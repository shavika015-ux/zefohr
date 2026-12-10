ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_code text;

CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_employee_code_unique_idx
  ON users(tenant_id,upper(employee_code))
  WHERE tenant_id IS NOT NULL AND employee_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS users_employee_code_login_idx
  ON users(upper(employee_code))
  WHERE employee_code IS NOT NULL;
