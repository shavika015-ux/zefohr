CREATE TABLE IF NOT EXISTS user_access_profiles (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS user_access_profile_permissions (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, permission_code),
  FOREIGN KEY (tenant_id, user_id)
    REFERENCES user_access_profiles(tenant_id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS user_access_profile_permissions_by_permission
  ON user_access_profile_permissions(tenant_id, permission_code, user_id);

INSERT INTO permissions(code,module_code,description)
VALUES
  ('hrms.recruitment.view','hrms_core','View recruitment candidates'),
  ('hrms.recruitment.create','hrms_core','Create recruitment candidates'),
  ('hrms.recruitment.edit','hrms_core','Edit recruitment candidates')
ON CONFLICT(code) DO UPDATE
SET module_code=EXCLUDED.module_code,description=EXCLUDED.description;

-- Recruitment is part of the existing HRMS module for HR Admins and Super Admins.
INSERT INTO role_permissions(role_id,permission_code)
SELECT r.id,p.code
FROM tenant_roles r
CROSS JOIN permissions p
WHERE r.is_system=true AND r.code IN ('super_admin','hr_admin')
  AND p.code IN ('hrms.recruitment.view','hrms.recruitment.create','hrms.recruitment.edit')
ON CONFLICT(role_id,permission_code) DO NOTHING;

-- Existing non-owner users receive a direct profile for every current HRMS
-- permission except the two owner-only user/role administration permissions.
INSERT INTO user_access_profiles(tenant_id,user_id)
SELECT tenant_id,id
FROM users
WHERE tenant_id IS NOT NULL AND role NOT IN ('owner','platform_admin')
ON CONFLICT(tenant_id,user_id) DO NOTHING;

INSERT INTO user_access_profile_permissions(tenant_id,user_id,permission_code)
SELECT profile.tenant_id,profile.user_id,p.code
FROM user_access_profiles profile
CROSS JOIN permissions p
WHERE p.code LIKE 'hrms.%'
  AND p.code NOT IN ('hrms.users.manage','hrms.roles.manage')
ON CONFLICT(tenant_id,user_id,permission_code) DO NOTHING;
