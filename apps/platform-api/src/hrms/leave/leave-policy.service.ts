import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import type {
  LeaveBalanceAdjustmentInput,
  LeaveBalanceListQuery,
  LeaveBalanceSetupInput,
  LeaveTypeCreateInput,
  LeaveTypeUpdateInput,
} from "./leave.schema.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";
import { leaveTypeAppliesToEmployee,loadLeaveEmployeeScope } from "./leave-policy-scope.js";

const hrRoles = new Set(["owner","admin","hr_admin"]);

type AccrualMode = "none" | "manual" | "monthly" | "annual";

function calendarStep(start: Date, count: number, mode: AccrualMode) {
  const year = start.getUTCFullYear() + (mode === "annual" ? count : 0);
  const month = start.getUTCMonth() + (mode === "monthly" ? count : 0);
  const targetFirst = new Date(Date.UTC(year,month,1));
  const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(),targetFirst.getUTCMonth()+1,0)).getUTCDate();
  return new Date(Date.UTC(targetFirst.getUTCFullYear(),targetFirst.getUTCMonth(),Math.min(start.getUTCDate(),lastDay)));
}

export function calculateAccruedLeaveDays(
  startOn: string,
  asOf: string,
  mode: AccrualMode,
  amountPerInterval: number,
  proratePartial: boolean,
) {
  if(mode==="none"||mode==="manual")return 0;
  const start = new Date(`${startOn.slice(0,10)}T00:00:00Z`);
  const end = new Date(`${asOf.slice(0,10)}T00:00:00Z`);
  if (end <= start) return 0;
  let completed = mode === "monthly"
    ? (end.getUTCFullYear()-start.getUTCFullYear())*12 + end.getUTCMonth()-start.getUTCMonth()
    : end.getUTCFullYear()-start.getUTCFullYear();
  while (completed > 0 && calendarStep(start,completed,mode) > end) completed -= 1;
  let total = completed * amountPerInterval;
  if (proratePartial) {
    const currentStart = calendarStep(start,completed,mode);
    const nextStart = calendarStep(start,completed+1,mode);
    const intervalDays = nextStart.getTime()-currentStart.getTime();
    total += ((end.getTime()-currentStart.getTime())/intervalDays)*amountPerInterval;
  }
  return Math.round(total*100)/100;
}

@Injectable()
export class LeavePolicyService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  listTypes(user: CoreUser,employeeId?:string) {
    const tenantId = this.requireHr(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const scopeReady=await this.scopeSchemaReady(client);
      const result = await client.query(scopeReady
        ?`SELECT t.id,t.code,t.name,t.description,t.accrual_mode,t.accrual_amount,
                prorate_partial_periods,carry_forward_limit,carry_forward_expiry_months,
                encashment_timing,encashment_limit,encashment_basis,t.archived_at,t.created_at,t.updated_at,
                COALESCE(s.employee_types,ARRAY[]::text[]) AS employee_types,
                COALESCE(s.grade_ids,ARRAY[]::uuid[]) AS grade_ids,
                COALESCE(s.location_ids,ARRAY[]::uuid[]) AS location_ids
         FROM core_leave_types t LEFT JOIN core_leave_type_scopes s
           ON s.tenant_id=t.tenant_id AND s.leave_type_id=t.id
         WHERE t.tenant_id=$1 ORDER BY t.archived_at NULLS FIRST,t.name,t.id`
        :`SELECT id,code,name,description,accrual_mode,accrual_amount,
                prorate_partial_periods,carry_forward_limit,carry_forward_expiry_months,
                encashment_timing,encashment_limit,encashment_basis,
                archived_at,created_at,updated_at,
                ARRAY[]::text[] AS employee_types,ARRAY[]::uuid[] AS grade_ids,ARRAY[]::uuid[] AS location_ids
         FROM core_leave_types WHERE tenant_id=$1 ORDER BY archived_at NULLS FIRST,name,id`,
      [tenantId],
      );
      let items=result.rows;
      if(employeeId){
        const employee=await loadLeaveEmployeeScope(client,tenantId,employeeId);
        if(!employee)throw new NotFoundException("Active employee not found.");
        items=items.filter(type=>leaveTypeAppliesToEmployee({
          employee_types:type.employee_types??[],grade_ids:type.grade_ids??[],location_ids:type.location_ids??[],
        },employee));
      }
      return {items,scope_schema_ready:scopeReady};
    });
  }

  async setupOptions(user:CoreUser){
    const tenantId=this.requireHr(user);
    return this.tenantDb.withTenantTransaction(async client=>{
      if(!await this.scopeSchemaReady(client))return {ready:false,grades:[],locations:[]};
      const grades=await client.query(`SELECT id,company_id,code,name FROM core_grades
        WHERE tenant_id=$1 AND status='active' ORDER BY name,id`,[tenantId]);
      const locations=await client.query(`SELECT id,company_id,code,name FROM core_locations
        WHERE tenant_id=$1 AND archived_at IS NULL ORDER BY name,id`,[tenantId]);
      return {ready:true,grades:grades.rows,locations:locations.rows};
    });
  }

  async createType(user: CoreUser, input: LeaveTypeCreateInput, ip: string) {
    const tenantId = this.requireHr(user);
    const type = await this.tenantDb.withTenantTransaction(async (client) => {
      const scopeReady=await this.scopeSchemaReady(client);
      if(!scopeReady&&(input.employee_types.length||input.grade_ids.length||input.location_ids.length))
        throw new ConflictException("Leave policy assignments are waiting for their database migration.");
      const result = await client.query(
        `INSERT INTO core_leave_types
           (tenant_id,code,name,description,accrual_mode,accrual_amount,
            prorate_partial_periods,carry_forward_limit,carry_forward_expiry_months,
            encashment_timing,encashment_limit,encashment_basis,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)
         RETURNING id,code,name,description,accrual_mode,accrual_amount,
                   prorate_partial_periods,carry_forward_limit,carry_forward_expiry_months,
                   encashment_timing,encashment_limit,encashment_basis,
                   archived_at,created_at,updated_at`,
        [tenantId,input.code,input.name,input.description ?? null,input.accrual_mode,
          input.accrual_amount,input.prorate_partial_periods,input.carry_forward_limit ?? null,
          input.carry_forward_expiry_months ?? null,input.encashment_timing,
          input.encashment_limit ?? null,input.encashment_basis ?? null,user.id],
      );
      if(scopeReady)await this.saveTypeScope(client,tenantId,result.rows[0].id,input,user.id);
      await this.auditType(client,user,"created",result.rows[0].id,null,{
        ...result.rows[0],employee_types:input.employee_types,grade_ids:input.grade_ids,location_ids:input.location_ids,
      },Object.keys(input));
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.leave_type.created","leave_type",type.id,
      {code:input.code,accrual_mode:input.accrual_mode},ip);
    return type;
  }

  async updateType(user: CoreUser, id: string, input: LeaveTypeUpdateInput, ip: string) {
    const tenantId = this.requireHr(user);
    const type = await this.tenantDb.withTenantTransaction(async (client) => {
      const scopeReady=await this.scopeSchemaReady(client);
      const hasScope=Object.hasOwn(input,"employee_types")||Object.hasOwn(input,"grade_ids")||Object.hasOwn(input,"location_ids");
      const hasRestrictions=Boolean(input.employee_types?.length||input.grade_ids?.length||input.location_ids?.length);
      if(hasRestrictions&&!scopeReady)throw new ConflictException("Leave policy assignments are waiting for their database migration.");
      const current=(await client.query("SELECT * FROM core_leave_types WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Leave type not found.");
      let beforeScope:{employee_types:string[];grade_ids:string[];location_ids:string[]}={
        employee_types:[],grade_ids:[],location_ids:[],
      };
      if(scopeReady){
        const existing=await client.query(`SELECT employee_types,grade_ids,location_ids
          FROM core_leave_type_scopes WHERE tenant_id=$1 AND leave_type_id=$2`,[tenantId,id]);
        beforeScope={
          employee_types:existing.rows[0]?.employee_types??[],
          grade_ids:existing.rows[0]?.grade_ids??[],
          location_ids:existing.rows[0]?.location_ids??[],
        };
      }
      const result = await client.query(
        `UPDATE core_leave_types SET name=COALESCE($3,name),
           description=CASE WHEN $4::boolean THEN $5 ELSE description END,
           accrual_mode=COALESCE($6,accrual_mode),
           accrual_amount=CASE WHEN $6 IN ('none','manual') AND $7::numeric IS NULL THEN 0
             ELSE COALESCE($7::numeric,accrual_amount) END,
           prorate_partial_periods=COALESCE($8,prorate_partial_periods),
           carry_forward_limit=CASE WHEN $9::boolean THEN $10 ELSE carry_forward_limit END,
           carry_forward_expiry_months=CASE WHEN $11::boolean THEN $12 ELSE carry_forward_expiry_months END,
           encashment_timing=COALESCE($13,encashment_timing),
           encashment_limit=CASE WHEN $14::boolean THEN $15 ELSE encashment_limit END,
           encashment_basis=CASE WHEN $16::boolean THEN $17 ELSE encashment_basis END,
           updated_by=$18,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,code,name,description,accrual_mode,accrual_amount,
                   prorate_partial_periods,carry_forward_limit,carry_forward_expiry_months,
                   encashment_timing,encashment_limit,encashment_basis,
                   archived_at,created_at,updated_at`,
        [tenantId,id,input.name ?? null,input.description !== undefined,
          input.description ?? null,input.accrual_mode ?? null,input.accrual_amount ?? null,
          input.prorate_partial_periods ?? null,input.carry_forward_limit !== undefined,
          input.carry_forward_limit ?? null,input.carry_forward_expiry_months !== undefined,
          input.carry_forward_expiry_months ?? null,input.encashment_timing ?? null,
          input.encashment_limit !== undefined,input.encashment_limit ?? null,
          input.encashment_basis !== undefined,input.encashment_basis ?? null,user.id],
      );
      if (!result.rowCount) throw new NotFoundException("Leave type not found.");
      if(scopeReady&&hasScope){
        await this.saveTypeScope(client,tenantId,id,{
          employee_types:input.employee_types??beforeScope.employee_types,
          grade_ids:input.grade_ids??beforeScope.grade_ids,
          location_ids:input.location_ids??beforeScope.location_ids,
        },user.id);
      }
      const afterScope={
        employee_types:input.employee_types??beforeScope.employee_types,
        grade_ids:input.grade_ids??beforeScope.grade_ids,
        location_ids:input.location_ids??beforeScope.location_ids,
      };
      await this.auditType(client,user,"updated",id,{...current,...beforeScope},{...result.rows[0],...afterScope},Object.keys(input));
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.leave_type.updated","leave_type",id,
      {fields:Object.keys(input)},ip);
    return type;
  }

  async archiveType(user: CoreUser,id: string,ip: string) {
    return this.setArchived(user,id,true,ip);
  }

  async restoreType(user: CoreUser,id: string,ip: string) {
    return this.setArchived(user,id,false,ip);
  }

  private async setArchived(user: CoreUser,id: string,archive: boolean,ip: string) {
    const tenantId = this.requireHr(user);
    const type = await this.tenantDb.withTenantTransaction(async (client) => {
      if (archive) {
        const found = await client.query("SELECT code FROM core_leave_types WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
          [tenantId,id]);
        if (!found.rowCount) throw new NotFoundException("Leave type not found.");
        const pending = await client.query(
          "SELECT 1 FROM leave_requests WHERE tenant_id=$1 AND leave_type=$2 AND status='pending' LIMIT 1",
          [tenantId,found.rows[0].code],
        );
        if (pending.rowCount) throw new ConflictException("Resolve pending leave requests before archiving this type.");
      }
      const result = await client.query(
        `UPDATE core_leave_types SET archived_at=${archive ? "now()" : "NULL"},
           archived_by=${archive ? "$3" : "NULL"},updated_by=$3,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,code,name,archived_at`,
        [tenantId,id,user.id],
      );
      if (!result.rowCount) throw new NotFoundException("Leave type not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,archive?"hrms.leave_type.archived":"hrms.leave_type.restored",
      "leave_type",id,{},ip);
    return type;
  }

  async balances(user: CoreUser, query: LeaveBalanceListQuery) {
    const tenantId = this.requireHr(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const typeResult = await client.query(
        `SELECT id,code,name,accrual_mode,accrual_amount,prorate_partial_periods,
                carry_forward_limit,carry_forward_expiry_months,encashment_timing,
                encashment_limit,encashment_basis,archived_at
         FROM core_leave_types WHERE tenant_id=$1 AND id=$2`,
        [tenantId,query.leave_type_id],
      );
      if (!typeResult.rowCount) throw new NotFoundException("Leave type not found.");
      const type = typeResult.rows[0];
      const settings = await client.query(
        "SELECT timezone FROM core_work_settings WHERE tenant_id=$1",
        [tenantId],
      );
      const timezone = String(settings.rows[0]?.timezone ?? "Asia/Kolkata");
      const asOf = this.todayInTimeZone(timezone);
      const scopeReady=await this.scopeSchemaReady(client);
      const result = await client.query(
        `SELECT e.id AS employee_id,e.employee_code,e.full_name,d.name AS department_name,
                e.employment_type,e.location_id,designation.grade_id,
                b.accrual_start_on,b.opening_balance,
                COALESCE(adj.amount,0) AS adjustments,COALESCE(used.used_days,0) AS used_days
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN core_designations designation ON designation.tenant_id=e.tenant_id AND designation.id=e.designation_id
         ${scopeReady?`LEFT JOIN core_leave_type_scopes scope ON scope.tenant_id=e.tenant_id AND scope.leave_type_id=$2`:""}
         LEFT JOIN core_employee_leave_balances b
           ON b.tenant_id=e.tenant_id AND b.employee_id=e.id AND b.leave_type_id=$2
         LEFT JOIN (
           SELECT employee_id,sum(amount) AS amount
           FROM core_leave_balance_adjustments
           WHERE tenant_id=$1 AND leave_type_id=$2 AND effective_on<=$3::date
           GROUP BY employee_id
         ) adj ON adj.employee_id=e.id
         LEFT JOIN (
           SELECT l.employee_id,count(*)::numeric AS used_days
           FROM leave_requests l
           JOIN core_employees employee
             ON employee.tenant_id=l.tenant_id AND employee.id=l.employee_id
           CROSS JOIN LATERAL generate_series(l.starts_on,l.ends_on,interval '1 day') AS workday(day_date)
           LEFT JOIN core_work_settings ws ON ws.tenant_id=l.tenant_id
            ${scopeReady?`LEFT JOIN core_weekly_off_policy_locations weekly_assignment
              ON weekly_assignment.tenant_id=employee.tenant_id AND weekly_assignment.location_id=employee.location_id
              LEFT JOIN core_weekly_off_policies weekly_policy
              ON weekly_policy.tenant_id=weekly_assignment.tenant_id AND weekly_policy.id=weekly_assignment.policy_id
                AND weekly_policy.archived_at IS NULL`:""}
           WHERE l.tenant_id=$1 AND l.leave_type=$4 AND l.status='approved'
              AND (COALESCE(${scopeReady?"weekly_policy.working_days,":""}ws.working_days,ARRAY[true,true,true,true,true,false,false]))
                 [EXTRACT(ISODOW FROM workday.day_date)::integer]
             AND NOT EXISTS (
               SELECT 1 FROM core_holidays h
               WHERE h.tenant_id=$1 AND h.archived_at IS NULL AND h.holiday_date=workday.day_date::date
                 AND (h.location_id IS NULL OR h.location_id=employee.location_id)
             )
           GROUP BY l.employee_id
         ) used ON used.employee_id=e.id
          WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
            ${scopeReady?`AND (scope.leave_type_id IS NULL OR (
              (cardinality(scope.employee_types)=0 OR e.employment_type=ANY(scope.employee_types))
              AND (cardinality(scope.grade_ids)=0 OR designation.grade_id=ANY(scope.grade_ids))
              AND (cardinality(scope.location_ids)=0 OR e.location_id=ANY(scope.location_ids))
            ))`:""}
         ORDER BY e.full_name,e.id LIMIT 1000`,
        [tenantId,query.leave_type_id,asOf,type.code],
      );
      const items = result.rows.map((row) => {
        const opening = Number(row.opening_balance ?? 0);
        const adjustments = Number(row.adjustments ?? 0);
        const used = Number(row.used_days ?? 0);
        const configured = Boolean(row.accrual_start_on);
        const accrued = configured ? calculateAccruedLeaveDays(
          String(row.accrual_start_on),asOf,type.accrual_mode,
          Number(type.accrual_amount),Boolean(type.prorate_partial_periods),
        ) : 0;
        return {
          ...row,
          accrual_start_on:row.accrual_start_on ?? null,
          opening_balance:round(opening),
          adjustments:round(adjustments),
          used_days:round(used),
          accrued_days:accrued,
          configured,
          available_days:configured?round(opening+adjustments+accrued-used):null,
        };
      });
      return {type,as_of:asOf,timezone,items};
    });
  }

  async setBalance(user: CoreUser, employeeId: string, typeId: string, input: LeaveBalanceSetupInput, ip: string) {
    const tenantId = this.requireHr(user);
    const balance = await this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await client.query(
        `SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2
           AND status IN ('active','on_leave')`,
        [tenantId,employeeId],
      );
      if (!employee.rowCount) throw new NotFoundException("Active employee not found.");
      const type = await client.query(
        "SELECT 1 FROM core_leave_types WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
        [tenantId,typeId],
      );
      if (!type.rowCount) throw new NotFoundException("Active leave type not found.");
      await this.ensureTypeAppliesToEmployee(client,tenantId,typeId,employeeId);
      const result = await client.query(
        `INSERT INTO core_employee_leave_balances
           (tenant_id,employee_id,leave_type_id,accrual_start_on,opening_balance,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$6)
         ON CONFLICT(tenant_id,employee_id,leave_type_id) DO UPDATE SET
           accrual_start_on=EXCLUDED.accrual_start_on,opening_balance=EXCLUDED.opening_balance,
           updated_by=EXCLUDED.updated_by,updated_at=now()
         RETURNING id,employee_id,leave_type_id,accrual_start_on,opening_balance,updated_at`,
        [tenantId,employeeId,typeId,input.accrual_start_on,input.opening_balance,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.leave_balance.configured","leave_balance",balance.id,
      {employee_id:employeeId,leave_type_id:typeId},ip);
    return balance;
  }

  async adjustBalance(
    user: CoreUser,
    employeeId: string,
    typeId: string,
    input: LeaveBalanceAdjustmentInput,
    ip: string,
  ) {
    const tenantId = this.requireHr(user);
    const adjustment = await this.tenantDb.withTenantTransaction(async (client) => {
      const balance = await client.query(
        `SELECT 1 FROM core_employee_leave_balances b
         JOIN core_employees e ON e.tenant_id=b.tenant_id AND e.id=b.employee_id
         JOIN core_leave_types t ON t.tenant_id=b.tenant_id AND t.id=b.leave_type_id
         WHERE b.tenant_id=$1 AND b.employee_id=$2 AND b.leave_type_id=$3
           AND t.archived_at IS NULL FOR UPDATE OF b`,
        [tenantId,employeeId,typeId],
      );
      if (!balance.rowCount) throw new ConflictException("Configure this employee’s opening balance before adding an adjustment.");
      await this.ensureTypeAppliesToEmployee(client,tenantId,typeId,employeeId);
      const result = await client.query(
        `INSERT INTO core_leave_balance_adjustments
           (tenant_id,employee_id,leave_type_id,effective_on,amount,reason,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING id,employee_id,leave_type_id,effective_on,amount,reason,created_at`,
        [tenantId,employeeId,typeId,input.effective_on,input.amount,input.reason,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.leave_balance.adjusted","leave_balance_adjustment",
      adjustment.id,{employee_id:employeeId,leave_type_id:typeId,amount:input.amount},ip);
    return adjustment;
  }

  private async scopeSchemaReady(client:import("pg").PoolClient){
    const result=await client.query("SELECT to_regclass('public.core_leave_type_scopes') IS NOT NULL AS ready");
    return result.rows[0]?.ready===true;
  }

  private async auditType(
    client:import("pg").PoolClient,user:CoreUser,action:string,id:string,
    before:Record<string,unknown>|null,after:Record<string,unknown>,fields:string[],
  ){
    await client.query(`INSERT INTO core_master_audit
      (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
      VALUES($1,'leave-types',$2,$3,$4,$5::jsonb,$6::jsonb,$7::text[])`,
    [user.tenantId,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),fields]);
  }

  private async saveTypeScope(
    client:import("pg").PoolClient,tenantId:string,leaveTypeId:string,
    scope:{employee_types?:string[];grade_ids?:string[];location_ids?:string[]},userId:string,
  ){
    const gradeIds=scope.grade_ids??[];
    const locationIds=scope.location_ids??[];
    if(gradeIds.length){
      const grades=await client.query(`SELECT id FROM core_grades
        WHERE tenant_id=$1 AND status='active' AND id=ANY($2::uuid[])`,[tenantId,gradeIds]);
      if(grades.rowCount!==gradeIds.length)throw new ConflictException("Choose active grades from this workspace.");
    }
    if(locationIds.length){
      const locations=await client.query(`SELECT id FROM core_locations
        WHERE tenant_id=$1 AND archived_at IS NULL AND id=ANY($2::uuid[])`,[tenantId,locationIds]);
      if(locations.rowCount!==locationIds.length)throw new ConflictException("Choose active locations from this workspace.");
    }
    await client.query(`INSERT INTO core_leave_type_scopes
      (tenant_id,leave_type_id,employee_types,grade_ids,location_ids,updated_by)
      VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(tenant_id,leave_type_id) DO UPDATE SET employee_types=EXCLUDED.employee_types,
        grade_ids=EXCLUDED.grade_ids,location_ids=EXCLUDED.location_ids,
        updated_by=EXCLUDED.updated_by,updated_at=now()`,
    [tenantId,leaveTypeId,scope.employee_types??[],gradeIds,locationIds,userId]);
  }

  private async ensureTypeAppliesToEmployee(
    client:import("pg").PoolClient,tenantId:string,leaveTypeId:string,employeeId:string,
  ){
    if(!await this.scopeSchemaReady(client))return;
    const employee=await loadLeaveEmployeeScope(client,tenantId,employeeId);
    const scope=await client.query(`SELECT employee_types,grade_ids,location_ids FROM core_leave_type_scopes
      WHERE tenant_id=$1 AND leave_type_id=$2`,[tenantId,leaveTypeId]);
    if(!employee)throw new NotFoundException("Active employee not found.");
    const row=scope.rows[0];
    if(row&&!leaveTypeAppliesToEmployee({
      employee_types:row.employee_types??[],grade_ids:row.grade_ids??[],location_ids:row.location_ids??[],
    },employee))throw new ConflictException("This leave type is not assigned to the employee’s type, grade, or location.");
  }

  private requireHr(user: CoreUser) {
    if (!user.tenantId || (!hrRoles.has(user.role) && !hasExplicitPermission(user,"hrms.leave.manage"))) {
      throw new ForbiddenException("Only workspace owners and HR administrators can configure leave policies.");
    }
    return user.tenantId;
  }

  private todayInTimeZone(timeZone: string) {
    const parts = new Intl.DateTimeFormat("en-CA",{
      timeZone,year:"numeric",month:"2-digit",day:"2-digit",
    }).formatToParts(new Date());
    const get = (type:Intl.DateTimeFormatPartTypes) => parts.find((part)=>part.type===type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  }

  private async audit(
    user: CoreUser,tenantId: string,action: string,entity: string,id: string,
    value: Record<string,unknown>,ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,id,JSON.stringify(value),ip],
    );
  }
}

function round(value: number) { return Math.round(value*100)/100; }
