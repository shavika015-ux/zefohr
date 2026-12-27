-- Minimum wages are notified by skill, so each employee points at the same skill list the rates use.
ALTER TABLE core_employees
  ADD COLUMN IF NOT EXISTS skill_option_id uuid REFERENCES core_company_setup_option_masters(id);

CREATE INDEX IF NOT EXISTS core_employees_skill_idx
  ON core_employees(tenant_id,skill_option_id) WHERE skill_option_id IS NOT NULL;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('056_employee_skill_category') ON CONFLICT (version) DO NOTHING;
