-- Percentage used by pay components calculated as a percentage of gross. NULL means not entered yet.
ALTER TABLE core_pay_components ADD COLUMN IF NOT EXISTS percentage numeric(7,4);

ALTER TABLE core_pay_components DROP CONSTRAINT IF EXISTS core_pay_components_percentage_check;
ALTER TABLE core_pay_components ADD CONSTRAINT core_pay_components_percentage_check
  CHECK (percentage IS NULL OR (calculation_basis='percent_of_gross' AND percentage>0 AND percentage<=100));

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('054_pay_component_percentage') ON CONFLICT (version) DO NOTHING;
