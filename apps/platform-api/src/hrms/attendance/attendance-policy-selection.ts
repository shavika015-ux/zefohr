export type EmployeePolicyScope = {
  employment_type: string;
  grade_id: string | null;
  location_id: string | null;
};

export type ScopedAttendancePolicy = {
  id: string;
  employee_types: string[];
  grade_ids: string[];
  location_ids: string[];
};

export function policySpecificity(policy: ScopedAttendancePolicy) {
  return Number(policy.employee_types.length > 0) +
    Number(policy.grade_ids.length > 0) +
    Number(policy.location_ids.length > 0);
}

function intersects(left: readonly string[], right: readonly string[]) {
  return left.length === 0 || right.length === 0 || left.some((value) => right.includes(value));
}

export function policyScopesOverlap(left: ScopedAttendancePolicy, right: ScopedAttendancePolicy) {
  return intersects(left.employee_types, right.employee_types) &&
    intersects(left.grade_ids, right.grade_ids) &&
    intersects(left.location_ids, right.location_ids);
}

export function isAmbiguousPolicyScope(left: ScopedAttendancePolicy, right: ScopedAttendancePolicy) {
  return policySpecificity(left) === policySpecificity(right) && policyScopesOverlap(left, right);
}

export function selectPolicyForEmployee<T extends ScopedAttendancePolicy>(
  policies: readonly T[],
  employee: EmployeePolicyScope,
) {
  const matches = policies.filter((policy) =>
    (!policy.employee_types.length || policy.employee_types.includes(employee.employment_type)) &&
    (!policy.grade_ids.length || (employee.grade_id !== null && policy.grade_ids.includes(employee.grade_id))) &&
    (!policy.location_ids.length || (employee.location_id !== null && policy.location_ids.includes(employee.location_id)))
  ).sort((left, right) => policySpecificity(right) - policySpecificity(left));
  const best = matches[0];
  if (!best) return { policy: null, ambiguous: false };
  if (matches[1] && policySpecificity(matches[1]) === policySpecificity(best)) {
    return { policy: null, ambiguous: true };
  }
  return { policy: best, ambiguous: false };
}
