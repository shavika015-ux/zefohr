-- Choices for the year-to-date import step: which figures are brought in, and what
-- happens when they do not agree with the previous provider's totals. Months are generated.
WITH options(master_key,code,name,description,sort_order) AS (
  VALUES
    ('company-setup:ytd-import:figures','gross','Gross','Gross salary paid so far this tax year',10),
    ('company-setup:ytd-import:figures','tds','TDS','Income tax deducted so far',20),
    ('company-setup:ytd-import:figures','pf','PF','Employee Provident Fund deducted so far',30),
    ('company-setup:ytd-import:figures','esi','ESI','Employee ESI deducted so far',40),
    ('company-setup:ytd-import:figures','pt','PT','Professional Tax deducted so far',50),
    ('company-setup:ytd-import:mismatch_rule','block','Stop the import until totals match',NULL,10),
    ('company-setup:ytd-import:mismatch_rule','warn','Import and show a warning',NULL,20)
)
INSERT INTO core_company_setup_option_masters(master_key,code,name,description,sort_order,is_system)
SELECT master_key,code,name,description,sort_order,true FROM options
ON CONFLICT DO NOTHING;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('058_ytd_import_option_masters') ON CONFLICT (version) DO NOTHING;
