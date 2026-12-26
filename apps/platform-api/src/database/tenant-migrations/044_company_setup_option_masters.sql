-- Shared, additive catalogue for Company Setup choices. System records are
-- globally readable but cannot be changed through a tenant application role.
CREATE TABLE IF NOT EXISTS core_company_setup_option_masters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,
  master_key text NOT NULL CHECK (master_key ~ '^company-setup:[a-z0-9-]{2,40}:[a-z0-9_-]{1,80}$'),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  CHECK ((is_system AND tenant_id IS NULL) OR (NOT is_system AND tenant_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS core_company_setup_option_identity_idx
  ON core_company_setup_option_masters(master_key,COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'::uuid),code);
CREATE INDEX IF NOT EXISTS core_company_setup_option_lookup_idx
  ON core_company_setup_option_masters(master_key,is_active,sort_order,name);

-- Neutral option labels only. Statutory amounts, rates, thresholds, deadlines,
-- wage zones, and legal-rule defaults are intentionally not seeded here.
WITH options(master_key,code,name,sort_order) AS (VALUES
 ('company-setup:details:entity_type','private_limited','Private Limited',10),
 ('company-setup:details:entity_type','public_limited','Public Limited',20),
 ('company-setup:details:entity_type','llp','LLP',30),
 ('company-setup:details:entity_type','partnership','Partnership',40),
 ('company-setup:details:entity_type','proprietorship','Proprietorship',50),
 ('company-setup:details:entity_type','trust_society','Trust / Society',60),
 ('company-setup:details:industry','information_technology','Information Technology',10),
 ('company-setup:details:industry','manufacturing','Manufacturing',20),
 ('company-setup:details:industry','professional_services','Professional Services',30),
 ('company-setup:details:industry','financial_services','Financial Services',40),
 ('company-setup:details:industry','healthcare','Healthcare',50),
 ('company-setup:details:industry','education','Education',60),
 ('company-setup:details:industry','retail','Retail',70),
 ('company-setup:details:industry','construction','Construction',80),
 ('company-setup:details:industry','hospitality','Hospitality',90),
 ('company-setup:details:industry','logistics','Logistics',100),
 ('company-setup:details:industry','non_profit','Non-profit',110),
 ('company-setup:details:industry','government','Government',120),
 ('company-setup:details:industry','other','Other',130),
 ('company-setup:details:employees','1_10','1–10',10),
 ('company-setup:details:employees','11_50','11–50',20),
 ('company-setup:details:employees','51_200','51–200',30),
 ('company-setup:details:employees','201_500','201–500',40),
 ('company-setup:details:employees','501_1000','501–1,000',50),
 ('company-setup:details:employees','over_1000','More than 1,000',60),
 ('company-setup:details:contract_workers','none','None',10),
 ('company-setup:details:contract_workers','1_20','1–20',20),
 ('company-setup:details:contract_workers','over_20','More than 20',30),
 ('company-setup:details:establishment_type','office_shop','Office / shop',10),
 ('company-setup:details:establishment_type','factory','Factory',20),
 ('company-setup:details:establishment_type','both','Both',30),
 ('company-setup:details:pay_practices','minimum_wages','Workers on minimum wages',10),
 ('company-setup:details:pay_practices','overtime','Overtime pay',20),
 ('company-setup:details:pay_practices','shift_night','Shift / night allowance',30),
 ('company-setup:details:pay_practices','multi_state','Offices in more than one state',40),
 ('company-setup:details:pay_practices','bonus_threshold','Employees within a statutory bonus eligibility range',50),
 ('company-setup:details:pay_practices','international_workers','International workers',60),
 ('company-setup:details:pay_practices','interns','Interns on stipend',70),
 ('company-setup:details:pay_practices','salary_revisions','Mid-year salary revisions',80),
 ('company-setup:details:payroll_history','already_paid','Already paid salaries this year',10),
 ('company-setup:details:payroll_history','first_payroll','First payroll will be on ZefoHR',20),
 ('company-setup:pay-cycle:work_days','sun','SUN',10),
 ('company-setup:pay-cycle:work_days','mon','MON',20),
 ('company-setup:pay-cycle:work_days','tue','TUE',30),
 ('company-setup:pay-cycle:work_days','wed','WED',40),
 ('company-setup:pay-cycle:work_days','thu','THU',50),
 ('company-setup:pay-cycle:work_days','fri','FRI',60),
 ('company-setup:pay-cycle:work_days','sat','SAT',70),
 ('company-setup:tax:deductor_category','company','Company',10),
 ('company-setup:tax:deductor_category','firm','Firm',20),
 ('company-setup:tax:deductor_category','individual','Individual',30),
 ('company-setup:tax:deductor_category','trust','Trust',40),
 ('company-setup:tax:deductor_category','government','Government',50),
 ('company-setup:tax:responsible_address','head_office','Same as head office',10),
 ('company-setup:tax:responsible_address','other_address','Other address',20),
 ('company-setup:tax:default_regime','new_regime','New regime',10),
 ('company-setup:tax:default_regime','old_regime','Old regime',20),
 ('company-setup:tax:tds_spread','evenly_remaining','Evenly over remaining months',10),
 ('company-setup:tax:tds_spread','month_arises','Deduct in the month it arises',20),
 ('company-setup:tax:missing_id_rule','higher_rate','Deduct at higher rate',10),
 ('company-setup:tax:missing_id_rule','block_payroll','Block payroll for the employee',20),
 ('company-setup:pay-cycle:per_day_basis','calendar_days','Calendar days',10),
 ('company-setup:pay-cycle:per_day_basis','fixed_30','Fixed 30 days',20),
 ('company-setup:pay-cycle:per_day_basis','fixed_26','Fixed 26 days',30),
 ('company-setup:pay-cycle:per_day_basis','working_days','Working days',40),
 ('company-setup:pay-cycle:pay_period','monthly','1st – end of month',10),
 ('company-setup:pay-cycle:inputs_lock','20th','20th',10),
 ('company-setup:pay-cycle:inputs_lock','25th','25th',20),
 ('company-setup:pay-cycle:inputs_lock','28th','28th',30),
 ('company-setup:pay-cycle:pay_day','last_working_day','Last working day',10),
 ('company-setup:pay-cycle:pay_day','first_next_month','1st of next month',20),
 ('company-setup:pay-cycle:pay_day','fifth_next_month','5th of next month',30),
 ('company-setup:pay-cycle:pay_day','seventh_next_month','7th of next month',40),
 ('company-setup:pf:establishment_type','non_exempted','Non-exempted',10),
 ('company-setup:pf:establishment_type','exempted_trust','Exempted (own trust)',20),
 ('company-setup:pf:employee_on','actual_wage','Actual PF wage',10),
 ('company-setup:pf:employee_on','wage_ceiling','Capped at wage ceiling',20),
 ('company-setup:pf:employer_on','wage_ceiling','Capped at wage ceiling',10),
 ('company-setup:pf:employer_on','actual_wage','Actual PF wage',20),
 ('company-setup:pf:pf_wage_basis','labour_code','Labour Code wages – Basic + DA + retaining allowance, plus exclusions above 50% of pay',10),
 ('company-setup:pf:pf_wage_basis','component_flags','Only components marked “Counts for PF”',20),
 ('company-setup:esi:applies_to','ten_plus','10+ employees',10),
 ('company-setup:esi:applies_to','twenty_plus','20+ employees',20),
 ('company-setup:esi:applies_to','voluntary','Voluntary',30),
 ('company-setup:pt-lwf:pt_deducted','monthly','Monthly',10),
 ('company-setup:pt-lwf:pt_deducted','half_yearly','Half-yearly',20),
 ('company-setup:pt-lwf:pt_deducted','yearly','Yearly',30),
 ('company-setup:pt-lwf:pt_deducted','not_levied','Not levied',40),
 ('company-setup:pt-lwf:pt_return','monthly','Monthly',10),
 ('company-setup:pt-lwf:pt_return','quarterly','Quarterly',20),
 ('company-setup:pt-lwf:pt_return','yearly','Yearly',30),
 ('company-setup:pt-lwf:lwf_frequency','monthly','Monthly',10),
 ('company-setup:pt-lwf:lwf_frequency','half_yearly','Half-yearly',20),
 ('company-setup:pt-lwf:lwf_frequency','yearly','Yearly',30),
 ('company-setup:pt-lwf:lwf_frequency','not_levied','Not levied',40),
 ('company-setup:pt-lwf:lwf_month','every_month','Every month',10),
 ('company-setup:pt-lwf:lwf_month','june_december','June, December',20),
 ('company-setup:pt-lwf:lwf_month','december','December',30),
 ('company-setup:minimum-wages:zone_from','work_location','Work location',10),
 ('company-setup:minimum-wages:skill_from','employee_skill','Employee''s skill category',10),
 ('company-setup:minimum-wages:skill_from','designation','Designation',20),
 ('company-setup:minimum-wages:skill','unskilled','Unskilled',10),
 ('company-setup:minimum-wages:skill','semi_skilled','Semi-skilled',20),
 ('company-setup:minimum-wages:skill','skilled','Skilled',30),
 ('company-setup:minimum-wages:skill','highly_skilled','Highly skilled',40),
 ('company-setup:minimum-wages:not_covered','managerial','Managerial and supervisory',10),
 ('company-setup:minimum-wages:not_covered','nobody','Nobody is excluded',20),
 ('company-setup:minimum-wages:compare_with','basic_da','Basic + DA (Labour Code wages)',10),
 ('company-setup:minimum-wages:compare_with','gross_exclusions','Gross minus HRA, overtime and bonus',20),
 ('company-setup:minimum-wages:below_rate','top_up','Add a “Minimum wage top-up” line and flag it',10),
 ('company-setup:minimum-wages:below_rate','warn','Warn only',20),
 ('company-setup:minimum-wages:below_rate','block','Block the pay run',30),
 ('company-setup:bonus-gratuity:calculated_on','higher_minimum','Higher of ₹7,000 or minimum wage',10),
 ('company-setup:bonus-gratuity:calculated_on','actual_wages','Actual wages',20),
 ('company-setup:bonus-gratuity:paid','yearly','Yearly',10),
 ('company-setup:bonus-gratuity:paid','monthly','Monthly with salary',20),
 ('company-setup:bonus-gratuity:paid','festival_advance','Festival advance',30),
 ('company-setup:bonus-gratuity:bonus_wages','basic_da','Basic + DA (Labour Code wages)',10),
 ('company-setup:bonus-gratuity:bonus_wages','component_flags','Components marked for bonus',20),
 ('company-setup:bonus-gratuity:gratuity_in_ctc','yes','Yes',10),
 ('company-setup:bonus-gratuity:gratuity_in_ctc','no','No',20),
 ('company-setup:bonus-gratuity:funding','company_funded','Company-funded',10),
 ('company-setup:bonus-gratuity:funding','insurer_managed','Insurer-managed',20),
 ('company-setup:bonus-gratuity:funding','trust','Trust',30),
 ('company-setup:portal:default_regime','new_regime','New regime',10),
 ('company-setup:portal:default_regime','old_regime','Old regime',20),
 ('company-setup:portal:declaration_opens','immediately','Immediately',10),
 ('company-setup:portal:declaration_opens','april_first','From 1 April',20),
 ('company-setup:portal:reminder_every','7_days','7 days',10),
 ('company-setup:portal:reminder_every','14_days','14 days',20),
 ('company-setup:portal:reminder_every','never','Never',30),
 ('company-setup:portal:sections','80c','80C',10),
 ('company-setup:portal:sections','80d','80D',20),
 ('company-setup:portal:sections','hra_rent','HRA and rent',30),
 ('company-setup:portal:sections','home_loan','Home loan interest',40),
 ('company-setup:portal:sections','nps','NPS',50),
 ('company-setup:portal:sections','other_income','Other income',60),
 ('company-setup:ytd-import:source','previous_provider','Previous provider',10),
 ('company-setup:ytd-import:source','spreadsheet','Spreadsheet',20),
 ('company-setup:ytd-import:source','accounting_software','Accounting software',30),
 ('company-setup:employees:add_method','excel','Import from Excel',10),
 ('company-setup:employees:add_method','one_by_one','Add one by one',20),
 ('company-setup:employees:add_method','invite','Invite to self-fill',30)
)
INSERT INTO core_company_setup_option_masters(master_key,code,name,sort_order,is_system)
SELECT master_key,code,name,sort_order,true FROM options
ON CONFLICT DO NOTHING;

UPDATE core_company_setup_option_masters
SET description=CASE code
  WHEN 'minimum_wages' THEN 'Minimum wages'
  WHEN 'overtime' THEN 'Overtime rules'
  WHEN 'shift_night' THEN 'Shift and night allowance'
  WHEN 'multi_state' THEN 'Multi-state PT and LWF'
  WHEN 'bonus_threshold' THEN 'Statutory bonus'
  WHEN 'international_workers' THEN 'International worker PF checks'
  WHEN 'interns' THEN 'Stipend handling'
  WHEN 'salary_revisions' THEN 'Mid-year salary revisions'
  ELSE description END
WHERE master_key='company-setup:details:pay_practices';
UPDATE core_company_setup_option_masters
SET name='Higher of configured bonus amount or minimum wage'
WHERE master_key='company-setup:bonus-gratuity:calculated_on' AND code='higher_minimum';
UPDATE core_company_setup_option_masters
SET description=CASE code
  WHEN 'excel' THEN 'Upload one sheet for everyone.'
  WHEN 'one_by_one' THEN 'Use the Add Employee form for joiners and corrections.'
  WHEN 'invite' THEN 'Employees add their own personal and bank details.'
  ELSE description END
WHERE master_key='company-setup:employees:add_method';

-- Convert only exact legacy labels that now have an unambiguous system master.
-- Unknown values and all unrelated settings remain untouched.
DO $$
DECLARE choice record;
BEGIN
  FOR choice IN
    SELECT s.tenant_id,s.step_key,o.master_key,o.name,o.id,o.code,
           split_part(o.master_key,':',3) AS field
    FROM core_company_setup_settings s
    JOIN core_company_setup_option_masters o
      ON o.is_system AND o.is_active
     AND o.master_key LIKE 'company-setup:'||s.step_key||':%'
    WHERE s.step_key IN ('details','tax','pay-cycle','pf','esi','pt-lwf',
                         'minimum-wages','bonus-gratuity','portal','ytd-import')
  LOOP
    IF jsonb_typeof((SELECT data->choice.field FROM core_company_setup_settings
                     WHERE tenant_id=choice.tenant_id AND step_key=choice.step_key))='string'
       AND ((SELECT data->>choice.field FROM core_company_setup_settings
             WHERE tenant_id=choice.tenant_id AND step_key=choice.step_key)=choice.name
         OR (SELECT data->>choice.field FROM core_company_setup_settings
             WHERE tenant_id=choice.tenant_id AND step_key=choice.step_key)=choice.code) THEN
      UPDATE core_company_setup_settings
      SET data=jsonb_set(data,ARRAY[choice.field],to_jsonb(choice.id::text),false),updated_at=now()
      WHERE tenant_id=choice.tenant_id AND step_key=choice.step_key;
    ELSIF choice.field IN ('pay_practices','sections','work_days')
      AND jsonb_typeof((SELECT data->choice.field FROM core_company_setup_settings
                       WHERE tenant_id=choice.tenant_id AND step_key=choice.step_key))='array' THEN
      UPDATE core_company_setup_settings
      SET data=jsonb_set(data,ARRAY[choice.field],
        (SELECT jsonb_agg(CASE WHEN item.value IN (choice.name,choice.code)
                              THEN to_jsonb(choice.id::text) ELSE to_jsonb(item.value) END)
         FROM jsonb_array_elements_text(data->choice.field) AS item(value)),false),
        updated_at=now()
      WHERE tenant_id=choice.tenant_id AND step_key=choice.step_key;
    END IF;
  END LOOP;
END $$;

ALTER TABLE core_company_setup_option_masters ENABLE ROW LEVEL SECURITY;
ALTER TABLE core_company_setup_option_masters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_setup_option_scope ON core_company_setup_option_masters;
CREATE POLICY company_setup_option_scope ON core_company_setup_option_masters
  USING (tenant_id IS NULL OR tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (
    tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
    AND is_system=false
  );
GRANT SELECT,INSERT,UPDATE ON TABLE core_company_setup_option_masters TO zefohr_trial_app;
REVOKE DELETE ON TABLE core_company_setup_option_masters FROM zefohr_trial_app;

INSERT INTO platform_tenant_schema_migrations(version)
VALUES ('044_company_setup_option_masters') ON CONFLICT (version) DO NOTHING;
