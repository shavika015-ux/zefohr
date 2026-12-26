ALTER TABLE core_pay_components
  DROP CONSTRAINT IF EXISTS core_pay_components_component_type_check;
ALTER TABLE core_pay_components
  ADD CONSTRAINT core_pay_components_component_type_check
  CHECK (component_type IN ('earning','deduction','employer_contribution','reimbursement'));

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('045_pay_component_reimbursements') ON CONFLICT (version) DO NOTHING;
