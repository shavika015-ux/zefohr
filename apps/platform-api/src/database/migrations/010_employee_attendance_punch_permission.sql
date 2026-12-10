INSERT INTO permissions(code,module_code,description)
VALUES ('hrms.attendance.punch','attendance','Punch in or out for own attendance')
ON CONFLICT(code) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_code)
SELECT id,'hrms.attendance.punch'
FROM tenant_roles
WHERE is_system=true AND code='employee'
ON CONFLICT(role_id,permission_code) DO NOTHING;
