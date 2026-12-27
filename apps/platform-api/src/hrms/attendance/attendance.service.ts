import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import type {
  AttendanceListQuery,
  AttendanceRecordInput,
  AttendanceUpdateInput,
  WorkHolidayInput,
  WorkSettingsInput,
  WorkShiftInput,
} from "./attendance.schema.js";
import { hasAnyExplicitPermission, managerSeesEveryone } from "../../security/user-permissions.js";

const managers = new Set(["owner", "admin", "hr_admin"]);
const defaultTimeZone = "Asia/Kolkata";
const currentLocalDate = (timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
};

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  summary(user: CoreUser, requestedDate?: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const workDate = requestedDate ?? await this.currentWorkDate(client, tenantId);
      const result = await client.query(
        `SELECT
           (SELECT count(*)::integer FROM core_employees
            WHERE tenant_id=$1 AND status IN ('active','on_leave')) AS active_employees,
           count(*) FILTER (WHERE a.status IN ('present','work_from_home'))::integer AS present,
           count(*) FILTER (WHERE a.status='absent')::integer AS absent,
           count(*) FILTER (WHERE a.status='half_day')::integer AS half_day,
           count(*) FILTER (WHERE a.status='on_leave')::integer AS on_leave,
           count(a.id)::integer AS marked
         FROM core_employees e
         LEFT JOIN attendance_records a
           ON a.tenant_id=e.tenant_id AND a.employee_id=e.id AND a.work_date=$2
         WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')`,
        [tenantId, workDate],
      );
      return { work_date: workDate, ...result.rows[0] };
    });
  }

  attendance(user: CoreUser, query: AttendanceListQuery) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const defaultDate = query.work_date ?? query.from_date ?? query.to_date ??
        await this.currentWorkDate(client, tenantId);
      const fromDate = query.from_date ?? query.work_date ?? query.to_date ?? defaultDate;
      const toDate = query.to_date ?? query.work_date ?? query.from_date ?? defaultDate;
      const result = await client.query(
        `SELECT a.id,a.employee_id,a.work_date,a.status,a.check_in_at,a.check_out_at,a.note,a.capture_method,
                a.created_at,a.updated_at,e.employee_code,e.full_name,e.job_title,
                d.name AS department_name
         FROM attendance_records a
         JOIN core_employees e ON e.tenant_id=a.tenant_id AND e.id=a.employee_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE a.tenant_id=$1 AND a.work_date >= $2 AND a.work_date <= $3
           AND ($4::uuid IS NULL OR a.employee_id=$4)
           AND ($5::text IS NULL OR a.status=$5)
           AND ($6::text IS NULL OR e.full_name ILIKE '%'||$6||'%'
                OR e.employee_code ILIKE '%'||$6||'%')
         ORDER BY a.work_date DESC,e.full_name,e.id LIMIT $7`,
        [tenantId, fromDate, toDate, query.employee_id ?? null, query.status ?? null,
          query.search || null, query.limit + 1],
      );
      const hasMore = result.rows.length > query.limit;
      return {
        work_date: toDate,
        from_date: fromDate,
        to_date: toDate,
        items: result.rows.slice(0, query.limit),
        has_more: hasMore,
      };
    });
  }

  async recordAttendance(user: CoreUser, input: AttendanceRecordInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const record = await this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await client.query(
        "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId, input.employee_id],
      );
      if (!employee.rowCount) throw new NotFoundException("Employee not found.");
      const result = await client.query(
        `INSERT INTO attendance_records
          (tenant_id,employee_id,work_date,status,check_in_at,check_out_at,note,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)
         ON CONFLICT(tenant_id,employee_id,work_date) DO UPDATE SET
           status=EXCLUDED.status,check_in_at=EXCLUDED.check_in_at,
           check_out_at=EXCLUDED.check_out_at,note=EXCLUDED.note,
           updated_by=EXCLUDED.updated_by,updated_at=now()
         RETURNING id,employee_id,work_date,status,check_in_at,check_out_at,note,created_at,updated_at`,
        [tenantId,input.employee_id,input.work_date,input.status,input.check_in_at ?? null,
          input.check_out_at ?? null,input.note ?? null,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.attendance.recorded","attendance_record",record.id,
      { fields:Object.keys(input) },ip);
    return record;
  }

  async updateAttendance(
    user: CoreUser,
    id: string,
    input: AttendanceUpdateInput,
    ip: string,
  ) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const record = await this.tenantDb.withTenantTransaction(async (client) => {
      const found = await client.query(
        `SELECT employee_id,work_date,status,check_in_at,check_out_at,note
         FROM attendance_records WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Attendance record not found.");
      const merged = { ...found.rows[0], ...input };
      if (merged.check_out_at && !merged.check_in_at) {
        throw new ConflictException("A check-out needs a check-in time.");
      }
      if (["absent","on_leave"].includes(merged.status) &&
          (merged.check_in_at || merged.check_out_at)) {
        throw new ConflictException("Absent and on-leave days cannot have punch times.");
      }
      if (input.employee_id) {
        const employee = await client.query(
          "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2",
          [tenantId,input.employee_id],
        );
        if (!employee.rowCount) throw new NotFoundException("Employee not found.");
      }
      const result = await client.query(
        `UPDATE attendance_records SET employee_id=$3,work_date=$4,status=$5,
           check_in_at=$6,check_out_at=$7,note=$8,updated_by=$9,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,work_date,status,check_in_at,check_out_at,note,created_at,updated_at`,
        [tenantId,id,merged.employee_id,merged.work_date,merged.status,
          merged.check_in_at,merged.check_out_at,merged.note,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.attendance.updated","attendance_record",id,
      { fields:Object.keys(input) },ip);
    return record;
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

  private async currentWorkDate(client: PoolClient, tenantId: string) {
    const settings = await client.query<{ timezone: string }>(
      "SELECT timezone FROM core_work_settings WHERE tenant_id=$1",
      [tenantId],
    );
    return currentLocalDate(settings.rows[0]?.timezone ?? defaultTimeZone);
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
}
