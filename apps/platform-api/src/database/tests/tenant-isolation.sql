-- Run as the trial APPLICATION role, not as the database owner.
-- All fixture writes are rolled back by a deliberate caught exception.
DO $test$
DECLARE
  tenant_a constant uuid := 'a0000000-0000-4000-8000-000000000001';
  tenant_b constant uuid := 'b0000000-0000-4000-8000-000000000002';
  dept_a constant uuid := 'a1000000-0000-4000-8000-000000000001';
  dept_b constant uuid := 'b1000000-0000-4000-8000-000000000002';
  employee_a constant uuid := 'a2000000-0000-4000-8000-000000000001';
  employee_b constant uuid := 'b2000000-0000-4000-8000-000000000002';
  attendance_a constant uuid := 'a3000000-0000-4000-8000-000000000001';
  attendance_b constant uuid := 'b3000000-0000-4000-8000-000000000002';
  leave_a constant uuid := 'a4000000-0000-4000-8000-000000000001';
  leave_b constant uuid := 'b4000000-0000-4000-8000-000000000002';
  payroll_a constant uuid := 'a5000000-0000-4000-8000-000000000001';
  payroll_b constant uuid := 'b5000000-0000-4000-8000-000000000002';
  entry_a constant uuid := 'a6000000-0000-4000-8000-000000000001';
  entry_b constant uuid := 'b6000000-0000-4000-8000-000000000002';
  onboarding_a constant uuid := 'a7000000-0000-4000-8000-000000000001';
  onboarding_b constant uuid := 'b7000000-0000-4000-8000-000000000002';
  offboarding_a constant uuid := 'a8000000-0000-4000-8000-000000000001';
  offboarding_b constant uuid := 'b8000000-0000-4000-8000-000000000002';
  offboarding_task_a constant uuid := 'a9000000-0000-4000-8000-000000000001';
  offboarding_task_b constant uuid := 'b9000000-0000-4000-8000-000000000002';
  holiday_a constant uuid := 'aa000000-0000-4000-8000-000000000001';
  holiday_b constant uuid := 'bb000000-0000-4000-8000-000000000002';
  shift_a constant uuid := 'ac000000-0000-4000-8000-000000000001';
  shift_b constant uuid := 'bc000000-0000-4000-8000-000000000002';
  correction_a constant uuid := 'ae000000-0000-4000-8000-000000000001';
  correction_b constant uuid := 'be000000-0000-4000-8000-000000000002';
  leave_type_a constant uuid := 'ad000000-0000-4000-8000-000000000001';
  leave_type_b constant uuid := 'bd000000-0000-4000-8000-000000000002';
  balance_a constant uuid := 'af000000-0000-4000-8000-000000000001';
  balance_b constant uuid := 'bf000000-0000-4000-8000-000000000002';
  leave_event_a constant uuid := 'a1100000-0000-4000-8000-000000000001';
  leave_event_b constant uuid := 'b1100000-0000-4000-8000-000000000002';
  pay_group_a constant uuid := 'a1200000-0000-4000-8000-000000000001';
  pay_group_b constant uuid := 'b1200000-0000-4000-8000-000000000002';
  pay_component_a constant uuid := 'a1300000-0000-4000-8000-000000000001';
  pay_component_b constant uuid := 'b1300000-0000-4000-8000-000000000002';
  pay_period_a constant uuid := 'a1700000-0000-4000-8000-000000000001';
  pay_period_b constant uuid := 'b1700000-0000-4000-8000-000000000002';
  payroll_master_a constant uuid := 'a1800000-0000-4000-8000-000000000001';
  payroll_master_b constant uuid := 'b1800000-0000-4000-8000-000000000002';
  payroll_slab_a constant uuid := 'a1900000-0000-4000-8000-000000000001';
  payroll_slab_b constant uuid := 'b1900000-0000-4000-8000-000000000002';
  employee_details_a constant uuid := 'a1400000-0000-4000-8000-000000000001';
  employee_details_b constant uuid := 'b1400000-0000-4000-8000-000000000002';
  document_type_a constant uuid := 'a1500000-0000-4000-8000-000000000001';
  document_type_b constant uuid := 'b1500000-0000-4000-8000-000000000002';
  document_a constant uuid := 'a1600000-0000-4000-8000-000000000001';
  document_b constant uuid := 'b1600000-0000-4000-8000-000000000002';
  adjustment_a constant uuid := 'a1000000-0000-4000-8000-000000000003';
  adjustment_b constant uuid := 'b1000000-0000-4000-8000-000000000004';
  changed integer;
  blocked boolean;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
     WHERE rolname=current_user AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)
  ) THEN
    RAISE EXCEPTION 'Trial application role has elevated privileges';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relkind IN ('r','p')
        AND (c.relname LIKE 'core_%' OR c.relname LIKE 'attendance_%' OR c.relname LIKE 'leave_%' OR c.relname LIKE 'payroll_%')
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
           OR pg_has_role(current_user,c.relowner,'USAGE'))
  ) THEN
    RAISE EXCEPTION 'Tenant tables must force RLS and application roles must not inherit table ownership';
  END IF;
  IF NOT has_table_privilege(current_user,'public.core_payroll_periods','SELECT')
     OR NOT has_table_privilege(current_user,'public.core_payroll_periods','INSERT')
     OR NOT has_table_privilege(current_user,'public.core_payroll_periods','UPDATE')
     OR has_table_privilege(current_user,'public.core_payroll_periods','DELETE')
     OR NOT has_table_privilege(current_user,'public.core_payroll_configuration_masters','SELECT')
     OR NOT has_table_privilege(current_user,'public.core_payroll_configuration_masters','INSERT')
     OR NOT has_table_privilege(current_user,'public.core_payroll_configuration_masters','UPDATE')
     OR has_table_privilege(current_user,'public.core_payroll_configuration_masters','DELETE')
      OR NOT has_table_privilege(current_user,'public.core_designation_catalogue_entries','SELECT')
      OR NOT has_table_privilege(current_user,'public.core_designation_catalogue_entries','INSERT')
      OR has_table_privilege(current_user,'public.core_designation_catalogue_entries','UPDATE')
      OR has_table_privilege(current_user,'public.core_designation_catalogue_entries','DELETE')
     OR NOT has_table_privilege(current_user,'public.core_payroll_configuration_slabs','DELETE') THEN
     RAISE EXCEPTION 'HRMS master or payroll setup table privileges do not match the application role';
  END IF;

  BEGIN
    PERFORM set_config('app.tenant_id',tenant_a::text,true);
    INSERT INTO core_departments(tenant_id,id,name,code)
      VALUES(tenant_a,dept_a,'Isolation test A','__ISOLATION_A');
    INSERT INTO core_employees(tenant_id,id,employee_code,full_name,employment_type,hire_date,department_id)
      VALUES(tenant_a,employee_a,'__ISOLATION_EMPLOYEE','Isolation fixture','full_time',CURRENT_DATE,dept_a);
    INSERT INTO attendance_records(tenant_id,id,employee_id,work_date,status,created_by,updated_by)
      VALUES(tenant_a,attendance_a,employee_a,CURRENT_DATE,'present',employee_a,employee_a);
    INSERT INTO attendance_correction_requests
      (tenant_id,id,employee_id,work_date,requested_status,reason,submitted_by)
      VALUES(tenant_a,correction_a,employee_a,CURRENT_DATE,'present','Isolation test',employee_a);
    INSERT INTO leave_requests(tenant_id,id,employee_id,leave_type,starts_on,ends_on,reason,submitted_by)
      VALUES(tenant_a,leave_a,employee_a,'annual',CURRENT_DATE+1,CURRENT_DATE+1,'Isolation fixture',employee_a);
    INSERT INTO core_leave_request_events
      (tenant_id,id,leave_request_id,event_type,status,actor_user_id,actor_name)
      VALUES(tenant_a,leave_event_a,leave_a,'submitted','pending',employee_a,'Tenant A');
    INSERT INTO payroll_runs(tenant_id,id,period_start,period_end,created_by)
      VALUES(tenant_a,payroll_a,'2026-11-01','2026-11-30',employee_a);
    INSERT INTO payroll_entries(tenant_id,id,run_id,employee_id,encrypted_compensation,
      encryption_nonce,encryption_tag,key_id,created_by,updated_by)
      VALUES(tenant_a,entry_a,payroll_a,employee_a,decode('00','hex'),
        decode(repeat('00',12),'hex'),decode(repeat('00',16),'hex'),'hrms-v1',employee_a,employee_a);
    INSERT INTO core_onboarding_tasks(tenant_id,id,employee_id,title)
      VALUES(tenant_a,onboarding_a,employee_a,'Isolation fixture A');
    INSERT INTO core_offboarding_cases(tenant_id,id,employee_id,last_working_day,created_by)
      VALUES(tenant_a,offboarding_a,employee_a,CURRENT_DATE+30,employee_a);
    INSERT INTO core_offboarding_tasks(tenant_id,id,offboarding_case_id,employee_id,title)
      VALUES(tenant_a,offboarding_task_a,offboarding_a,employee_a,'Offboarding fixture A');
    INSERT INTO core_work_settings(tenant_id,updated_by)
      VALUES(tenant_a,employee_a);
    INSERT INTO core_holidays(tenant_id,id,holiday_date,name,created_by,updated_by)
      VALUES(tenant_a,holiday_a,'2026-12-25','Isolation holiday A',employee_a,employee_a);
    INSERT INTO core_shifts(tenant_id,id,name,starts_at,ends_at,is_default,created_by,updated_by)
      VALUES(tenant_a,shift_a,'Isolation shift A','09:00','18:00',true,employee_a,employee_a);
    INSERT INTO core_leave_types
      (tenant_id,id,code,name,accrual_mode,accrual_amount,created_by,updated_by)
      VALUES(tenant_a,leave_type_a,'isolation-a','Isolation leave A','monthly',1,employee_a,employee_a);
    INSERT INTO core_employee_leave_balances
      (tenant_id,id,employee_id,leave_type_id,accrual_start_on,created_by,updated_by)
      VALUES(tenant_a,balance_a,employee_a,leave_type_a,CURRENT_DATE,employee_a,employee_a);
    INSERT INTO core_leave_balance_adjustments
      (tenant_id,id,employee_id,leave_type_id,effective_on,amount,reason,created_by)
      VALUES(tenant_a,adjustment_a,employee_a,leave_type_a,CURRENT_DATE,1,'Isolation fixture',employee_a);
    INSERT INTO core_pay_groups(tenant_id,id,code,name,created_by,updated_by)
      VALUES(tenant_a,pay_group_a,'isolation-a','Isolation group A',employee_a,employee_a);
    INSERT INTO core_pay_components
      (tenant_id,id,code,name,component_type,calculation_basis,created_by,updated_by)
      VALUES(tenant_a,pay_component_a,'isolation-a','Isolation component A','earning','manual',employee_a,employee_a);
    INSERT INTO core_payroll_periods
      (tenant_id,id,pay_group_id,period_code,name,period_start,period_end,cutoff_date,created_by,updated_by)
      VALUES(tenant_a,pay_period_a,pay_group_a,'isolation-a','Isolation period A',
        '2026-11-01','2026-11-30','2026-11-25',employee_a,employee_a);
    INSERT INTO core_payroll_configuration_masters
      (tenant_id,id,master_type,code,name,status,created_by,updated_by)
      VALUES(tenant_a,payroll_master_a,'payment_mode','isolation-a','Isolation mode A','draft',employee_a,employee_a);
    INSERT INTO core_payroll_configuration_slabs
      (tenant_id,id,master_id,display_order,range_from,range_to,fixed_amount)
      VALUES(tenant_a,payroll_slab_a,payroll_master_a,1,0,1000,0);
    INSERT INTO core_employee_detail_sections(tenant_id,employee_id,section_key,data,created_by,updated_by)
      VALUES(tenant_a,employee_a,'family_details','{"members":[{"name":"Fixture A"}]}',employee_a,employee_a);
    INSERT INTO core_document_types(tenant_id,id,code,name,status)
      VALUES(tenant_a,document_type_a,'ISOLATION_A','Isolation type A','active');
    INSERT INTO core_document_type_seed_claims(tenant_id,seed_code,record_id)
      VALUES(tenant_a,'ISOLATION_A',document_type_a);
    INSERT INTO core_employee_documents(tenant_id,id,employee_id,document_type_id,object_key,file_name,media_type,byte_size,uploaded_by)
      VALUES(tenant_a,document_a,employee_a,document_type_a,'hrms/isolation/a','a.pdf','application/pdf',8,employee_a);

    PERFORM set_config('app.tenant_id',tenant_b::text,true);
    INSERT INTO core_departments(tenant_id,id,name,code)
      VALUES(tenant_b,dept_b,'Isolation test B','__ISOLATION_B');
    INSERT INTO core_employees(tenant_id,id,employee_code,full_name,employment_type,hire_date,department_id)
      VALUES(tenant_b,employee_b,'__ISOLATION_EMPLOYEE_B','Isolation fixture B','full_time',CURRENT_DATE,dept_b);
    INSERT INTO attendance_records(tenant_id,id,employee_id,work_date,status,created_by,updated_by)
      VALUES(tenant_b,attendance_b,employee_b,CURRENT_DATE,'present',employee_b,employee_b);
    INSERT INTO attendance_correction_requests
      (tenant_id,id,employee_id,work_date,requested_status,reason,submitted_by)
      VALUES(tenant_b,correction_b,employee_b,CURRENT_DATE,'present','Isolation test',employee_b);
    INSERT INTO leave_requests(tenant_id,id,employee_id,leave_type,starts_on,ends_on,reason,submitted_by)
      VALUES(tenant_b,leave_b,employee_b,'annual',CURRENT_DATE+1,CURRENT_DATE+1,'Isolation fixture B',employee_b);
    INSERT INTO core_leave_request_events
      (tenant_id,id,leave_request_id,event_type,status,actor_user_id,actor_name)
      VALUES(tenant_b,leave_event_b,leave_b,'submitted','pending',employee_b,'Tenant B');
    INSERT INTO payroll_runs(tenant_id,id,period_start,period_end,created_by)
      VALUES(tenant_b,payroll_b,'2026-11-01','2026-11-30',employee_b);
    INSERT INTO payroll_entries(tenant_id,id,run_id,employee_id,encrypted_compensation,
      encryption_nonce,encryption_tag,key_id,created_by,updated_by)
      VALUES(tenant_b,entry_b,payroll_b,employee_b,decode('00','hex'),
        decode(repeat('00',12),'hex'),decode(repeat('00',16),'hex'),'hrms-v1',employee_b,employee_b);
    INSERT INTO core_onboarding_tasks(tenant_id,id,employee_id,title)
      VALUES(tenant_b,onboarding_b,employee_b,'Isolation fixture B');
    INSERT INTO core_offboarding_cases(tenant_id,id,employee_id,last_working_day,created_by)
      VALUES(tenant_b,offboarding_b,employee_b,CURRENT_DATE+30,employee_b);
    INSERT INTO core_offboarding_tasks(tenant_id,id,offboarding_case_id,employee_id,title)
      VALUES(tenant_b,offboarding_task_b,offboarding_b,employee_b,'Offboarding fixture B');
    INSERT INTO core_work_settings(tenant_id,updated_by)
      VALUES(tenant_b,employee_b);
    INSERT INTO core_holidays(tenant_id,id,holiday_date,name,created_by,updated_by)
      VALUES(tenant_b,holiday_b,'2026-12-25','Isolation holiday B',employee_b,employee_b);
    INSERT INTO core_shifts(tenant_id,id,name,starts_at,ends_at,is_default,created_by,updated_by)
      VALUES(tenant_b,shift_b,'Isolation shift B','09:00','18:00',true,employee_b,employee_b);
    INSERT INTO core_leave_types
      (tenant_id,id,code,name,accrual_mode,accrual_amount,created_by,updated_by)
      VALUES(tenant_b,leave_type_b,'isolation-b','Isolation leave B','annual',1,employee_b,employee_b);
    INSERT INTO core_employee_leave_balances
      (tenant_id,id,employee_id,leave_type_id,accrual_start_on,created_by,updated_by)
      VALUES(tenant_b,balance_b,employee_b,leave_type_b,CURRENT_DATE,employee_b,employee_b);
    INSERT INTO core_leave_balance_adjustments
      (tenant_id,id,employee_id,leave_type_id,effective_on,amount,reason,created_by)
      VALUES(tenant_b,adjustment_b,employee_b,leave_type_b,CURRENT_DATE,1,'Isolation fixture',employee_b);
    INSERT INTO core_pay_groups(tenant_id,id,code,name,created_by,updated_by)
      VALUES(tenant_b,pay_group_b,'isolation-b','Isolation group B',employee_b,employee_b);
    INSERT INTO core_pay_components
      (tenant_id,id,code,name,component_type,calculation_basis,created_by,updated_by)
      VALUES(tenant_b,pay_component_b,'isolation-b','Isolation component B','deduction','fixed_amount',employee_b,employee_b);
    INSERT INTO core_payroll_periods
      (tenant_id,id,pay_group_id,period_code,name,period_start,period_end,cutoff_date,created_by,updated_by)
      VALUES(tenant_b,pay_period_b,pay_group_b,'isolation-b','Isolation period B',
        '2026-11-01','2026-11-30','2026-11-25',employee_b,employee_b);
    INSERT INTO core_payroll_configuration_masters
      (tenant_id,id,master_type,code,name,status,created_by,updated_by)
      VALUES(tenant_b,payroll_master_b,'payment_mode','isolation-b','Isolation mode B','draft',employee_b,employee_b);
    INSERT INTO core_payroll_configuration_slabs
      (tenant_id,id,master_id,display_order,range_from,range_to,fixed_amount)
      VALUES(tenant_b,payroll_slab_b,payroll_master_b,1,0,1000,0);
    INSERT INTO core_employee_detail_sections(tenant_id,employee_id,section_key,data,created_by,updated_by)
      VALUES(tenant_b,employee_b,'family_details','{"members":[{"name":"Fixture B"}]}',employee_b,employee_b);
    INSERT INTO core_document_types(tenant_id,id,code,name,status)
      VALUES(tenant_b,document_type_b,'ISOLATION_B','Isolation type B','active');
    INSERT INTO core_document_type_seed_claims(tenant_id,seed_code,record_id)
      VALUES(tenant_b,'ISOLATION_B',document_type_b);
    INSERT INTO core_employee_documents(tenant_id,id,employee_id,document_type_id,object_key,file_name,media_type,byte_size,uploaded_by)
      VALUES(tenant_b,document_b,employee_b,document_type_b,'hrms/isolation/b','b.pdf','application/pdf',8,employee_b);

    PERFORM set_config('app.tenant_id','',true);
    IF EXISTS(SELECT 1 FROM core_departments WHERE id IN (dept_a,dept_b))
       OR EXISTS(SELECT 1 FROM core_employees WHERE id IN (employee_a,employee_b))
       OR EXISTS(SELECT 1 FROM attendance_records WHERE id IN (attendance_a,attendance_b))
         OR EXISTS(SELECT 1 FROM attendance_correction_requests WHERE id IN (correction_a,correction_b))
       OR EXISTS(SELECT 1 FROM leave_requests WHERE id IN (leave_a,leave_b))
       OR EXISTS(SELECT 1 FROM payroll_runs WHERE id IN (payroll_a,payroll_b))
        OR EXISTS(SELECT 1 FROM payroll_entries WHERE id IN (entry_a,entry_b))
        OR EXISTS(SELECT 1 FROM core_onboarding_tasks WHERE id IN (onboarding_a,onboarding_b))
        OR EXISTS(SELECT 1 FROM core_offboarding_cases WHERE id IN (offboarding_a,offboarding_b))
         OR EXISTS(SELECT 1 FROM core_offboarding_tasks WHERE id IN (offboarding_task_a,offboarding_task_b))
         OR EXISTS(SELECT 1 FROM core_work_settings WHERE tenant_id IN (tenant_a,tenant_b))
         OR EXISTS(SELECT 1 FROM core_holidays WHERE id IN (holiday_a,holiday_b))
          OR EXISTS(SELECT 1 FROM core_shifts WHERE id IN (shift_a,shift_b))
          OR EXISTS(SELECT 1 FROM core_leave_types WHERE id IN (leave_type_a,leave_type_b))
          OR EXISTS(SELECT 1 FROM core_employee_leave_balances WHERE id IN (balance_a,balance_b))
           OR EXISTS(SELECT 1 FROM core_leave_balance_adjustments WHERE id IN (adjustment_a,adjustment_b))
           OR EXISTS(SELECT 1 FROM core_leave_request_events WHERE id IN (leave_event_a,leave_event_b))
           OR EXISTS(SELECT 1 FROM core_pay_groups WHERE id IN (pay_group_a,pay_group_b))
            OR EXISTS(SELECT 1 FROM core_pay_components WHERE id IN (pay_component_a,pay_component_b))
             OR EXISTS(SELECT 1 FROM core_employee_detail_sections WHERE employee_id IN (employee_a,employee_b))
             OR EXISTS(SELECT 1 FROM core_document_types WHERE id IN (document_type_a,document_type_b))
             OR EXISTS(SELECT 1 FROM core_document_type_seed_claims WHERE record_id IN (document_type_a,document_type_b))
              OR EXISTS(SELECT 1 FROM core_employee_documents WHERE id IN (document_a,document_b))
              OR EXISTS(SELECT 1 FROM core_payroll_periods WHERE id IN (pay_period_a,pay_period_b))
              OR EXISTS(SELECT 1 FROM core_payroll_configuration_masters WHERE id IN (payroll_master_a,payroll_master_b))
              OR EXISTS(SELECT 1 FROM core_payroll_configuration_slabs WHERE id IN (payroll_slab_a,payroll_slab_b)) THEN
      RAISE EXCEPTION 'Rows leaked without tenant context';
    END IF;
    blocked := false;
    BEGIN
      INSERT INTO core_departments(tenant_id,name,code)
        VALUES(tenant_b,'Must be blocked','__BLOCKED_WITHOUT_CONTEXT');
    EXCEPTION WHEN insufficient_privilege THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Insert without context was allowed'; END IF;
    blocked := false;
    BEGIN
      INSERT INTO core_employee_detail_sections(tenant_id,employee_id,section_key,data,created_by,updated_by)
        VALUES(tenant_b,employee_b,'family_details','{}',employee_b,employee_b);
    EXCEPTION WHEN insufficient_privilege THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Employee details insert without context was allowed'; END IF;

    PERFORM set_config('app.tenant_id',tenant_a::text,true);
    IF (SELECT count(*) FROM core_departments WHERE id=dept_a) <> 1
       OR EXISTS(SELECT 1 FROM core_departments WHERE id=dept_b) THEN
      RAISE EXCEPTION 'Tenant A read isolation failed';
    END IF;
    IF (SELECT count(*) FROM core_document_types WHERE id=document_type_a) <> 1
       OR EXISTS(SELECT 1 FROM core_document_types WHERE id=document_type_b)
       OR (SELECT count(*) FROM core_document_type_seed_claims WHERE record_id=document_type_a) <> 1
       OR EXISTS(SELECT 1 FROM core_document_type_seed_claims WHERE record_id=document_type_b)
       OR (SELECT count(*) FROM core_employee_documents WHERE id=document_a) <> 1
       OR EXISTS(SELECT 1 FROM core_employee_documents WHERE id=document_b) THEN
      RAISE EXCEPTION 'Tenant document type or upload isolation failed';
    END IF;
    IF (SELECT count(*) FROM attendance_records WHERE id=attendance_a) <> 1
       OR EXISTS(SELECT 1 FROM attendance_records WHERE id=attendance_b)
        OR (SELECT count(*) FROM attendance_correction_requests WHERE id=correction_a) <> 1
        OR EXISTS(SELECT 1 FROM attendance_correction_requests WHERE id=correction_b)
       OR (SELECT count(*) FROM leave_requests WHERE id=leave_a) <> 1
       OR EXISTS(SELECT 1 FROM leave_requests WHERE id=leave_b)
       OR (SELECT count(*) FROM payroll_runs WHERE id=payroll_a) <> 1
       OR EXISTS(SELECT 1 FROM payroll_runs WHERE id=payroll_b)
       OR (SELECT count(*) FROM payroll_entries WHERE id=entry_a) <> 1
        OR EXISTS(SELECT 1 FROM payroll_entries WHERE id=entry_b)
        OR (SELECT count(*) FROM core_onboarding_tasks WHERE id=onboarding_a) <> 1
        OR EXISTS(SELECT 1 FROM core_onboarding_tasks WHERE id=onboarding_b)
        OR (SELECT count(*) FROM core_offboarding_cases WHERE id=offboarding_a) <> 1
        OR EXISTS(SELECT 1 FROM core_offboarding_cases WHERE id=offboarding_b)
        OR (SELECT count(*) FROM core_offboarding_tasks WHERE id=offboarding_task_a) <> 1
         OR EXISTS(SELECT 1 FROM core_offboarding_tasks WHERE id=offboarding_task_b)
         OR (SELECT count(*) FROM core_work_settings WHERE tenant_id=tenant_a) <> 1
         OR EXISTS(SELECT 1 FROM core_work_settings WHERE tenant_id=tenant_b)
         OR (SELECT count(*) FROM core_holidays WHERE id=holiday_a) <> 1
         OR EXISTS(SELECT 1 FROM core_holidays WHERE id=holiday_b)
         OR (SELECT count(*) FROM core_shifts WHERE id=shift_a) <> 1
          OR EXISTS(SELECT 1 FROM core_shifts WHERE id=shift_b)
          OR (SELECT count(*) FROM core_leave_types WHERE id=leave_type_a) <> 1
          OR EXISTS(SELECT 1 FROM core_leave_types WHERE id=leave_type_b)
          OR (SELECT count(*) FROM core_employee_leave_balances WHERE id=balance_a) <> 1
          OR EXISTS(SELECT 1 FROM core_employee_leave_balances WHERE id=balance_b)
          OR (SELECT count(*) FROM core_leave_balance_adjustments WHERE id=adjustment_a) <> 1
           OR EXISTS(SELECT 1 FROM core_leave_balance_adjustments WHERE id=adjustment_b)
           OR (SELECT count(*) FROM core_leave_request_events WHERE id=leave_event_a) <> 1
           OR EXISTS(SELECT 1 FROM core_leave_request_events WHERE id=leave_event_b)
           OR (SELECT count(*) FROM core_pay_groups WHERE id=pay_group_a) <> 1
           OR EXISTS(SELECT 1 FROM core_pay_groups WHERE id=pay_group_b)
           OR (SELECT count(*) FROM core_pay_components WHERE id=pay_component_a) <> 1
            OR EXISTS(SELECT 1 FROM core_pay_components WHERE id=pay_component_b)
            OR (SELECT count(*) FROM core_payroll_periods WHERE id=pay_period_a) <> 1
            OR EXISTS(SELECT 1 FROM core_payroll_periods WHERE id=pay_period_b)
            OR (SELECT count(*) FROM core_payroll_configuration_masters WHERE id=payroll_master_a) <> 1
            OR EXISTS(SELECT 1 FROM core_payroll_configuration_masters WHERE id=payroll_master_b)
            OR (SELECT count(*) FROM core_payroll_configuration_slabs WHERE id=payroll_slab_a) <> 1
            OR EXISTS(SELECT 1 FROM core_payroll_configuration_slabs WHERE id=payroll_slab_b)
            OR (SELECT count(*) FROM core_employee_detail_sections WHERE employee_id=employee_a) <> 1
            OR EXISTS(SELECT 1 FROM core_employee_detail_sections WHERE employee_id=employee_b) THEN
      RAISE EXCEPTION 'Tenant data read isolation failed';
    END IF;
    blocked := false;
    BEGIN
      UPDATE core_leave_request_events SET note='Must not change' WHERE id=leave_event_a;
    EXCEPTION WHEN insufficient_privilege THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Leave workflow history was mutable'; END IF;
    blocked := false;
    BEGIN
      DELETE FROM core_leave_request_events WHERE id=leave_event_a;
    EXCEPTION WHEN insufficient_privilege THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Leave workflow history was deletable'; END IF;
    blocked := false;
    BEGIN
      INSERT INTO core_departments(tenant_id,name,code)
        VALUES(tenant_b,'Must be blocked','__BLOCKED_CROSS_TENANT');
    EXCEPTION WHEN insufficient_privilege THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Cross-tenant insert was allowed'; END IF;
    UPDATE core_employee_detail_sections
       SET data='{"members":[{"name":"Must not change"}]}'
     WHERE tenant_id=tenant_b AND employee_id=employee_b AND section_key='family_details';
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant employee detail update was allowed'; END IF;
    blocked := false;
    BEGIN
      DELETE FROM core_employee_detail_sections
       WHERE tenant_id=tenant_a AND employee_id=employee_a AND section_key='family_details';
    EXCEPTION WHEN insufficient_privilege THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Employee detail sections were deletable'; END IF;

    UPDATE core_departments SET name='Must not change' WHERE id=dept_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant update was allowed'; END IF;
    DELETE FROM core_departments WHERE id=dept_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant delete was allowed'; END IF;
    UPDATE payroll_runs SET decision_note='Must not change' WHERE id=payroll_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant payroll update was allowed'; END IF;
    DELETE FROM payroll_entries WHERE id=entry_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant payroll delete was allowed'; END IF;
    UPDATE core_offboarding_cases SET status='cancelled' WHERE id=offboarding_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant offboarding update was allowed'; END IF;
    DELETE FROM core_offboarding_tasks WHERE id=offboarding_task_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant offboarding delete was allowed'; END IF;
    UPDATE core_work_settings SET timezone='UTC' WHERE tenant_id=tenant_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant work settings update was allowed'; END IF;
    UPDATE core_holidays SET name='Must not change' WHERE id=holiday_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant holiday update was allowed'; END IF;
    DELETE FROM core_shifts WHERE id=shift_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant shift delete was allowed'; END IF;
    UPDATE core_leave_types SET name='Must not change' WHERE id=leave_type_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant leave type update was allowed'; END IF;
    UPDATE core_pay_groups SET name='Must not change' WHERE id=pay_group_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant pay group update was allowed'; END IF;
    DELETE FROM core_pay_components WHERE id=pay_component_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant pay component delete was allowed'; END IF;
    UPDATE core_payroll_periods SET name='Must not change' WHERE id=pay_period_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant payroll period update was allowed'; END IF;
    UPDATE core_payroll_configuration_masters SET name='Must not change' WHERE id=payroll_master_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant Payroll master update was allowed'; END IF;
    UPDATE core_payroll_configuration_slabs SET fixed_amount=1 WHERE id=payroll_slab_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant Payroll slab update was allowed'; END IF;
    UPDATE core_employee_leave_balances SET opening_balance=99 WHERE id=balance_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant leave balance update was allowed'; END IF;
    DELETE FROM core_leave_balance_adjustments WHERE id=adjustment_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant leave adjustment delete was allowed'; END IF;
    UPDATE attendance_correction_requests SET decision_note='Must not change' WHERE id=correction_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant attendance correction update was allowed'; END IF;
    DELETE FROM attendance_correction_requests WHERE id=correction_b;
    GET DIAGNOSTICS changed=ROW_COUNT;
    IF changed <> 0 THEN RAISE EXCEPTION 'Cross-tenant attendance correction delete was allowed'; END IF;

    blocked := false;
    BEGIN
      UPDATE core_employees SET department_id=dept_b WHERE id=employee_a;
    EXCEPTION WHEN foreign_key_violation THEN
      blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Cross-tenant employee relationship was allowed'; END IF;

    PERFORM set_config('app.tenant_id',tenant_b::text,true);
    IF EXISTS(SELECT 1 FROM core_employees WHERE id=employee_a)
       OR EXISTS(SELECT 1 FROM core_departments WHERE id=dept_a)
       OR EXISTS(SELECT 1 FROM attendance_records WHERE id=attendance_a)
          OR EXISTS(SELECT 1 FROM attendance_correction_requests WHERE id=correction_a)
       OR EXISTS(SELECT 1 FROM leave_requests WHERE id=leave_a)
       OR EXISTS(SELECT 1 FROM payroll_runs WHERE id=payroll_a)
       OR EXISTS(SELECT 1 FROM payroll_entries WHERE id=entry_a)
        OR EXISTS(SELECT 1 FROM core_onboarding_tasks WHERE id=onboarding_a)
         OR EXISTS(SELECT 1 FROM core_offboarding_cases WHERE id=offboarding_a)
         OR EXISTS(SELECT 1 FROM core_offboarding_tasks WHERE id=offboarding_task_a)
          OR EXISTS(SELECT 1 FROM core_work_settings WHERE tenant_id=tenant_a)
          OR EXISTS(SELECT 1 FROM core_holidays WHERE id=holiday_a)
          OR EXISTS(SELECT 1 FROM core_shifts WHERE id=shift_a)
          OR EXISTS(SELECT 1 FROM core_leave_types WHERE id=leave_type_a)
          OR EXISTS(SELECT 1 FROM core_employee_leave_balances WHERE id=balance_a)
           OR EXISTS(SELECT 1 FROM core_leave_balance_adjustments WHERE id=adjustment_a)
           OR EXISTS(SELECT 1 FROM core_leave_request_events WHERE id=leave_event_a)
           OR EXISTS(SELECT 1 FROM core_pay_groups WHERE id=pay_group_a)
           OR EXISTS(SELECT 1 FROM core_pay_components WHERE id=pay_component_a)
            OR EXISTS(SELECT 1 FROM core_payroll_periods WHERE id=pay_period_a)
            OR (SELECT count(*) FROM core_payroll_periods WHERE id=pay_period_b) <> 1
            OR EXISTS(SELECT 1 FROM core_payroll_configuration_masters WHERE id=payroll_master_a)
            OR (SELECT count(*) FROM core_payroll_configuration_masters WHERE id=payroll_master_b) <> 1
            OR EXISTS(SELECT 1 FROM core_payroll_configuration_slabs WHERE id=payroll_slab_a)
            OR (SELECT count(*) FROM core_payroll_configuration_slabs WHERE id=payroll_slab_b) <> 1
            OR EXISTS(SELECT 1 FROM core_employee_detail_sections WHERE employee_id=employee_a)
            OR (SELECT count(*) FROM core_employee_detail_sections WHERE employee_id=employee_b) <> 1
       OR (SELECT name FROM core_departments WHERE id=dept_b) IS DISTINCT FROM 'Isolation test B' THEN
      RAISE EXCEPTION 'Tenant B isolation or original data check failed';
    END IF;

    -- Raising inside this subtransaction removes fixtures and tenant context.
    RAISE EXCEPTION USING ERRCODE='ZHR01',MESSAGE='Rollback successful isolation fixtures';
  EXCEPTION WHEN SQLSTATE 'ZHR01' THEN
    NULL;
  END;
END $test$;
