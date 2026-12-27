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
  LeaveCalendarQuery,
  LeaveCancellationInput,
  LeaveDecisionInput,
  LeaveSelfRequestInput,
  LeaveWorkflowListQuery,
} from "./leave.schema.js";
import { hasOwnRecordPermission, hasExplicitPermission, managerSeesEveryone } from "../../security/user-permissions.js";
import { leaveTypeAppliesToEmployee,loadLeaveEmployeeScope,loadLeaveTypeScope } from "./leave-policy-scope.js";
import { createEmployeeNotification } from "../notifications/notification-events.js";
import { calculateAccruedLeaveDays } from "./leave-policy.service.js";

const hrRoles = new Set(["owner","admin","hr_admin"]);
const selfServiceRoles = new Set(["employee","manager"]);
const reviewRoles = new Set(["owner","admin","hr_admin","manager"]);
const round = (value:number) => Math.round(value*100)/100;
const dateOnly = (value:string|Date) => value instanceof Date ? value.toISOString().slice(0,10) : String(value).slice(0,10);

@Injectable()
export class LeaveWorkflowService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  availableTypes(user: CoreUser) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const employee=await this.findLinkedEmployee(client,tenantId,user);
      const scopeReady=await this.scopeSchemaReady(client);
      const employeeScope=scopeReady?await loadLeaveEmployeeScope(client,tenantId,employee.id):null;
      if(scopeReady&&!employeeScope)throw new ForbiddenException("Your employee profile could not be loaded. Contact HR.");
      const result = await client.query(
        `SELECT t.id,t.code,t.name,t.description,
                ${scopeReady
                  ?"COALESCE(s.employee_types,ARRAY[]::text[]) AS employee_types,COALESCE(s.grade_ids,ARRAY[]::uuid[]) AS grade_ids,COALESCE(s.location_ids,ARRAY[]::uuid[]) AS location_ids"
                  :"ARRAY[]::text[] AS employee_types,ARRAY[]::uuid[] AS grade_ids,ARRAY[]::uuid[] AS location_ids"}
         FROM core_leave_types t ${scopeReady?"LEFT JOIN core_leave_type_scopes s ON s.tenant_id=t.tenant_id AND s.leave_type_id=t.id":""}
         WHERE t.tenant_id=$1 AND t.archived_at IS NULL ORDER BY t.name,t.id`,
        [tenantId],
      );
      const items=scopeReady?result.rows.filter(type=>leaveTypeAppliesToEmployee({
        employee_types:type.employee_types??[],grade_ids:type.grade_ids??[],location_ids:type.location_ids??[],
      },employeeScope!)) :result.rows;
      return {items:items.map(({employee_types,grade_ids,location_ids,...item})=>item)};
    });
  }

  async myBalances(user: CoreUser) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const asOf = this.todayInTimeZone(timezone);
      const scopeReady = await this.scopeSchemaReady(client);
      const employeeScope = scopeReady ? await loadLeaveEmployeeScope(client,tenantId,employee.id) : null;
      if (scopeReady && !employeeScope) {
        throw new ForbiddenException("Your employee profile could not be loaded. Contact HR.");
      }
      const result = await client.query(
        `SELECT t.id,t.code,t.name,t.accrual_mode,t.accrual_amount,t.prorate_partial_periods,
                b.accrual_start_on,b.opening_balance,
                COALESCE(adj.amount,0) AS adjustments,COALESCE(used.used_days,0) AS used_days,
                ${scopeReady
                  ? "COALESCE(scope.employee_types,ARRAY[]::text[]) AS employee_types,COALESCE(scope.grade_ids,ARRAY[]::uuid[]) AS grade_ids,COALESCE(scope.location_ids,ARRAY[]::uuid[]) AS location_ids"
                  : "ARRAY[]::text[] AS employee_types,ARRAY[]::uuid[] AS grade_ids,ARRAY[]::uuid[] AS location_ids"}
         FROM core_leave_types t
         ${scopeReady ? "LEFT JOIN core_leave_type_scopes scope ON scope.tenant_id=t.tenant_id AND scope.leave_type_id=t.id" : ""}
         LEFT JOIN core_employee_leave_balances b
           ON b.tenant_id=t.tenant_id AND b.leave_type_id=t.id AND b.employee_id=$2
         LEFT JOIN (
           SELECT leave_type_id,sum(amount) AS amount
           FROM core_leave_balance_adjustments
           WHERE tenant_id=$1 AND employee_id=$2 AND effective_on<=$3::date
           GROUP BY leave_type_id
         ) adj ON adj.leave_type_id=t.id
         LEFT JOIN (
           SELECT l.leave_type,count(*)::numeric AS used_days
           FROM leave_requests l
           JOIN core_employees employee
             ON employee.tenant_id=l.tenant_id AND employee.id=l.employee_id
           CROSS JOIN LATERAL generate_series(l.starts_on,l.ends_on,interval '1 day') AS workday(day_date)
           LEFT JOIN core_work_settings ws ON ws.tenant_id=l.tenant_id
           ${scopeReady ? `LEFT JOIN core_weekly_off_policy_locations weekly_assignment
             ON weekly_assignment.tenant_id=employee.tenant_id AND weekly_assignment.location_id=employee.location_id
             LEFT JOIN core_weekly_off_policies weekly_policy
             ON weekly_policy.tenant_id=weekly_assignment.tenant_id AND weekly_policy.id=weekly_assignment.policy_id
               AND weekly_policy.archived_at IS NULL` : ""}
           WHERE l.tenant_id=$1 AND l.employee_id=$2 AND l.status='approved'
             AND (COALESCE(${scopeReady ? "weekly_policy.working_days," : ""}ws.working_days,ARRAY[true,true,true,true,true,false,false]))
                 [EXTRACT(ISODOW FROM workday.day_date)::integer]
             AND NOT EXISTS (
               SELECT 1 FROM core_holidays h
               WHERE h.tenant_id=$1 AND h.archived_at IS NULL
                 AND h.holiday_date=workday.day_date::date
                 AND (h.location_id IS NULL OR h.location_id=employee.location_id)
             )
           GROUP BY l.leave_type
         ) used ON used.leave_type=t.code
         WHERE t.tenant_id=$1 AND t.archived_at IS NULL
         ORDER BY t.name,t.id`,
        [tenantId,employee.id,asOf],
      );
      const applicable = scopeReady
        ? result.rows.filter((row) => leaveTypeAppliesToEmployee({
          employee_types:row.employee_types ?? [],
          grade_ids:row.grade_ids ?? [],
          location_ids:row.location_ids ?? [],
        },employeeScope!))
        : result.rows;
      const items = applicable.map((row) => {
        const configured = Boolean(row.accrual_start_on);
        const opening = Number(row.opening_balance ?? 0);
        const adjustments = Number(row.adjustments ?? 0);
        const used = Number(row.used_days ?? 0);
        const accrued = configured ? calculateAccruedLeaveDays(
          dateOnly(row.accrual_start_on as string|Date),
          asOf,
          row.accrual_mode as "none"|"manual"|"monthly"|"annual",
          Number(row.accrual_amount),
          Boolean(row.prorate_partial_periods),
        ) : 0;
        return {
          id:row.id,
          code:row.code,
          name:row.name,
          opening_balance:round(opening),
          adjustments:round(adjustments),
          accrued_days:accrued,
          used_days:round(used),
          configured,
          available_days:configured ? round(opening+adjustments+accrued-used) : null,
        };
      });
      return {timezone,as_of:asOf,items};
    });
  }

  async myRequests(user: CoreUser, query: LeaveWorkflowListQuery) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      const [timezone,items] = await Promise.all([
        this.timeZoneForTenant(client,tenantId),
        client.query(
          `SELECT l.id,l.employee_id,l.leave_type,l.starts_on,l.ends_on,l.reason,l.status,l.created_at,
                  l.decision_note,l.submitted_by,l.decided_by,l.decided_at,l.created_at,l.updated_at
           FROM leave_requests l
           WHERE l.tenant_id=$1 AND l.employee_id=$2
             AND ($3::text IS NULL OR l.status=$3)
           ORDER BY l.starts_on DESC,l.created_at DESC,l.id DESC LIMIT $4`,
          [tenantId,employee.id,query.status ?? null,query.limit],
        ),
      ]);
      return {employee,timezone,items:items.rows};
    });
  }

  async calendar(user: CoreUser, query: LeaveCalendarQuery) {
    const tenantId = this.requireTenant(user);
    const organizationWide = managerSeesEveryone(user) || hasExplicitPermission(user,"hrms.leave.manage");
    if (!selfServiceRoles.has(user.role) && !hrRoles.has(user.role) && !organizationWide) {
      throw new ForbiddenException("You do not have access to this leave calendar.");
    }
    return this.tenantDb.withTenantTransaction(async (client) => {
      const timezone = await this.timeZoneForTenant(client,tenantId);
      let result;
      if (hrRoles.has(user.role) || organizationWide) {
        result = await client.query(
          `SELECT l.id,l.employee_id,l.leave_type,l.starts_on,l.ends_on,l.reason,l.status,
                  e.employee_code,e.full_name,d.name AS department_name
           FROM leave_requests l
           JOIN core_employees e ON e.tenant_id=l.tenant_id AND e.id=l.employee_id
           LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           WHERE l.tenant_id=$1 AND l.status IN ('pending','approved')
             AND l.starts_on<=$3::date AND l.ends_on>=$2::date
           ORDER BY l.starts_on,e.full_name,l.id LIMIT 1000`,
          [tenantId,query.from,query.to],
        );
      } else if (user.role === "manager") {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        result = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT $2::uuid
             UNION
             SELECT e.id FROM core_employees e
             JOIN team parent ON e.manager_id=parent.id
             WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
           )
            SELECT l.id,l.employee_id,l.leave_type,l.starts_on,l.ends_on,l.reason,l.status,l.created_at,
                  e.employee_code,e.full_name,d.name AS department_name
           FROM leave_requests l
           JOIN team t ON t.id=l.employee_id
           JOIN core_employees e ON e.tenant_id=l.tenant_id AND e.id=l.employee_id
           LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           WHERE l.tenant_id=$1 AND l.status IN ('pending','approved')
             AND l.starts_on<=$4::date AND l.ends_on>=$3::date
           ORDER BY l.starts_on,e.full_name,l.id LIMIT 1000`,
          [tenantId,manager.id,query.from,query.to],
        );
      } else {
        const employee = await this.findLinkedEmployee(client,tenantId,user);
        result = await client.query(
          `SELECT l.id,l.employee_id,l.leave_type,l.starts_on,l.ends_on,l.reason,l.status,l.created_at,
                  e.employee_code,e.full_name,d.name AS department_name
           FROM leave_requests l
           JOIN core_employees e ON e.tenant_id=l.tenant_id AND e.id=l.employee_id
           LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           WHERE l.tenant_id=$1 AND l.employee_id=$2 AND l.status IN ('pending','approved')
             AND l.starts_on<=$4::date AND l.ends_on>=$3::date
           ORDER BY l.starts_on,e.full_name,l.id LIMIT 1000`,
          [tenantId,employee.id,query.from,query.to],
        );
      }
      return {from:query.from,to:query.to,timezone,items:result.rows};
    });
  }

  async createMyRequest(user: CoreUser, input: LeaveSelfRequestInput, ip: string) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client,tenantId,user);
      const manager = await client.query(
        "SELECT manager_id FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,employee.id],
      );
      const managerId=manager.rows[0]?.manager_id;
      const today = await this.todayForTenant(client,tenantId);
      if (input.starts_on < today) {
        throw new ConflictException("A self-service leave request cannot start in the past.");
      }
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenantId}:leave:${employee.id}`],
      );
      const type = await client.query(
        `SELECT id FROM core_leave_types
         WHERE tenant_id=$1 AND code=$2 AND archived_at IS NULL`,
        [tenantId,input.leave_type],
      );
      if (!type.rowCount) throw new ConflictException("Choose an active leave type configured by HR.");
      if(await this.scopeSchemaReady(client)){
        const scope=await loadLeaveTypeScope(client,tenantId,type.rows[0].id);
        const employeeScope=await loadLeaveEmployeeScope(client,tenantId,employee.id);
        if(!employeeScope)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
        if(!leaveTypeAppliesToEmployee(scope,employeeScope))
          throw new ConflictException("This leave type is not available for your employment type, grade, or location.");
      }
      const overlap = await client.query(
        `SELECT 1 FROM leave_requests
         WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('pending','approved')
           AND starts_on<=$4::date AND ends_on>=$3::date LIMIT 1`,
        [tenantId,employee.id,input.starts_on,input.ends_on],
      );
      if (overlap.rowCount) {
        throw new ConflictException("You already have a pending or approved request for overlapping dates.");
      }
      const result = await client.query(
        `INSERT INTO leave_requests
          (tenant_id,employee_id,leave_type,starts_on,ends_on,reason,submitted_by)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING id,employee_id,leave_type,starts_on,ends_on,reason,status,created_at`,
        [tenantId,employee.id,input.leave_type,input.starts_on,input.ends_on,input.reason,user.id],
      );
      const request = result.rows[0];
      await client.query(
        `INSERT INTO core_leave_request_events
          (tenant_id,leave_request_id,event_type,previous_status,status,note,actor_user_id,actor_name)
         VALUES($1,$2,'submitted',NULL,'pending',$3,$4,$5)`,
        [tenantId,request.id,input.reason,user.id,user.fullName],
      );
      if(managerId) {
        await createEmployeeNotification(client,{
          tenantId,employeeId:String(managerId),eventKey:`leave-request:${request.id}`,
          category:"leave",title:"A leave request needs review",
          message:"A member of your reporting team submitted a leave request.",
          href:"/manager-approvals",
        });
      }
      return request;
    });
    await this.audit(user,tenantId,"hrms.leave.requested","leave_request",created.id,
      {self_service:true,starts_on:input.starts_on,ends_on:input.ends_on},ip);
    return created;
  }

  async reviewRequest(user: CoreUser,id: string,input: LeaveDecisionInput,ip: string) {
    const organizationWide = managerSeesEveryone(user) || hasExplicitPermission(user,"hrms.leave.manage");
    if (!reviewRoles.has(user.role) && !hasExplicitPermission(user,"hrms.leave.approve")) {
      throw new ForbiddenException("You cannot review leave requests.");
    }
    const tenantId = this.requireTenant(user);
    const reviewed = await this.tenantDb.withTenantTransaction(async (client) => {
      const request = await client.query(
        `SELECT l.id,l.employee_id,l.status,l.leave_type,l.starts_on,l.ends_on
         FROM leave_requests l WHERE l.tenant_id=$1 AND l.id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      if (!request.rowCount) throw new NotFoundException("Leave request not found.");
      const row = request.rows[0];
      if (row.status !== "pending") throw new ConflictException("Only pending leave requests can be reviewed.");
      if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        if (row.employee_id === manager.id) throw new ForbiddenException("You cannot review your own leave request.");
        const scoped = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT e.id FROM core_employees e
             WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
             UNION
             SELECT e.id FROM core_employees e
             JOIN team parent ON e.manager_id=parent.id
             WHERE e.tenant_id=$1 AND e.status<>'terminated'
           )
           SELECT 1 FROM team WHERE id=$3 LIMIT 1`,
          [tenantId,manager.id,row.employee_id],
        );
        if (!scoped.rowCount) throw new ForbiddenException("This request is outside your reporting team.");
      } else {
        await this.rejectSelfReview(client,tenantId,user,row.employee_id);
      }
      const updated = await client.query(
        `UPDATE leave_requests SET status=$3,decision_note=$4,decided_by=$5,
           decided_at=now(),updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,leave_type,starts_on,ends_on,reason,status,
                   decision_note,decided_by,decided_at,updated_at`,
        [tenantId,id,input.status,input.decision_note ?? null,user.id],
      );
      await client.query(
        `INSERT INTO core_leave_request_events
          (tenant_id,leave_request_id,event_type,previous_status,status,note,actor_user_id,actor_name)
         VALUES($1,$2,$3,'pending',$3,$4,$5,$6)`,
        [tenantId,id,input.status,input.decision_note ?? null,user.id,user.fullName],
      );
      await createEmployeeNotification(client,{
        tenantId,employeeId:String(row.employee_id),eventKey:`leave-decision:${id}:${input.status}`,
        category:"leave",
        title:input.status==="approved"?"Your leave request was approved":"Your leave request was declined",
        message:"Your leave request has a new decision.",
        href:"/my-leave",
      });
      return updated.rows[0];
    });
    await this.audit(user,tenantId,`hrms.leave.${input.status}`,"leave_request",id,
      {employee_id:reviewed.employee_id},ip);
    return reviewed;
  }

  async cancelRequest(user: CoreUser,id: string,input: LeaveCancellationInput,ip: string) {
    const tenantId = this.requireTenant(user);
    const isHr = hrRoles.has(user.role) || hasExplicitPermission(user,"hrms.leave.manage");
    if (!isHr && !selfServiceRoles.has(user.role) && !hasExplicitPermission(user,"hrms.leave.request")) {
      throw new ForbiddenException("You cannot cancel this leave request.");
    }
    const cancelled = await this.tenantDb.withTenantTransaction(async (client) => {
      const timezone = await this.timeZoneForTenant(client,tenantId);
      const today = this.todayInTimeZone(timezone);
      const employee = isHr ? null : await this.findLinkedEmployee(client,tenantId,user);
      const request = await client.query(
        `SELECT id,employee_id,status,starts_on
         FROM leave_requests WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      if (!request.rowCount) throw new NotFoundException("Leave request not found.");
      const row = request.rows[0];
      if (isHr) {
        if (!["pending","approved"].includes(String(row.status)) || String(row.starts_on).slice(0,10) <= today) {
          throw new ConflictException("Only upcoming pending or approved leave can be cancelled by HR.");
        }
      } else if (row.employee_id !== employee?.id || row.status !== "pending") {
        throw new ForbiddenException("You can cancel only your own pending leave request.");
      }
      const note = input.reason?.trim() || (isHr ? "Cancelled by HR." : "Cancelled by employee.");
      const updated = await client.query(
        `UPDATE leave_requests SET status='cancelled',decision_note=$3,
           decided_by=NULL,decided_at=NULL,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,leave_type,starts_on,ends_on,reason,status,
                   decision_note,updated_at`,
        [tenantId,id,note],
      );
      await client.query(
        `INSERT INTO core_leave_request_events
          (tenant_id,leave_request_id,event_type,previous_status,status,note,actor_user_id,actor_name)
         VALUES($1,$2,'cancelled',$3,'cancelled',$4,$5,$6)`,
        [tenantId,id,row.status,note,user.id,user.fullName],
      );
      return updated.rows[0];
    });
    await this.audit(user,tenantId,"hrms.leave.cancelled","leave_request",id,
      {reason:cancelled.decision_note,status:cancelled.status},ip);
    return cancelled;
  }

  async history(user: CoreUser,id: string) {
    const tenantId = this.requireTenant(user);
    const organizationWide = managerSeesEveryone(user) || hasExplicitPermission(user,"hrms.leave.manage");
    if (!hrRoles.has(user.role) && !selfServiceRoles.has(user.role) && !organizationWide) {
      throw new ForbiddenException("You do not have access to leave history.");
    }
    return this.tenantDb.withTenantTransaction(async (client) => {
      const request = await client.query(
        `SELECT employee_id FROM leave_requests WHERE tenant_id=$1 AND id=$2`,
        [tenantId,id],
      );
      if (!request.rowCount) throw new NotFoundException("Leave request not found.");
      const employeeId = request.rows[0].employee_id;
      if (user.role === "employee" && !organizationWide) {
        const own = await this.findLinkedEmployee(client,tenantId,user);
        if (own.id !== employeeId) throw new ForbiddenException("This request is outside your access.");
      } else if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client,tenantId,user);
        if (manager.id !== employeeId) {
          const scoped = await client.query(
            `WITH RECURSIVE team(id) AS (
               SELECT e.id FROM core_employees e
               WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
               UNION
               SELECT e.id FROM core_employees e
               JOIN team parent ON e.manager_id=parent.id
               WHERE e.tenant_id=$1 AND e.status<>'terminated'
             )
             SELECT 1 FROM team WHERE id=$3 LIMIT 1`,
            [tenantId,manager.id,employeeId],
          );
          if (!scoped.rowCount) throw new ForbiddenException("This request is outside your reporting team.");
        }
      }
      const result = await client.query(
        `SELECT event_type,previous_status,status,note,actor_user_id,actor_name,created_at
         FROM core_leave_request_events
         WHERE tenant_id=$1 AND leave_request_id=$2
         ORDER BY created_at,id`,
        [tenantId,id],
      );
      return {items:result.rows};
    });
  }

  private async rejectSelfReview(
    client: {query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number|null}>},
    tenantId: string,
    user: CoreUser,
    employeeId: string,
  ) {
    if (!user.email) {
      throw new ForbiddenException("Your login email is required to validate leave approval separation.");
    }
    const own = await client.query(
      `SELECT id FROM core_employees
       WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
       LIMIT 2`,
      [tenantId,user.email.trim()],
    );
    if (own.rows.length > 1) {
      throw new ForbiddenException("Your employee profile is ambiguous; HR must resolve it before you review leave.");
    }
    if (own.rows.length === 1 && own.rows[0].id === employeeId) {
      throw new ForbiddenException("You cannot review your own leave request.");
    }
  }

  private async findLinkedEmployee(
    client: {query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>},
    tenantId: string,
    user: CoreUser,
  ) {
    if (!user.email) throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const result = await client.query(
      `SELECT id,full_name,employee_code FROM core_employees
       WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
       ORDER BY id LIMIT 2`,
      [tenantId,user.email.trim()],
    );
    if (result.rows.length !== 1) {
      throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    }
    return result.rows[0] as {id:string;full_name:string;employee_code:string};
  }

  private async scopeSchemaReady(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>}){
    const result=await client.query("SELECT to_regclass('public.core_leave_type_scopes') IS NOT NULL AS ready");
    return result.rows[0]?.ready===true;
  }

  private async timeZoneForTenant(
    client: {query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>},
    tenantId: string,
  ) {
    const result = await client.query(
      "SELECT timezone FROM core_work_settings WHERE tenant_id=$1",
      [tenantId],
    );
    return String(result.rows[0]?.timezone ?? "Asia/Kolkata");
  }

  private async todayForTenant(
    client: {query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>},
    tenantId: string,
  ) {
    return this.todayInTimeZone(await this.timeZoneForTenant(client,tenantId));
  }

  private todayInTimeZone(timezone: string) {
    const parts = new Intl.DateTimeFormat("en-CA",{
      timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",
    }).formatToParts(new Date());
    const value = (type:Intl.DateTimeFormatPartTypes) => parts.find((part)=>part.type===type)?.value;
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  private async audit(
    user: CoreUser,tenantId: string,action: string,entity: string,entityId: string,
    afterValue: Record<string,unknown>,ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,entityId,JSON.stringify(afterValue),ip],
    );
  }

  private requireTenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireSelfService(user: CoreUser) {
    this.requireTenant(user);
    if (!selfServiceRoles.has(user.role) && !hasOwnRecordPermission(user,[
      "hrms.leave.view","hrms.leave.request",
    ])) {
      throw new ForbiddenException("Employee leave self-service is not available for this account.");
    }
  }
}
