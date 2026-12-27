export type PermissionAwareUser = {
  permissionCodes?: string[];
  accessProfileAssigned?: boolean;
};

/** Whose attendance and leave records a member can see. */
export type RecordScope = "own" | "team" | "all";

/** Only manager-type roles have a choice; every other role has a fixed scope. */
export function recordScopeForRole(baseRole: string, saved?: string | null): RecordScope {
  if (baseRole === "employee") return "own";
  if (baseRole !== "manager") return "all";
  return saved === "own" || saved === "all" ? saved : "team";
}

/** A manager whose role was opened up to everyone at their allowed locations. */
export function managerSeesEveryone(user: { role?: string; recordScope?: RecordScope }) {
  return user.role === "manager" && user.recordScope === "all";
}

export function hasExplicitPermission(user: PermissionAwareUser, code: string) {
  return user.accessProfileAssigned === true && Boolean(user.permissionCodes?.includes(code));
}

export function hasAnyExplicitPermission(user: PermissionAwareUser, codes: readonly string[]) {
  return codes.some((code) => hasExplicitPermission(user, code));
}

/**
 * For records that belong to the signed-in person only. Any active role that
 * grants one of the permissions is enough; no custom access profile is needed.
 */
export function hasOwnRecordPermission(user: PermissionAwareUser, codes: readonly string[]) {
  return codes.some((code) => user.permissionCodes?.includes(code));
}

export function hasAnyExplicitHrmsPermission(user: PermissionAwareUser) {
  return user.accessProfileAssigned === true &&
    Boolean(user.permissionCodes?.some((code) => code.startsWith("hrms.")));
}
