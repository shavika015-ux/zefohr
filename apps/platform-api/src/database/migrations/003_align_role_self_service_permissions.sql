DELETE FROM role_permissions rp
USING tenant_roles r
WHERE rp.role_id=r.id
  AND r.is_system=true
  AND (
    (r.code='manager' AND rp.permission_code='hrms.employee_details.view')
    OR
    (r.code='employee' AND rp.permission_code IN (
      'hrms.employee_details.edit',
      'hrms.documents.view',
      'hrms.documents.upload'
    ))
  );
