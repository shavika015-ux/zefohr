import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";
import type { AttendancePolicyInput, OvertimePolicyInput } from "./attendance-policies.schema.js";
import { isAmbiguousPolicyScope, type ScopedAttendancePolicy } from "./attendance-policy-selection.js";

const adminRoles = new Set(["owner","admin","hr_admin"]);
type PolicyType = "attendance" | "overtime";
type PolicyInput = AttendancePolicyInput | OvertimePolicyInput;

@Injectable()
export class AttendancePoliciesService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async list(user: CoreUser) {
    const tenantId = this.requireManager(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      if (!await this.schemaReady(client)) {
        return { ready: false, attendance_policies: [], overtime_policies: [], grades: [], locations: [] };
      }
      const [policies, grades, locations] = await Promise.all([
        client.query(
          `SELECT id,policy_type,code,name,employee_types,grade_ids,location_ids,status,
                  half_day_hours,full_day_hours,late_marks_to_half_day,late_mark_period_days,
                  early_exit_grace_minutes,early_exit_marks_to_half_day,absent_below_hours,
                  missed_punch_action,overtime_enabled,overtime_weekday_multiplier,
                  overtime_weekend_multiplier,overtime_holiday_multiplier,overtime_max_hours_month,
                  overtime_approval_required,
                  archived_at,created_at,updated_at
           FROM core_attendance_policy_masters WHERE tenant_id=$1
           ORDER BY policy_type,archived_at NULLS FIRST,status,name,id`,
          [tenantId],
        ),
        client.query(
          `SELECT id,code,name FROM core_grades
           WHERE tenant_id=$1 AND status='active' ORDER BY name,id`,
          [tenantId],
        ),
        client.query(
          `SELECT id,code,name FROM core_locations
           WHERE tenant_id=$1 AND archived_at IS NULL ORDER BY name,id`,
          [tenantId],
        ),
      ]);
      return {
        ready: true,
        attendance_policies: policies.rows.filter((row) => row.policy_type === "attendance"),
        overtime_policies: policies.rows.filter((row) => row.policy_type === "overtime"),
        grades: grades.rows,
        locations: locations.rows,
      };
    });
  }

  createAttendance(user: CoreUser, input: AttendancePolicyInput) {
    return this.create(user, "attendance", input);
  }

  createOvertime(user: CoreUser, input: OvertimePolicyInput) {
    return this.create(user, "overtime", input);
  }

  updateAttendance(user: CoreUser, id: string, input: AttendancePolicyInput) {
    return this.update(user, "attendance", id, input);
  }

  updateOvertime(user: CoreUser, id: string, input: OvertimePolicyInput) {
    return this.update(user, "overtime", id, input);
  }

  archive(user: CoreUser, type: PolicyType, id: string) {
    return this.setArchived(user, type, id, true);
  }

  restore(user: CoreUser, type: PolicyType, id: string) {
    return this.setArchived(user, type, id, false);
  }

  async audit(user: CoreUser, type: PolicyType, id: string) {
    const tenantId = this.requireManager(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const exists = await client.query(
        `SELECT 1 FROM core_attendance_policy_masters
         WHERE tenant_id=$1 AND id=$2 AND policy_type=$3`,
        [tenantId,id,type],
      );
      if (!exists.rowCount) throw new NotFoundException("Attendance policy not found.");
      const result = await client.query(
        `SELECT id,action,actor_user_id,changed_fields,before_value,after_value,created_at
         FROM core_master_audit
         WHERE tenant_id=$1 AND master_key=$2 AND record_id=$3
         ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId,`attendance-${type}-policies`,id],
      );
      return { items: result.rows };
    });
  }

  private async create(user: CoreUser, type: PolicyType, input: PolicyInput) {
    const tenantId = this.requireManager(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      await this.validateScope(client,tenantId,input);
      if (input.status === "active") await this.assertNoAmbiguousPolicy(client,tenantId,type,input);
      let result;
      if (type === "attendance") {
        const attendanceInput = input as AttendancePolicyInput;
        result = await client.query(
          `INSERT INTO core_attendance_policy_masters
            (tenant_id,policy_type,code,name,employee_types,grade_ids,location_ids,status,
             half_day_hours,full_day_hours,late_marks_to_half_day,late_mark_period_days,
             early_exit_grace_minutes,early_exit_marks_to_half_day,absent_below_hours,
             missed_punch_action,created_by,updated_by)
           VALUES($1,'attendance',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)
           RETURNING *`,
          [tenantId,attendanceInput.code,attendanceInput.name,attendanceInput.employee_types,
            attendanceInput.grade_ids,attendanceInput.location_ids,attendanceInput.status,
            attendanceInput.half_day_hours,attendanceInput.full_day_hours,
            attendanceInput.late_marks_to_half_day,attendanceInput.late_mark_period_days,
            attendanceInput.early_exit_grace_minutes,attendanceInput.early_exit_marks_to_half_day,
            attendanceInput.absent_below_hours,attendanceInput.missed_punch_action,user.id],
        );
      } else {
        const overtimeInput = input as OvertimePolicyInput;
        result = await client.query(
          `INSERT INTO core_attendance_policy_masters
            (tenant_id,policy_type,code,name,employee_types,grade_ids,location_ids,status,
             overtime_enabled,overtime_weekday_multiplier,overtime_weekend_multiplier,
             overtime_holiday_multiplier,overtime_max_hours_month,overtime_approval_required,
             created_by,updated_by)
           VALUES($1,'overtime',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)
           RETURNING *`,
          [tenantId,overtimeInput.code,overtimeInput.name,overtimeInput.employee_types,
            overtimeInput.grade_ids,overtimeInput.location_ids,overtimeInput.status,
            overtimeInput.enabled,overtimeInput.weekday_multiplier,overtimeInput.weekend_multiplier,
            overtimeInput.holiday_multiplier,overtimeInput.maximum_hours_per_month,
            overtimeInput.approval_required,user.id],
        );
      }
      const after = result.rows[0];
      await this.writeAudit(client,user,tenantId,type,after.id,"created",null,after,Object.keys(input));
      return after;
    });
  }

  private async update(user: CoreUser, type: PolicyType, id: string, input: PolicyInput) {
    const tenantId = this.requireManager(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const beforeResult = await client.query(
        `SELECT * FROM core_attendance_policy_masters
         WHERE tenant_id=$1 AND id=$2 AND policy_type=$3 AND archived_at IS NULL FOR UPDATE`,
        [tenantId,id,type],
      );
      const before = beforeResult.rows[0];
      if (!before) throw new NotFoundException("Active attendance policy not found.");
      await this.validateScope(client,tenantId,input);
      if (input.status === "active") await this.assertNoAmbiguousPolicy(client,tenantId,type,input,id);
      let result;
      if (type === "attendance") {
        const attendanceInput = input as AttendancePolicyInput;
        result = await client.query(
          `UPDATE core_attendance_policy_masters SET code=$3,name=$4,employee_types=$5,
             grade_ids=$6,location_ids=$7,status=$8,half_day_hours=$9,full_day_hours=$10,
             late_marks_to_half_day=$11,late_mark_period_days=$12,early_exit_grace_minutes=$13,
             early_exit_marks_to_half_day=$14,absent_below_hours=$15,missed_punch_action=$16,
             updated_by=$17,updated_at=now()
           WHERE tenant_id=$1 AND id=$2
           RETURNING *`,
          [tenantId,id,attendanceInput.code,attendanceInput.name,attendanceInput.employee_types,
            attendanceInput.grade_ids,attendanceInput.location_ids,attendanceInput.status,
            attendanceInput.half_day_hours,attendanceInput.full_day_hours,
            attendanceInput.late_marks_to_half_day,attendanceInput.late_mark_period_days,
            attendanceInput.early_exit_grace_minutes,attendanceInput.early_exit_marks_to_half_day,
            attendanceInput.absent_below_hours,attendanceInput.missed_punch_action,user.id],
        );
      } else {
        const overtimeInput = input as OvertimePolicyInput;
        result = await client.query(
          `UPDATE core_attendance_policy_masters SET code=$3,name=$4,employee_types=$5,
             grade_ids=$6,location_ids=$7,status=$8,overtime_enabled=$9,
             overtime_weekday_multiplier=$10,overtime_weekend_multiplier=$11,
             overtime_holiday_multiplier=$12,overtime_max_hours_month=$13,
             overtime_approval_required=$14,updated_by=$15,updated_at=now()
           WHERE tenant_id=$1 AND id=$2
           RETURNING *`,
          [tenantId,id,overtimeInput.code,overtimeInput.name,overtimeInput.employee_types,
            overtimeInput.grade_ids,overtimeInput.location_ids,overtimeInput.status,
            overtimeInput.enabled,overtimeInput.weekday_multiplier,overtimeInput.weekend_multiplier,
            overtimeInput.holiday_multiplier,overtimeInput.maximum_hours_per_month,
            overtimeInput.approval_required,user.id],
        );
      }
      const after = result.rows[0];
      await this.writeAudit(client,user,tenantId,type,id,"updated",before,after,Object.keys(input));
      return after;
    });
  }

  private async setArchived(user: CoreUser, type: PolicyType, id: string, archived: boolean) {
    const tenantId = this.requireManager(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const beforeResult = await client.query(
        `SELECT * FROM core_attendance_policy_masters
         WHERE tenant_id=$1 AND id=$2 AND policy_type=$3 FOR UPDATE`,
        [tenantId,id,type],
      );
      const before = beforeResult.rows[0];
      if (!before) throw new NotFoundException("Attendance policy not found.");
      if (archived && before.archived_at) throw new NotFoundException("Active attendance policy not found.");
      if (!archived && !before.archived_at) throw new NotFoundException("Archived attendance policy not found.");
      if (!archived && before.status === "active") {
        await this.assertNoAmbiguousPolicy(client,tenantId,type,before,id);
      }
      const after = (await client.query(
        `UPDATE core_attendance_policy_masters SET archived_at=$3,archived_by=$4,
           updated_by=$4,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING *`,
        [tenantId,id,archived?new Date():null,archived?user.id:null],
      )).rows[0];
      await this.writeAudit(client,user,tenantId,type,id,archived?"archived":"restored",before,after,
        ["archived_at","archived_by"]);
      return after;
    });
  }

  private async validateScope(
    client: PoolClient,
    tenantId: string,
    input: Pick<PolicyInput,"employee_types"|"grade_ids"|"location_ids">,
  ) {
    if (input.grade_ids.length) {
      const grades = await client.query(
        `SELECT id FROM core_grades WHERE tenant_id=$1 AND status='active' AND id=ANY($2::uuid[])`,
        [tenantId,input.grade_ids],
      );
      if (grades.rowCount !== input.grade_ids.length) throw new ConflictException("Choose active grades from this workspace.");
    }
    if (input.location_ids.length) {
      const locations = await client.query(
        `SELECT id FROM core_locations WHERE tenant_id=$1 AND archived_at IS NULL AND id=ANY($2::uuid[])`,
        [tenantId,input.location_ids],
      );
      if (locations.rowCount !== input.location_ids.length) {
        throw new ConflictException("Choose active locations from this workspace.");
      }
    }
  }

  private async assertNoAmbiguousPolicy(
    client: PoolClient,
    tenantId: string,
    type: PolicyType,
    input: Pick<PolicyInput,"employee_types"|"grade_ids"|"location_ids">,
    excludeId?: string,
  ) {
    const rows = await client.query(
      `SELECT id,employee_types,grade_ids,location_ids FROM core_attendance_policy_masters
       WHERE tenant_id=$1 AND policy_type=$2 AND status='active' AND archived_at IS NULL
         AND id IS DISTINCT FROM $3::uuid`,
      [tenantId,type,excludeId??null],
    );
    const candidate = {
      id: excludeId ?? "new-policy",
      employee_types: input.employee_types,
      grade_ids: input.grade_ids,
      location_ids: input.location_ids,
    };
    const conflict = rows.rows.some((row) => isAmbiguousPolicyScope(candidate,row as ScopedAttendancePolicy));
    if (conflict) {
      throw new ConflictException(
        "This policy overlaps another policy with the same scope priority. Make the scopes distinct or more specific.",
      );
    }
  }

  private async writeAudit(
    client: PoolClient,
    user: CoreUser,
    tenantId: string,
    type: PolicyType,
    id: string,
    action: string,
    before: unknown,
    after: Record<string, unknown>,
    fields: string[],
  ) {
    await client.query(
      `INSERT INTO core_master_audit
        (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::text[])`,
      [tenantId,`attendance-${type}-policies`,id,user.id,action,
        before?JSON.stringify(before):null,JSON.stringify(after),fields],
    );
  }

  private async schemaReady(client: PoolClient) {
    const result = await client.query(
      "SELECT to_regclass('public.core_attendance_policy_masters') IS NOT NULL AS ready",
    );
    return result.rows[0]?.ready === true;
  }

  private async requireSchema(client: PoolClient) {
    if (!await this.schemaReady(client)) {
      throw new ConflictException("Attendance policy setup is waiting for its approved tenant database migration.");
    }
  }

  private requireManager(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    if (!adminRoles.has(user.role) && !hasExplicitPermission(user,"hrms.attendance.manage")) {
      throw new ForbiddenException("Only authorized workspace members can manage attendance policies.");
    }
    return user.tenantId;
  }
}
