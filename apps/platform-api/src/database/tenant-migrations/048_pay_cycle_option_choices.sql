WITH options(master_key,code,name,sort_order) AS (
  VALUES
    ('company-setup:pay-cycle:pay_period','weekly','Weekly',20),
    ('company-setup:pay-cycle:pay_period','biweekly','Bi-weekly',30),
    ('company-setup:pay-cycle:pay_period','semi_monthly','Semi-monthly (1st–15th and 16th–end)',40),
    ('company-setup:pay-cycle:inputs_lock','23rd','23rd',20),
    ('company-setup:pay-cycle:pay_day','third_next_month','3rd of next month',25)
)
INSERT INTO core_company_setup_option_masters(master_key,code,name,sort_order,is_system)
SELECT master_key,code,name,sort_order,true FROM options
ON CONFLICT DO NOTHING;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('048_pay_cycle_option_choices') ON CONFLICT (version) DO NOTHING;
