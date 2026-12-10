import type { PoolClient } from "pg";

export type LeaveTypeScope = {
  employee_types: string[];
  grade_ids: string[];
  location_ids: string[];
};

export type LeaveEmployeeScope = {
  employment_type: string;
  grade_id: string | null;
  location_id: string | null;
};

export function leaveTypeAppliesToEmployee(
  scope:LeaveTypeScope|undefined|null,
  employee:LeaveEmployeeScope,
){
  if(!scope)return true;
  return (!scope.employee_types.length||scope.employee_types.includes(employee.employment_type))
    &&(!scope.grade_ids.length||(employee.grade_id!==null&&scope.grade_ids.includes(employee.grade_id)))
    &&(!scope.location_ids.length||(employee.location_id!==null&&scope.location_ids.includes(employee.location_id)));
}

export async function loadLeaveEmployeeScope(
  client:Pick<PoolClient,"query">,
  tenantId:string,
  employeeId:string,
){
  const result=await client.query<LeaveEmployeeScope>(
    `SELECT e.employment_type,d.grade_id,e.location_id
     FROM core_employees e
     LEFT JOIN core_designations d ON d.tenant_id=e.tenant_id AND d.id=e.designation_id
     WHERE e.tenant_id=$1 AND e.id=$2`,
    [tenantId,employeeId],
  );
  return result.rows[0]??null;
}

export async function loadLeaveTypeScope(
  client:Pick<PoolClient,"query">,
  tenantId:string,
  leaveTypeId:string,
){
  const result=await client.query<LeaveTypeScope>(
    `SELECT employee_types,grade_ids,location_ids FROM core_leave_type_scopes
     WHERE tenant_id=$1 AND leave_type_id=$2`,
    [tenantId,leaveTypeId],
  );
  return result.rows[0]??null;
}
