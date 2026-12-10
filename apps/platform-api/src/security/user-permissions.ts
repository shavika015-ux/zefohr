export type PermissionAwareUser = {
  permissionCodes?: string[];
  accessProfileAssigned?: boolean;
};

export function hasExplicitPermission(user: PermissionAwareUser, code: string) {
  return user.accessProfileAssigned === true && Boolean(user.permissionCodes?.includes(code));
}

export function hasAnyExplicitPermission(user: PermissionAwareUser, codes: readonly string[]) {
  return codes.some((code) => hasExplicitPermission(user, code));
}

export function hasAnyExplicitHrmsPermission(user: PermissionAwareUser) {
  return user.accessProfileAssigned === true &&
    Boolean(user.permissionCodes?.some((code) => code.startsWith("hrms.")));
}
