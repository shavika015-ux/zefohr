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
  LeaveDecisionInput,
  LeaveListQuery,
  LeaveRequestInput,
} from "./leave.schema.js";
import { hasAnyExplicitPermission, managerSeesEveryone } from "../../security/user-permissions.js";
import { leaveTypeAppliesToEmployee,loadLeaveEmployeeScope,loadLeaveTypeScope } from "./leave-policy-scope.js";

const managers = new Set(["owner", "admin", "hr_admin"]);

@Injectable()
export class LeaveRequestService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  leaveRequests(user: CoreUser, query: LeaveListQuery) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `SELECT l.id,l.employee_id,l.leave_type,l.starts_on,l.ends_on,l.reason,l.status,
                l.decision_note,l.submitted_by,l.decided_by,l.decided_at,l.created_at,l.updated_at,
                e.employee_code,e.full_name,e.job_title,d.name AS department_name
         FROM leave_requests l
         JOIN core_employees e ON e.tenant_id=l.tenant_id AND e.id=l.employee_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE l.tenant_id=$1
           AND ($2::text IS NULL OR l.status=$2)
           AND ($3::uuid IS NULL OR l.employee_id=$3)
           AND ($4::text IS NULL OR e.full_name ILIKE '%'||$4||'%'
                OR e.employee_code ILIKE '%'||$4||'%')
         ORDER BY l.created_at DESC,l.id DESC LIMIT $5`,
        [tenantId,query.status ?? null,query.employee_id ?? null,query.search || null,query.limit],
      );
      return { items:result.rows };
    });
  }

  async createLeaveRequest(user: CoreUser, input: LeaveRequestInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const request = await this.tenantDb.withTenantTransaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenantId}:leave:${input.employee_id}`],
      );
      const employee = await client.query(
        "SELECT status FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,input.employee_id],
      );
      if (!employee.rowCount || employee.rows[0].status === "terminated") {
        throw new NotFoundException("Active employee not found.");
      }
      const leaveType = await client.query(
        "SELECT 1 FROM core_leave_types WHERE tenant_id=$1 AND code=$2 AND archived_at IS NULL",
        [tenantId,input.leave_type],
      );
      if (!leaveType.rowCount) throw new ConflictException("Choose an active leave type configured by HR.");
      const scopeReady=await client.query("SELECT to_regclass('public.core_leave_type_scopes') IS NOT NULL AS ready");
      if(scopeReady.rows[0]?.ready){
        const selectedType=await client.query("SELECT id FROM core_leave_types WHERE tenant_id=$1 AND code=$2 AND archived_at IS NULL",[tenantId,input.leave_type]);
        const employeeScope=await loadLeaveEmployeeScope(client,tenantId,input.employee_id);
        if(!employeeScope)throw new NotFoundException("Active employee not found.");
        const scope=await loadLeaveTypeScope(client,tenantId,selectedType.rows[0].id);
        if(!leaveTypeAppliesToEmployee(scope,employeeScope))
          throw new ConflictException("This leave type is not assigned to the employee’s employment type, grade, or location.");
      }
      const overlap = await client.query(
        `SELECT 1 FROM leave_requests
         WHERE tenant_id=$1 AND employee_id=$2 AND status IN ('pending','approved')
           AND starts_on <= $4::date AND ends_on >= $3::date LIMIT 1`,
        [tenantId,input.employee_id,input.starts_on,input.ends_on],
      );
      if (overlap.rowCount) {
        throw new ConflictException("This employee already has a pending or approved request for overlapping dates.");
      }
      const result = await client.query(
        `INSERT INTO leave_requests
          (tenant_id,employee_id,leave_type,starts_on,ends_on,reason,submitted_by)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING id,employee_id,leave_type,starts_on,ends_on,reason,status,created_at`,
        [tenantId,input.employee_id,input.leave_type,input.starts_on,input.ends_on,
          input.reason,user.id],
      );
      const created = result.rows[0];
      await client.query(
        `INSERT INTO core_leave_request_events
          (tenant_id,leave_request_id,event_type,previous_status,status,note,actor_user_id,actor_name)
         VALUES($1,$2,'submitted',NULL,'pending',$3,$4,$5)`,
        [tenantId,created.id,input.reason,user.id,user.fullName],
      );
      return created;
    });
    await this.audit(user,tenantId,"hrms.leave.requested","leave_request",request.id,
      { fields:Object.keys(input) },ip);
    return request;
  }

  async decideLeaveRequest(user: CoreUser,id: string,input: LeaveDecisionInput,ip: string) {
    this.requireManager(user);
    // Managers decide through the review endpoint, which also blocks approving their own leave.
    if (user.role === "manager") throw new ForbiddenException("Review this request from Manager approvals.");
    const tenantId = this.requireTenant(user);
    const request = await this.tenantDb.withTenantTransaction(async (client) => {
      const found = await client.query(
        "SELECT status FROM leave_requests WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Leave request not found.");
      if (found.rows[0].status !== "pending") {
        throw new ConflictException("Only pending leave requests can be decided.");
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
      return updated.rows[0];
    });
    await this.audit(user,tenantId,`hrms.leave.${input.status}`,"leave_request",id,
      { fields:Object.keys(input) },ip);
    return request;
  }

  private requireTenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireManager(user: CoreUser) {
    this.requireTenant(user);
    // Managers limited to their team use the team endpoints; these lists cover everyone.
    if (user.role === "manager" && !managerSeesEveryone(user)) {
      throw new ForbiddenException("Your role can only see your own team’s attendance and leave.");
    }
    if (!this.requireTenant(user) || (!managers.has(user.role) && !hasAnyExplicitPermission(user, [
      "hrms.attendance.record", "hrms.attendance.edit", "hrms.attendance.manage",
      "hrms.leave.approve", "hrms.leave.manage",
    ]))) {
      throw new ForbiddenException("Only workspace administrators can manage attendance and leave.");
    }
  }

  private async audit(
    user: CoreUser,
    tenantId: string,
    action: string,
    entity: string,
    entityId: string,
    afterValue: Record<string, unknown>,
    ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,entityId,JSON.stringify(afterValue),ip],
    );
  }
}
