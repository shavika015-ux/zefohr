INSERT INTO modules(code,name,depends_on,manifest)
VALUES
  ('hrms_core','HRMS Core','{}','{"seeded":true}'::jsonb),
  ('attendance','Attendance','{"hrms_core"}','{"seeded":true}'::jsonb),
  ('payroll','Payroll','{"hrms_core","attendance"}','{"seeded":true}'::jsonb)
ON CONFLICT(code) DO NOTHING;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','admin','hr_admin','payroll_admin','manager','employee','platform_admin'));

ALTER TABLE tenant_roles ADD COLUMN IF NOT EXISTS code text;
ALTER TABLE tenant_roles ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS tenant_roles_tenant_code_unique
  ON tenant_roles(tenant_id,code) WHERE code IS NOT NULL;

UPDATE tenant_roles
SET code='super_admin',
    name='Super Admin',
    description='Full organization access for the organization owner.'
WHERE code IS NULL AND is_system=true AND name='Owner';

INSERT INTO permissions(code,module_code,description) VALUES
  ('hrms.employees.view','hrms_core','View employee records'),
  ('hrms.employees.create','hrms_core','Create employee records'),
  ('hrms.employees.edit','hrms_core','Edit employee records'),
  ('hrms.employees.deactivate','hrms_core','Deactivate employee records'),
  ('hrms.employee_details.view','hrms_core','View employee details'),
  ('hrms.employee_details.edit','hrms_core','Edit employee details'),
  ('hrms.documents.view','hrms_core','View employee documents'),
  ('hrms.documents.upload','hrms_core','Upload employee documents'),
  ('hrms.documents.delete','hrms_core','Delete employee documents'),
  ('hrms.onboarding.view','hrms_core','View onboarding'),
  ('hrms.onboarding.manage','hrms_core','Manage onboarding'),
  ('hrms.offboarding.view','hrms_core','View offboarding'),
  ('hrms.offboarding.manage','hrms_core','Manage offboarding'),
  ('hrms.masters.view','hrms_core','View HR masters'),
  ('hrms.masters.create','hrms_core','Create HR masters'),
  ('hrms.masters.edit','hrms_core','Edit HR masters'),
  ('hrms.masters.deactivate','hrms_core','Deactivate HR masters'),
  ('hrms.masters.import','hrms_core','Import HR masters'),
  ('hrms.masters.export','hrms_core','Export HR masters'),
  ('hrms.attendance.view','attendance','View attendance'),
  ('hrms.attendance.record','attendance','Record attendance'),
  ('hrms.attendance.edit','attendance','Edit attendance'),
  ('hrms.attendance.correct','attendance','Request an attendance correction'),
  ('hrms.attendance.approve','attendance','Review attendance corrections'),
  ('hrms.attendance.manage','attendance','Manage schedules and holidays'),
  ('hrms.leave.view','attendance','View leave requests'),
  ('hrms.leave.request','attendance','Create or cancel own leave requests'),
  ('hrms.leave.approve','attendance','Approve team leave requests'),
  ('hrms.leave.manage','attendance','Manage leave types and balances'),
  ('hrms.payroll.view','payroll','View payroll runs'),
  ('hrms.payroll.create','payroll','Create payroll runs'),
  ('hrms.payroll.edit','payroll','Edit payroll entries'),
  ('hrms.payroll.submit','payroll','Submit payroll for review'),
  ('hrms.payroll.approve','payroll','Review payroll runs'),
  ('hrms.payroll.lock','payroll','Lock approved payroll runs'),
  ('hrms.payroll.salary_details','payroll','View sensitive salary details'),
  ('hrms.payroll.self_view','payroll','View own payroll statements'),
  ('hrms.payroll.setup','payroll','Manage payroll setup and salary structures'),
  ('hrms.users.manage','hrms_core','Invite and manage users'),
  ('hrms.roles.manage','hrms_core','Change role permissions')
ON CONFLICT(code) DO NOTHING;

INSERT INTO tenant_roles(tenant_id,name,is_system,code,description)
SELECT t.id,roles.name,true,roles.code,roles.description
FROM tenants t
CROSS JOIN (VALUES
  ('Super Admin','super_admin','Full organization access for the organization owner.'),
  ('HR Admin','hr_admin','Manages employee records and core HR workflows.'),
  ('Payroll Admin','payroll_admin','Prepares payroll and manages salary setup.'),
  ('Manager','manager','Works with assigned team members.'),
  ('Employee','employee','Accesses own HR information and self-service workflows.')
) AS roles(name,code,description)
ON CONFLICT(tenant_id,code) WHERE code IS NOT NULL DO NOTHING;

INSERT INTO tenant_user_roles(tenant_id,user_id,role_id)
SELECT u.tenant_id,u.id,r.id
FROM users u
JOIN tenant_roles r ON r.tenant_id=u.tenant_id
WHERE u.tenant_id IS NOT NULL
  AND r.code=CASE
    WHEN u.role IN ('owner','admin') THEN 'super_admin'
    ELSE u.role
  END
ON CONFLICT(tenant_id,user_id,role_id) DO NOTHING;

WITH role_defaults(code,permission_code) AS (
  VALUES
    ('super_admin','hrms.employees.view'),('super_admin','hrms.employees.create'),
    ('super_admin','hrms.employees.edit'),('super_admin','hrms.employees.deactivate'),
    ('super_admin','hrms.employee_details.view'),('super_admin','hrms.employee_details.edit'),
    ('super_admin','hrms.documents.view'),('super_admin','hrms.documents.upload'),('super_admin','hrms.documents.delete'),
    ('super_admin','hrms.onboarding.view'),('super_admin','hrms.onboarding.manage'),
    ('super_admin','hrms.offboarding.view'),('super_admin','hrms.offboarding.manage'),
    ('super_admin','hrms.masters.view'),('super_admin','hrms.masters.create'),('super_admin','hrms.masters.edit'),
    ('super_admin','hrms.masters.deactivate'),('super_admin','hrms.masters.import'),('super_admin','hrms.masters.export'),
    ('super_admin','hrms.attendance.view'),('super_admin','hrms.attendance.record'),('super_admin','hrms.attendance.edit'),
    ('super_admin','hrms.attendance.correct'),('super_admin','hrms.attendance.approve'),('super_admin','hrms.attendance.manage'),
    ('super_admin','hrms.leave.view'),('super_admin','hrms.leave.request'),
    ('super_admin','hrms.leave.approve'),('super_admin','hrms.leave.manage'),
    ('super_admin','hrms.payroll.view'),('super_admin','hrms.payroll.create'),('super_admin','hrms.payroll.edit'),
    ('super_admin','hrms.payroll.submit'),('super_admin','hrms.payroll.approve'),('super_admin','hrms.payroll.lock'),
    ('super_admin','hrms.payroll.salary_details'),('super_admin','hrms.payroll.self_view'),('super_admin','hrms.payroll.setup'),
    ('super_admin','hrms.users.manage'),('super_admin','hrms.roles.manage'),
    ('hr_admin','hrms.employees.view'),('hr_admin','hrms.employees.create'),('hr_admin','hrms.employees.edit'),
    ('hr_admin','hrms.employees.deactivate'),('hr_admin','hrms.employee_details.view'),('hr_admin','hrms.employee_details.edit'),
    ('hr_admin','hrms.documents.view'),('hr_admin','hrms.documents.upload'),('hr_admin','hrms.documents.delete'),
    ('hr_admin','hrms.onboarding.view'),('hr_admin','hrms.onboarding.manage'),
    ('hr_admin','hrms.offboarding.view'),('hr_admin','hrms.offboarding.manage'),
    ('hr_admin','hrms.masters.view'),('hr_admin','hrms.masters.create'),('hr_admin','hrms.masters.edit'),
    ('hr_admin','hrms.masters.deactivate'),('hr_admin','hrms.masters.import'),('hr_admin','hrms.masters.export'),
    ('hr_admin','hrms.attendance.view'),('hr_admin','hrms.attendance.record'),('hr_admin','hrms.attendance.edit'),
    ('hr_admin','hrms.attendance.correct'),('hr_admin','hrms.attendance.approve'),('hr_admin','hrms.attendance.manage'),
    ('hr_admin','hrms.leave.view'),('hr_admin','hrms.leave.request'),
    ('hr_admin','hrms.leave.approve'),('hr_admin','hrms.leave.manage'),
    ('payroll_admin','hrms.employees.view'),('payroll_admin','hrms.payroll.view'),
    ('payroll_admin','hrms.payroll.create'),('payroll_admin','hrms.payroll.edit'),
    ('payroll_admin','hrms.payroll.submit'),('payroll_admin','hrms.payroll.salary_details'),('payroll_admin','hrms.payroll.setup'),
    ('manager','hrms.attendance.view'),('manager','hrms.attendance.approve'),
    ('manager','hrms.leave.view'),('manager','hrms.leave.approve'),
    ('employee','hrms.employee_details.view'),
    ('employee','hrms.attendance.view'),('employee','hrms.attendance.correct'),
    ('employee','hrms.leave.view'),('employee','hrms.leave.request'),
    ('employee','hrms.onboarding.view'),('employee','hrms.payroll.self_view')
)
INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,d.permission_code
FROM role_defaults d
JOIN tenant_roles r ON r.code=d.code
JOIN permissions p ON p.code=d.permission_code
WHERE r.is_system=true
ON CONFLICT(role_id,permission_code) DO NOTHING;
