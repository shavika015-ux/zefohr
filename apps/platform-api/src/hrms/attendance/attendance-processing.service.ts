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
import {
  applyMissedPunchPolicy,
  calculateWorkedHours,
  deriveAttendanceDay,
  getAttendanceMarkThresholds,
  isEarlyDeparture,
  isLateArrival,
  type AttendanceMarkEvent,
} from "./attendance-day-engine.js";
import type {
  AttendanceEmployeeRequestInput,
  AttendanceProcessRangeInput,
  AttendanceProcessedListQuery,
  AttendanceRequestDecisionInput,
  AttendanceRequestListQuery,
} from "./attendance-processing.schema.js";
import { hasOwnRecordPermission, hasAnyExplicitPermission, hasExplicitPermission, managerSeesEveryone } from "../../security/user-permissions.js";
import {
  selectPolicyForEmployee,
  type ScopedAttendancePolicy,
} from "./attendance-policy-selection.js";

const selfServiceRoles = new Set(["employee", "manager"]);
const reviewerRoles = new Set(["owner", "admin", "hr_admin", "manager"]);
const organizationRoles = new Set(["owner", "admin", "hr_admin"]);

type EmployeeRow = {
  id: string;
  employee_code: string;
  full_name: string;
  employment_type: string;
  location_id: string | null;
  grade_id: string | null;
};
type AttendancePolicyRow = ScopedAttendancePolicy & {
  code: string;
  half_day_hours: number | string;
  full_day_hours: number | string;
  late_marks_to_half_day: number;
  late_mark_period_days: number;
  early_exit_grace_minutes: number;
  early_exit_marks_to_half_day: number;
  absent_below_hours: number | string | null;
  missed_punch_action: "review" | "absent";
};
type OvertimePolicyRow = ScopedAttendancePolicy & {
  code: string;
  overtime_enabled: boolean;
  overtime_max_hours_month: number | string | null;
  overtime_approval_required: boolean;
};
type ShiftRow = {
  id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  shift_type: string;
  rotation_cycle_weeks: number | null;
  working_days: boolean[];
  break_minutes: number;
  grace_minutes: number;
  half_day_hours: number | string;
};
type RosterRow = {
  employee_id: string;
  shift_ids: string[];
  starts_on: string;
  ends_on: string | null;
};
type AttendanceRow = {
  id: string;
  employee_id: string;
  work_date: string;
  status: "present" | "absent" | "half_day" | "work_from_home" | "on_leave";
  check_in_at: Date | string | null;
  check_out_at: Date | string | null;
};

function monthDates(period: string) {
  const [year, month] = period.split("-").map(Number);
  const count = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) =>
    `${period}-${String(index + 1).padStart(2, "0")}`);
}

function daysBetween(start: string, end: string) {
  const a = Date.parse(`${start.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${end.slice(0, 10)}T00:00:00Z`);
  return Math.floor((b - a) / 86_400_000);
}

function datesBetween(start: string, end: string) {
  const count = daysBetween(start, end) + 1;
  return Array.from({ length: count }, (_, index) => dateOffset(start, index));
}

function dateOffset(value: string, days: number) {
  const timestamp = Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
  return new Date(timestamp + days * 86_400_000).toISOString().slice(0, 10);
}

function shiftForEmployeeOnDate(
  employeeId: string,
  workDate: string,
  rostersByEmployee: Map<string, RosterRow[]>,
  shiftById: Map<string, ShiftRow>,
  defaultShift: ShiftRow | undefined,
) {
  const roster = (rostersByEmployee.get(employeeId) ?? []).find((item) =>
    item.starts_on <= workDate && (item.ends_on == null || item.ends_on >= workDate));
  if (!roster?.shift_ids?.length) return defaultShift;
  const firstShift = shiftById.get(roster.shift_ids[0]!);
  if (roster.shift_ids.length === 1) return firstShift;
  if (firstShift?.shift_type === "rotational" && firstShift.rotation_cycle_weeks) {
    const weekNumber = Math.floor(daysBetween(roster.starts_on, workDate) / 7);
    const cycleIndex = Math.floor(weekNumber / firstShift.rotation_cycle_weeks) % roster.shift_ids.length;
    return shiftById.get(roster.shift_ids[cycleIndex]!);
  }
  return firstShift;
}

function normalizedHours(value: unknown) {
  const hours = Number(value ?? 0);
  return Number.isFinite(hours) ? Math.round(hours * 100) / 100 : 0;
}

@Injectable()
export class AttendanceProcessingService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  async myRequests(user: CoreUser) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const employee = await this.findLinkedEmployee(client, tenantId, user);
      const result = await client.query(
        `SELECT r.id,r.request_type,r.work_date,r.hours,r.reason,r.status,
                r.decision_note,r.decided_at,r.created_at
         FROM core_attendance_requests r
         WHERE r.tenant_id=$1 AND r.employee_id=$2
         ORDER BY r.work_date DESC,r.created_at DESC,r.id DESC LIMIT 100`,
        [tenantId, employee.id],
      );
      return { employee, items: result.rows };
    });
  }

  /** The signed-in employee's own shifts for the current week, Sunday to Saturday. */
  async mySchedule(user: CoreUser) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await this.findLinkedEmployee(client, tenantId, user);
      const settingsResult = await client.query(
        `SELECT timezone,working_days,starts_at::text,ends_at::text,break_minutes,grace_minutes
         FROM core_work_settings WHERE tenant_id=$1`,
        [tenantId],
      );
      const settings = settingsResult.rows[0];
      const timezone = String(settings?.timezone ?? "Asia/Kolkata");
      const today = this.todayInTimeZone(timezone);
      const weekStart = dateOffset(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
      const weekEnd = dateOffset(weekStart, 6);
      const shifts = await client.query<ShiftRow & { is_default: boolean }>(
        `SELECT id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,working_days,
                break_minutes,grace_minutes,is_default
         FROM core_shifts WHERE tenant_id=$1 AND archived_at IS NULL`,
        [tenantId],
      );
      const rosters = await client.query<RosterRow>(
        `SELECT employee_id,shift_ids,starts_on::text,ends_on::text
         FROM core_shift_rosters
         WHERE tenant_id=$1 AND employee_id=$2 AND archived_at IS NULL
           AND starts_on<=$4::date AND (ends_on IS NULL OR ends_on>=$3::date)
         ORDER BY starts_on DESC,id DESC`,
        [tenantId, employee.id, weekStart, weekEnd],
      );
      const weeklyPolicy = await client.query<{ working_days: boolean[] }>(
        `SELECT policy.working_days
         FROM core_weekly_off_policy_locations assignment
         JOIN core_weekly_off_policies policy
           ON policy.tenant_id=assignment.tenant_id AND policy.id=assignment.policy_id
         WHERE assignment.tenant_id=$1 AND assignment.location_id=$2
           AND policy.archived_at IS NULL AND policy.status='active' LIMIT 1`,
        [tenantId, employee.location_id],
      );
      const holidays = await client.query<{ holiday_date: string; name: string }>(
        `SELECT holiday_date::text,name FROM core_holidays
         WHERE tenant_id=$1 AND archived_at IS NULL AND holiday_date BETWEEN $3::date AND $4::date
           AND (location_id IS NULL OR location_id=$2)
         ORDER BY holiday_date,name`,
        [tenantId, employee.location_id, weekStart, weekEnd],
      );
      const leave = await client.query<{ starts_on: string; ends_on: string }>(
        `SELECT starts_on::text,ends_on::text FROM leave_requests
         WHERE tenant_id=$1 AND employee_id=$2 AND status='approved'
           AND starts_on<=$4::date AND ends_on>=$3::date`,
        [tenantId, employee.id, weekStart, weekEnd],
      );
      const shiftById = new Map<string, ShiftRow>(shifts.rows.map((shift) => [shift.id, shift]));
      const defaultShift = shifts.rows.find((shift) => shift.is_default);
      const rostersByEmployee = new Map([[employee.id, rosters.rows]]);
      const days = datesBetween(weekStart, weekEnd).map((date) => {
        const shift = shiftForEmployeeOnDate(employee.id, date, rostersByEmployee, shiftById, defaultShift);
        // Same order of precedence as attendance processing; index 0 is Monday.
        const workingDays: boolean[] | undefined =
          weeklyPolicy.rows[0]?.working_days ?? shift?.working_days ?? settings?.working_days;
        const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
        const holiday = holidays.rows.find((item) => item.holiday_date === date);
        const type = holiday ? "holiday"
          : workingDays && !workingDays[weekday] ? "weekly_off"
            : leave.rows.some((item) => item.starts_on <= date && item.ends_on >= date) ? "leave" : "working";
        return {
          date,
          type,
          shift_name: shift?.name ?? null,
          starts_at: shift?.starts_at ?? settings?.starts_at ?? null,
          ends_at: shift?.ends_at ?? settings?.ends_at ?? null,
          break_minutes: shift?.break_minutes ?? settings?.break_minutes ?? null,
          grace_minutes: shift?.grace_minutes ?? settings?.grace_minutes ?? 0,
          holiday_name: holiday?.name ?? null,
        };
      });
      return { timezone, today, days };
    });
  }

  async requests(user: CoreUser, query: AttendanceRequestListQuery) {
    this.requireReviewer(user);
    const tenantId = this.requireTenant(user);
    const organizationWide = this.hasOrganizationAttendanceAccess(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      if (user.role === "manager" && !organizationWide) {
        const manager = await this.findLinkedEmployee(client, tenantId, user);
        const result = await client.query(
          `WITH RECURSIVE team(id) AS (
             SELECT e.id FROM core_employees e
              WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
             UNION
             SELECT e.id FROM core_employees e JOIN team t ON e.manager_id=t.id
              WHERE e.tenant_id=$1 AND e.status<>'terminated'
           )
           SELECT r.id,r.employee_id,r.request_type,r.work_date,r.hours,r.reason,r.status,
                  r.decision_note,r.submitted_by,r.decided_by,r.decided_at,r.created_at,
                  e.employee_code,e.full_name
           FROM core_attendance_requests r
           JOIN team t ON t.id=r.employee_id
           JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
           WHERE r.tenant_id=$1 AND ($3::text IS NULL OR r.status=$3)
              AND (r.submitted_by IS NULL OR r.submitted_by<>$5)
           ORDER BY r.status='pending' DESC,r.work_date DESC,r.created_at DESC LIMIT $4`,
          [tenantId, manager.id, query.status ?? null, query.limit, user.id],
        );
        return { items: result.rows };
      }
      const result = await client.query(
        `SELECT r.id,r.employee_id,r.request_type,r.work_date,r.hours,r.reason,r.status,
                r.decision_note,r.submitted_by,r.decided_by,r.decided_at,r.created_at,
                e.employee_code,e.full_name
         FROM core_attendance_requests r
         JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
         WHERE r.tenant_id=$1 AND ($2::text IS NULL OR r.status=$2)
           AND (r.submitted_by IS NULL OR r.submitted_by<>$4)
         ORDER BY r.status='pending' DESC,r.work_date DESC,r.created_at DESC LIMIT $3`,
        [tenantId, query.status ?? null, query.limit, user.id],
      );
      return { items: result.rows };
    });
  }

  async createRequest(user: CoreUser, input: AttendanceEmployeeRequestInput, ip: string) {
    this.requireSelfService(user);
    const tenantId = this.requireTenant(user);
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const employee = await this.findLinkedEmployee(client, tenantId, user);
      await this.requireOpenDate(client, tenantId, input.work_date);
      const today = await this.todayForTenant(client, tenantId);
      if (["comp_off", "overtime"].includes(input.request_type) && input.work_date > today) {
        throw new ConflictException("Comp-off and overtime requests must use today or an earlier work date.");
      }
      if (["on_duty", "work_from_home"].includes(input.request_type) && input.work_date < today) {
        throw new ConflictException("On-duty and work-from-home requests must be for today or a future date.");
      }
      const settings = await client.query(
        `SELECT timezone,overtime_enabled,overtime_max_hours_month,overtime_approval_required,
                overtime_eligible_employee_types,comp_off_enabled,comp_off_minimum_hours
         FROM core_work_settings WHERE tenant_id=$1`,
        [tenantId],
      );
      const work = settings.rows[0] ?? {};
      let overtimePolicy: OvertimePolicyRow | null = null;
      let policyApprovalRequired: boolean | undefined;
      if (input.request_type === "overtime") {
        overtimePolicy = await this.policyForEmployee<OvertimePolicyRow>(
          client,tenantId,"overtime",employee,
        );
        const enabled = overtimePolicy ? overtimePolicy.overtime_enabled : work.overtime_enabled;
        const eligibleTypes = work.overtime_eligible_employee_types;
        if (!enabled) throw new ConflictException("Overtime requests are not enabled by HR.");
        if (!overtimePolicy && eligibleTypes?.length &&
            !eligibleTypes.includes(employee.employment_type)) {
          throw new ConflictException("Your employment type is not eligible for overtime.");
        }
        policyApprovalRequired = overtimePolicy?.overtime_approval_required ??
          work.overtime_approval_required ?? true;
        await this.checkOvertimeCap(client, tenantId, employee.id, input.work_date, input.hours!,
          overtimePolicy ? overtimePolicy.overtime_max_hours_month : work.overtime_max_hours_month);
      }
      if (input.request_type === "comp_off") {
        if (!work.comp_off_enabled) throw new ConflictException("Comp-off requests are not enabled by HR.");
        if (input.hours! < Number(work.comp_off_minimum_hours)) {
          throw new ConflictException(`Comp-off requests need at least ${work.comp_off_minimum_hours} hours.`);
        }
      }
      const policySchemaReady = await this.policySchemaReady(client);
      const autoApproved = policySchemaReady &&
        input.request_type === "overtime" && policyApprovalRequired === false;
      const approvalNote = autoApproved
        ? `Automatically approved by ${overtimePolicy ? `overtime policy ${overtimePolicy.code}` : "workspace overtime settings"}.`
        : null;
      if (policySchemaReady) {
        const result = await client.query(
          `INSERT INTO core_attendance_requests
            (tenant_id,employee_id,request_type,work_date,hours,reason,status,decision_note,
             submitted_by,decided_by,decided_at,decision_source)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING id,request_type,work_date,hours,reason,status,decision_note,created_at`,
          [tenantId,employee.id,input.request_type,input.work_date,input.hours??null,input.reason,
            autoApproved?"approved":"pending",approvalNote,user.id,null,
            autoApproved?new Date():null,autoApproved?"policy":"manual"],
        );
        return { ...result.rows[0],decision_source:autoApproved?"policy":"manual" };
      }
      const result = await client.query(
        `INSERT INTO core_attendance_requests
          (tenant_id,employee_id,request_type,work_date,hours,reason,submitted_by)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING id,request_type,work_date,hours,reason,status,created_at`,
        [tenantId,employee.id,input.request_type,input.work_date,input.hours??null,input.reason,user.id],
      );
      return { ...result.rows[0],decision_source:"manual" };
    });
    await this.audit(user, tenantId,
      created.decision_source === "policy" ? "hrms.attendance.request_auto_approved" : "hrms.attendance.requested",
      "attendance_request", created.id,
      { request_type: input.request_type, work_date: input.work_date, decision_source: created.decision_source }, ip);
    return created;
  }

  async decideRequest(
    user: CoreUser,
    id: string,
    input: AttendanceRequestDecisionInput,
    ip: string,
  ) {
    this.requireReviewer(user);
    const tenantId = this.requireTenant(user);
    const reviewed = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const found = await client.query(
        `SELECT employee_id,request_type,work_date,hours,status,submitted_by
         FROM core_attendance_requests WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, id],
      );
      if (!found.rowCount) throw new NotFoundException("Attendance request not found.");
      const request = found.rows[0];
      if (request.status !== "pending") throw new ConflictException("Only pending requests can be reviewed.");
      if (request.submitted_by === user.id) throw new ConflictException("You cannot review your own request.");
      await this.requireOpenDate(client, tenantId, String(request.work_date).slice(0, 10));
      await this.requireTeamMember(client, tenantId, user, request.employee_id);
      if (input.status === "approved" && request.request_type === "overtime") {
        const settings = await client.query(
          `SELECT overtime_enabled,overtime_max_hours_month,overtime_eligible_employee_types
           FROM core_work_settings WHERE tenant_id=$1`,
          [tenantId],
        );
        const employee = await this.employeeForPolicy(client,tenantId,request.employee_id);
        const policy = await this.policyForEmployee<OvertimePolicyRow>(
          client,tenantId,"overtime",employee,
        );
        const enabled = policy ? policy.overtime_enabled : settings.rows[0]?.overtime_enabled;
        if (!enabled) {
          throw new ConflictException("Overtime was disabled before this request could be approved.");
        }
        if (!policy && settings.rows[0]?.overtime_eligible_employee_types?.length) {
          if (!settings.rows[0].overtime_eligible_employee_types.includes(employee.employment_type)) {
            throw new ConflictException("This employee is no longer eligible for overtime.");
          }
        }
        await this.checkOvertimeCap(
          client, tenantId, request.employee_id, String(request.work_date).slice(0, 10),
          Number(request.hours),
          policy ? policy.overtime_max_hours_month : settings.rows[0]?.overtime_max_hours_month,
          id,
        );
      }
      if (input.status === "approved" && request.request_type === "comp_off") {
        request.comp_off_days_credited = await this.creditCompOff(client, tenantId, user, request);
      }
      const result = await client.query(
        `UPDATE core_attendance_requests SET status=$3,decision_note=$4,
           decided_by=$5,decided_at=now(),updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,request_type,work_date,hours,status,decision_note,decided_by,decided_at`,
        [tenantId, id, input.status, input.decision_note ?? null, user.id],
      );
      return { ...result.rows[0], comp_off_days_credited: request.comp_off_days_credited ?? null };
    });
    await this.audit(user, tenantId, `hrms.attendance.request_${input.status}`, "attendance_request", id,
      {
        request_type: reviewed.request_type,
        employee_id: reviewed.employee_id,
        comp_off_days_credited: reviewed.comp_off_days_credited,
      }, ip);
    return reviewed;
  }

  async processDay(user: CoreUser, workDate: string, ip: string) {
    this.requireAttendanceManager(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const processed = await this.processDayWithClient(client, tenantId, user, workDate);
      return { work_date: workDate, ...processed };
    });
    await this.audit(user, tenantId, "hrms.attendance.day_processed", "attendance_day",
      `${tenantId}:${workDate}`, result, ip);
    return result;
  }

  async processRange(user: CoreUser, input: AttendanceProcessRangeInput, ip: string) {
    this.requireAttendanceManager(user);
    const tenantId = this.requireTenant(user);
    const dates = datesBetween(input.from_date, input.to_date);
    if (dates.length < 1 || dates.length > 31) {
      throw new ConflictException("Choose a date range of 31 days or less.");
    }
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const days = [];
      for (const workDate of dates) {
        days.push({
          work_date: workDate,
          ...(await this.processDayWithClient(client, tenantId, user, workDate)),
        });
      }
      const summary = days.reduce((total, day) => ({
        processed: total.processed + day.processed,
        unconfigured: total.unconfigured + day.unconfigured,
        absent: total.absent + day.absent,
        half_day: total.half_day + day.half_day,
        late: total.late + day.late,
        weekly_off: total.weekly_off + day.weekly_off,
        holidays: total.holidays + day.holidays,
      }), {
        processed: 0, unconfigured: 0, absent: 0, half_day: 0,
        late: 0, weekly_off: 0, holidays: 0,
      });
      return { from_date: input.from_date, to_date: input.to_date, summary, days };
    });
    await this.audit(user, tenantId, "hrms.attendance.range_processed", "attendance_range",
      `${tenantId}:${input.from_date}:${input.to_date}`, result, ip);
    return result;
  }

  async processedDay(user: CoreUser, query: AttendanceProcessedListQuery) {
    this.requireAttendanceViewer(user);
    const tenantId = this.requireTenant(user);
    const fromDate = query.from_date ?? query.work_date!;
    const toDate = query.to_date ?? query.work_date ?? fromDate;
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const scopeEmployee = ["manager", "employee"].includes(user.role) && !managerSeesEveryone(user)
        ? await this.findLinkedEmployee(client, tenantId, user)
        : null;
      const params: unknown[] = [tenantId, fromDate, toDate, query.search || null, query.limit + 1];
      let scope = "";
      if (scopeEmployee) {
        params.push(scopeEmployee.id);
        scope = user.role === "employee"
          ? " AND r.employee_id=$6"
          : ` AND (r.employee_id=$6 OR r.employee_id IN (
               WITH RECURSIVE team(id) AS (
                 SELECT e.id FROM core_employees e
                 WHERE e.tenant_id=$1 AND e.manager_id=$6 AND e.status<>'terminated'
                 UNION
                 SELECT e.id FROM core_employees e JOIN team t ON e.manager_id=t.id
                 WHERE e.tenant_id=$1 AND e.status<>'terminated'
               ) SELECT id FROM team
             ))`;
      }
      const result = await client.query(
        `SELECT r.employee_id,e.employee_code,e.full_name,r.work_date,r.day_status,
                r.payable_days,r.lop_days,r.overtime_hours,r.shift_id,s.name AS shift_name,
                r.calculation_snapshot,r.processed_at
         FROM core_attendance_daily_results r
         JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
         LEFT JOIN core_shifts s ON s.tenant_id=r.tenant_id AND s.id=r.shift_id
          WHERE r.tenant_id=$1 AND r.work_date BETWEEN $2 AND $3
            AND ($4::text IS NULL OR e.full_name ILIKE '%'||$4||'%'
                 OR e.employee_code ILIKE '%'||$4||'%')
           ${scope}
          ORDER BY r.work_date DESC,e.full_name,e.id LIMIT $5`,
        params,
      );
      const summaryParams: unknown[] = [tenantId, fromDate, toDate];
      let summaryScope = "";
      if (scopeEmployee) {
        summaryParams.push(scopeEmployee.id);
        summaryScope = user.role === "employee"
          ? " AND employee_id=$4"
          : ` AND (employee_id=$4 OR employee_id IN (
               WITH RECURSIVE team(id) AS (
                 SELECT e.id FROM core_employees e
                 WHERE e.tenant_id=$1 AND e.manager_id=$4 AND e.status<>'terminated'
                 UNION
                 SELECT e.id FROM core_employees e JOIN team t ON e.manager_id=t.id
                 WHERE e.tenant_id=$1 AND e.status<>'terminated'
               ) SELECT id FROM team
             ))`;
      }
      const summary = await client.query(
        `SELECT count(*)::integer AS processed,
                count(*) FILTER(WHERE day_status='unconfigured')::integer AS unconfigured,
                count(*) FILTER(WHERE day_status='absent')::integer AS absent,
                count(*) FILTER(WHERE day_status='half_day')::integer AS half_day,
                count(*) FILTER(WHERE day_status='late')::integer AS late,
                count(*) FILTER(WHERE day_status='weekly_off')::integer AS weekly_off,
                count(*) FILTER(WHERE day_status='holiday')::integer AS holidays
          FROM core_attendance_daily_results WHERE tenant_id=$1 AND work_date BETWEEN $2 AND $3 ${summaryScope}`,
        summaryParams,
      );
      const hasMore = result.rows.length > query.limit;
      return {
        work_date: toDate,
        from_date: fromDate,
        to_date: toDate,
        summary: summary.rows[0],
        items: result.rows.slice(0, query.limit),
        has_more: hasMore,
      };
    });
  }

  async closeMonth(user: CoreUser, period: string, ip: string) {
    this.requireAttendanceManager(user);
    if (user.accessLocationIds) {
      throw new ForbiddenException("Locking a month covers every location. Ask someone with access to all locations.");
    }
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenantId}:attendance-month-close:${period}`]);
      const existing = await client.query(
        `SELECT id,month_start,employee_count,payable_days,lop_days,overtime_hours,locked_by,locked_at
         FROM core_attendance_month_closures WHERE tenant_id=$1 AND month_start=$2::date`,
        [tenantId, `${period}-01`],
      );
      if (existing.rowCount) return { ...existing.rows[0], already_locked: true };

      const workSettings = await client.query(
        "SELECT timezone,overtime_max_hours_month FROM core_work_settings WHERE tenant_id=$1",
        [tenantId],
      );
      const timezone = String(workSettings.rows[0]?.timezone ?? "Asia/Kolkata");
      const today = this.todayInTimeZone(timezone);
      if (period >= today.slice(0, 7)) {
        throw new ConflictException("A month can be locked only after it has ended.");
      }
      const dates = monthDates(period);
      const start = dates[0]!;
      const end = dates.at(-1)!;
      const pending = await client.query(
        `SELECT
           (SELECT count(*)::integer FROM attendance_correction_requests
             WHERE tenant_id=$1 AND status='pending' AND work_date BETWEEN $2 AND $3) AS corrections,
           (SELECT count(*)::integer FROM leave_requests
             WHERE tenant_id=$1 AND status='pending' AND starts_on<=$3 AND ends_on>=$2) AS leaves,
           (SELECT count(*)::integer FROM core_attendance_requests
             WHERE tenant_id=$1 AND status='pending' AND work_date BETWEEN $2 AND $3) AS requests`,
        [tenantId, start, end],
      );
      const pendingCounts = pending.rows[0];
      if (Number(pendingCounts.corrections) || Number(pendingCounts.leaves) ||
          Number(pendingCounts.requests)) {
        throw new ConflictException({
          message: "Resolve all pending attendance corrections, leave applications, and attendance requests before locking this month.",
          pending: pendingCounts,
        });
      }

      for (const workDate of dates) {
        await this.processDayWithClient(client, tenantId, user, workDate);
      }
      const unresolved = await client.query(
        `SELECT count(*)::integer AS count FROM core_attendance_daily_results
         WHERE tenant_id=$1 AND work_date BETWEEN $2 AND $3 AND day_status='unconfigured'`,
        [tenantId, start, end],
      );
      if (Number(unresolved.rows[0]?.count)) {
        throw new ConflictException({
          message: "Set up shifts or resolve attendance/leave records for unconfigured employee-days before locking.",
          unconfigured_days: Number(unresolved.rows[0].count),
        });
      }
      const overtimeCap = workSettings.rows[0]?.overtime_max_hours_month;
      if (overtimeCap !== null && overtimeCap !== undefined) {
        const overCap = await client.query(
          `SELECT e.employee_code,e.full_name,sum(r.overtime_hours)::numeric(10,2) AS overtime_hours
           FROM core_attendance_daily_results r
           JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
           WHERE r.tenant_id=$1 AND r.work_date BETWEEN $2 AND $3
           GROUP BY e.id,e.employee_code,e.full_name
           HAVING sum(r.overtime_hours)>$4
           LIMIT 25`,
          [tenantId, start, end, overtimeCap],
        );
        if (overCap.rowCount) {
          throw new ConflictException({
            message: "Approved overtime exceeds the current monthly cap for one or more employees.",
            employees: overCap.rows,
          });
        }
      }
      const totals = await client.query(
        `SELECT count(DISTINCT employee_id)::integer AS employee_count,
                COALESCE(sum(payable_days),0)::numeric(10,2) AS payable_days,
                COALESCE(sum(lop_days),0)::numeric(10,2) AS lop_days,
                COALESCE(sum(overtime_hours),0)::numeric(10,2) AS overtime_hours
         FROM core_attendance_daily_results
         WHERE tenant_id=$1 AND work_date BETWEEN $2 AND $3`,
        [tenantId, start, end],
      );
      const inserted = await client.query(
        `INSERT INTO core_attendance_month_closures
          (tenant_id,month_start,employee_count,payable_days,lop_days,overtime_hours,locked_by)
         VALUES($1,$2::date,$3,$4,$5,$6,$7)
         RETURNING id,month_start,employee_count,payable_days,lop_days,overtime_hours,locked_by,locked_at`,
        [tenantId, start, totals.rows[0].employee_count, totals.rows[0].payable_days,
          totals.rows[0].lop_days, totals.rows[0].overtime_hours, user.id],
      );
      await client.query(
        `INSERT INTO core_attendance_month_employee_totals
          (tenant_id,closure_id,employee_id,payable_days,lop_days,overtime_hours)
         SELECT $1,$2,r.employee_id,sum(r.payable_days),sum(r.lop_days),sum(r.overtime_hours)
         FROM core_attendance_daily_results r
         WHERE r.tenant_id=$1 AND r.work_date BETWEEN $3 AND $4
         GROUP BY r.employee_id`,
        [tenantId, inserted.rows[0].id, start, end],
      );
      return { ...inserted.rows[0], already_locked: false };
    });
    await this.audit(user, tenantId, "hrms.attendance.month_locked", "attendance_month_close",
      result.id ?? `${tenantId}:${period}`, { period, already_locked: result.already_locked }, ip);
    return result;
  }

  async monthClose(user: CoreUser, period: string) {
    this.requireAttendanceViewer(user);
    if (!organizationRoles.has(user.role) && user.role !== "payroll_admin" && !hasAnyExplicitPermission(user, [
      "hrms.payroll.view", "hrms.payroll.create", "hrms.payroll.edit", "hrms.payroll.lock",
    ])) {
      throw new ForbiddenException("Only HR administrators or payroll roles can view monthly payroll attendance totals.");
    }
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireProcessingSchema(client);
      const closure = await client.query(
        `SELECT id,month_start,employee_count,payable_days,lop_days,overtime_hours,locked_by,locked_at
         FROM core_attendance_month_closures WHERE tenant_id=$1 AND month_start=$2::date`,
        [tenantId, `${period}-01`],
      );
      if (!closure.rowCount) {
        return { period, locked: false, preview: await this.monthPreview(client, tenantId, period) };
      }
      const employees = await client.query(
        `SELECT t.employee_id,e.employee_code,e.full_name,t.payable_days,t.lop_days,t.overtime_hours
         FROM core_attendance_month_employee_totals t
         JOIN core_employees e ON e.tenant_id=t.tenant_id AND e.id=t.employee_id
         WHERE t.tenant_id=$1 AND t.closure_id=$2
         ORDER BY e.full_name,e.id LIMIT 5000`,
        [tenantId, closure.rows[0].id],
      );
      return { period, locked: true, closure: closure.rows[0], employees: employees.rows };
    });
  }

  async payrollAttendance(user: CoreUser, period: string) {
    if (!["owner", "admin", "payroll_admin"].includes(user.role) &&
        !hasExplicitPermission(user, "hrms.payroll.view") &&
        !hasExplicitPermission(user, "hrms.payroll.create") &&
        !hasExplicitPermission(user, "hrms.payroll.edit")) {
      throw new ForbiddenException("Payroll access is required to view attendance totals.");
    }
    this.requireTenant(user);
    return this.monthClose(user, period);
  }

  private async monthPreview(client: PoolClient, tenantId: string, period: string) {
    const dates = monthDates(period);
    const result = await client.query(
      `SELECT count(*)::integer AS processed,
              count(*) FILTER(WHERE day_status='unconfigured')::integer AS unconfigured,
              COALESCE(sum(payable_days),0)::numeric(10,2) AS payable_days,
              COALESCE(sum(lop_days),0)::numeric(10,2) AS lop_days,
              COALESCE(sum(overtime_hours),0)::numeric(10,2) AS overtime_hours
       FROM core_attendance_daily_results
       WHERE tenant_id=$1 AND work_date BETWEEN $2 AND $3`,
      [tenantId, dates[0], dates.at(-1)],
    );
    const pending = await client.query(
      `SELECT
         (SELECT count(*)::integer FROM attendance_correction_requests
           WHERE tenant_id=$1 AND status='pending' AND work_date BETWEEN $2 AND $3) AS corrections,
         (SELECT count(*)::integer FROM leave_requests
           WHERE tenant_id=$1 AND status='pending' AND starts_on<=$3 AND ends_on>=$2) AS leaves,
         (SELECT count(*)::integer FROM core_attendance_requests
           WHERE tenant_id=$1 AND status='pending' AND work_date BETWEEN $2 AND $3) AS requests`,
      [tenantId, dates[0], dates.at(-1)],
    );
    return { ...result.rows[0], pending: pending.rows[0] };
  }

  private async processDayWithClient(
    client: PoolClient,
    tenantId: string,
    user: CoreUser,
    workDate: string,
  ) {
    await this.requireProcessingSchema(client);
    const period = workDate.slice(0, 7);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      [`${tenantId}:attendance-month-close:${period}`]);
    await this.requireOpenDate(client, tenantId, workDate);
    const settingsResult = await client.query(
      `SELECT timezone,working_days,starts_at::text,ends_at::text,break_minutes,
              grace_minutes,half_day_hours,full_day_hours,absent_below_hours,
              late_marks_to_half_day,late_mark_period_days,
              early_exit_grace_minutes,early_exit_marks_to_half_day,missed_punch_action
       FROM core_work_settings WHERE tenant_id=$1`,
      [tenantId],
    );
    const settings = settingsResult.rows[0];
    if (!settings) throw new ConflictException("Configure the work schedule before processing attendance.");
    const timezone = String(settings.timezone || "Asia/Kolkata");
    const attendancePolicies = await this.policyRows<AttendancePolicyRow>(client,tenantId,"attendance");
    const maximumPolicyPeriod = Math.max(
      1,
      Number(settings.late_mark_period_days ?? 30),
      ...attendancePolicies.map((policy) => Number(policy.late_mark_period_days)),
    );
    const markPeriodStart = dateOffset(workDate, 1 - maximumPolicyPeriod);
    const employees = await client.query<EmployeeRow>(
      `SELECT e.id,e.employee_code,e.full_name,e.employment_type,e.location_id,d.grade_id
       FROM core_employees e
       LEFT JOIN core_designations d ON d.tenant_id=e.tenant_id AND d.id=e.designation_id
       WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
       ORDER BY e.id`,
      [tenantId],
    );
    const attendancePolicyByEmployee = new Map<string,AttendancePolicyRow|null>();
    for (const employee of employees.rows) {
      const selected = selectPolicyForEmployee(attendancePolicies,employee);
      if (selected.ambiguous) {
        throw new ConflictException(
          `Attendance policies have the same priority for employee ${employee.employee_code}.`,
        );
      }
      attendancePolicyByEmployee.set(employee.id,selected.policy);
    }
    const shifts = await client.query<ShiftRow>(
      `SELECT id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,
              working_days,break_minutes,grace_minutes,half_day_hours
       FROM core_shifts WHERE tenant_id=$1 AND archived_at IS NULL`,
      [tenantId],
    );
    const shiftById = new Map(shifts.rows.map((shift) => [shift.id, shift]));
    const defaultShift = await client.query<ShiftRow>(
      `SELECT id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,
              working_days,break_minutes,grace_minutes,half_day_hours
       FROM core_shifts WHERE tenant_id=$1 AND archived_at IS NULL AND is_default=true LIMIT 1`,
      [tenantId],
    );
    const rosters = await client.query<RosterRow>(
      `SELECT employee_id,shift_ids,starts_on::text,ends_on::text
       FROM core_shift_rosters
       WHERE tenant_id=$1 AND archived_at IS NULL AND starts_on<=$2::date
         AND (ends_on IS NULL OR ends_on>=$3::date)
       ORDER BY starts_on DESC,id DESC`,
      [tenantId, workDate, markPeriodStart],
    );
    const rostersByEmployee = new Map<string, RosterRow[]>();
    for (const roster of rosters.rows) {
      const employeeRosters = rostersByEmployee.get(roster.employee_id) ?? [];
      employeeRosters.push(roster);
      rostersByEmployee.set(roster.employee_id, employeeRosters);
    }
    const weeklyPolicies = await client.query(
      `SELECT assignment.location_id,policy.working_days
       FROM core_weekly_off_policy_locations assignment
       JOIN core_weekly_off_policies policy
         ON policy.tenant_id=assignment.tenant_id AND policy.id=assignment.policy_id
       WHERE assignment.tenant_id=$1 AND policy.archived_at IS NULL AND policy.status='active'`,
      [tenantId],
    );
    const weeklyByLocation = new Map<string, boolean[]>(
      weeklyPolicies.rows.map((row) => [row.location_id, row.working_days]),
    );
    const holidays = await client.query(
      `SELECT location_id,name FROM core_holidays
       WHERE tenant_id=$1 AND archived_at IS NULL AND holiday_date=$2`,
      [tenantId, workDate],
    );
    const records = await client.query<AttendanceRow>(
      `SELECT id,employee_id,work_date::text,status,check_in_at,check_out_at
       FROM attendance_records
       WHERE tenant_id=$1 AND work_date BETWEEN $2::date AND $3::date`,
      [tenantId, markPeriodStart, workDate],
    );
    const recordByEmployee = new Map(records.rows
      .filter((row) => row.work_date === workDate)
      .map((row) => [row.employee_id, row]));
    const employeeIds = new Set(employees.rows.map((employee) => employee.id));
    const markEventsByEmployee = new Map<string, AttendanceMarkEvent[]>();
    for (const record of records.rows) {
      if (record.status !== "present" || !employeeIds.has(record.employee_id)) continue;
      const assignedShift = shiftForEmployeeOnDate(
        record.employee_id, record.work_date, rostersByEmployee, shiftById, defaultShift.rows[0],
      );
      const late = isLateArrival(
        record.check_in_at,
        String(assignedShift?.starts_at ?? settings.starts_at),
        Number(assignedShift?.grace_minutes ?? settings.grace_minutes),
        timezone,
      );
      const earlyExit = isEarlyDeparture(
        record.check_out_at,
        String(assignedShift?.starts_at ?? settings.starts_at),
        String(assignedShift?.ends_at ?? settings.ends_at),
        Number(attendancePolicyByEmployee.get(record.employee_id)?.early_exit_grace_minutes ??
          settings.early_exit_grace_minutes),
        timezone,
      );
      if (!late && !earlyExit) continue;
      const employeeEvents = markEventsByEmployee.get(record.employee_id) ?? [];
      employeeEvents.push({ work_date: record.work_date, late, early_exit: earlyExit });
      markEventsByEmployee.set(record.employee_id, employeeEvents);
    }
    const markThresholdsByEmployee = new Map(employees.rows.map((employee) => {
      const policy = attendancePolicyByEmployee.get(employee.id);
      return [employee.id,getAttendanceMarkThresholds(
        markEventsByEmployee.get(employee.id) ?? [],
        workDate,
        Number(policy?.late_mark_period_days ?? settings.late_mark_period_days ?? 30),
        Number(policy?.late_marks_to_half_day ?? settings.late_marks_to_half_day ?? 0),
        Number(policy?.early_exit_marks_to_half_day ?? settings.early_exit_marks_to_half_day ?? 0),
      )] as const;
    }));
    const leaveRequests = await client.query(
      `SELECT l.employee_id,t.code
       FROM leave_requests l
       JOIN core_leave_types t ON t.tenant_id=l.tenant_id AND t.code=l.leave_type
       WHERE l.tenant_id=$1 AND l.status='approved'
         AND l.starts_on<=$2 AND l.ends_on>=$2`,
      [tenantId, workDate],
    );
    const leaveByEmployee = new Map<string, string>(
      leaveRequests.rows.map((row) => [row.employee_id, row.code]),
    );
    const requests = await client.query(
      `SELECT employee_id,request_type,sum(COALESCE(hours,0))::numeric AS hours
       FROM core_attendance_requests
       WHERE tenant_id=$1 AND status='approved' AND work_date=$2
       GROUP BY employee_id,request_type`,
      [tenantId, workDate],
    );
    const requestsByEmployee = new Map<string, Map<string, number>>();
    for (const row of requests.rows) {
      const map = requestsByEmployee.get(row.employee_id) ?? new Map<string, number>();
      map.set(row.request_type, normalizedHours(row.hours));
      requestsByEmployee.set(row.employee_id, map);
    }
    const weekday = (new Date(`${workDate}T00:00:00Z`).getUTCDay() + 6) % 7;
    const values: Array<{
      employee_id: string; day_status: string; payable_days: number; lop_days: number;
      overtime_hours: number; shift_id: string | null; source_record_id: string | null;
      calculation_snapshot: Record<string, unknown>;
    }> = [];
    for (const employee of employees.rows) {
      const attendancePolicy = attendancePolicyByEmployee.get(employee.id);
      const shift = shiftForEmployeeOnDate(
        employee.id, workDate, rostersByEmployee, shiftById, defaultShift.rows[0],
      );
      const workingDays = employee.location_id
        ? weeklyByLocation.get(employee.location_id) ?? shift?.working_days ?? settings.working_days
        : shift?.working_days ?? settings.working_days;
      const isScheduled = Boolean(workingDays?.[weekday]);
      const isHoliday = holidays.rows.some((holiday) =>
        holiday.location_id == null || holiday.location_id === employee.location_id);
      const isWeeklyOff = !isScheduled;
      const record = recordByEmployee.get(employee.id);
      const requestTypes = requestsByEmployee.get(employee.id);
      const workedHours = record
        ? calculateWorkedHours(record.check_in_at, record.check_out_at,
          Number(shift?.break_minutes ?? settings.break_minutes))
        : null;
      const originalManualStatus = record?.status ?? null;
      const missedPunchPolicy = applyMissedPunchPolicy(
        originalManualStatus,
        Boolean(record?.check_in_at),
        Boolean(record?.check_out_at),
        (attendancePolicy?.missed_punch_action ?? settings.missed_punch_action) === "absent"
          ? "absent" : "review",
      );
      const manualStatus = missedPunchPolicy.status;
      const markThresholds = markThresholdsByEmployee.get(employee.id)!;
      const hasWorkedTime = Boolean(record && ["present", "half_day", "work_from_home"].includes(record.status)) ||
        Boolean(requestTypes?.has("on_duty") || requestTypes?.has("work_from_home"));
      const day = deriveAttendanceDay({
        scheduled: isScheduled,
        shiftConfigured: Boolean(shift || settingsResult.rowCount),
        holiday: isHoliday,
        weeklyOff: isWeeklyOff,
        leaveCode: leaveByEmployee.get(employee.id) ?? null,
        approvedOnDuty: Boolean(requestTypes?.has("on_duty")),
        approvedWorkFromHome: Boolean(requestTypes?.has("work_from_home")),
        manualStatus,
        workedHours,
        halfDayHours: Number(attendancePolicy?.half_day_hours ??
          shift?.half_day_hours ?? settings.half_day_hours),
        fullDayHours: Number(attendancePolicy?.full_day_hours ?? settings.full_day_hours),
        absentBelowHours: (attendancePolicy?.absent_below_hours ?? settings.absent_below_hours) == null
          ? null : Number(attendancePolicy?.absent_below_hours ?? settings.absent_below_hours),
        markThresholdHalfDay: originalManualStatus === "present" &&
          (markThresholds.late_threshold_triggered || markThresholds.early_exit_threshold_triggered),
        late: originalManualStatus === "present" && markThresholds.late_today,
        overtimeHours: hasWorkedTime ? requestTypes?.get("overtime") ?? 0 : 0,
      });
      values.push({
        employee_id: employee.id,
        ...day,
        shift_id: shift?.id ?? null,
        source_record_id: record?.id ?? null,
        calculation_snapshot: {
          scheduled: isScheduled,
          holiday: isHoliday,
          weekly_off: isWeeklyOff,
          shift_configured: Boolean(shift || settingsResult.rowCount),
          manual_status: originalManualStatus,
          effective_manual_status: manualStatus,
          approved_leave_code: leaveByEmployee.get(employee.id) ?? null,
          shift_name: shift?.name ?? null,
          worked_hours: workedHours,
          approved_on_duty: Boolean(requestTypes?.has("on_duty")),
          approved_work_from_home: Boolean(requestTypes?.has("work_from_home")),
          late: markThresholds.late_today,
          early_exit: markThresholds.early_exit_today,
          late_marks_in_period: markThresholds.late_marks_in_period,
          early_exit_marks_in_period: markThresholds.early_exit_marks_in_period,
          late_threshold_triggered: markThresholds.late_threshold_triggered,
          early_exit_threshold_triggered: markThresholds.early_exit_threshold_triggered,
          missed_punch_forced_absent: missedPunchPolicy.forced_absent,
          attendance_policy_id: attendancePolicy?.id ?? null,
          attendance_policy_code: attendancePolicy?.code ?? null,
          attendance_policy_values: attendancePolicy ? {
            half_day_hours: Number(attendancePolicy.half_day_hours),
            full_day_hours: Number(attendancePolicy.full_day_hours),
            late_marks_to_half_day: attendancePolicy.late_marks_to_half_day,
            late_mark_period_days: attendancePolicy.late_mark_period_days,
            early_exit_grace_minutes: attendancePolicy.early_exit_grace_minutes,
            early_exit_marks_to_half_day: attendancePolicy.early_exit_marks_to_half_day,
            absent_below_hours: attendancePolicy.absent_below_hours == null
              ? null : Number(attendancePolicy.absent_below_hours),
            missed_punch_action: attendancePolicy.missed_punch_action,
          } : null,
        },
      });
    }
    await client.query(
      "DELETE FROM core_attendance_daily_results WHERE tenant_id=$1 AND work_date=$2",
      [tenantId, workDate],
    );
    for (let offset = 0; offset < values.length; offset += 100) {
      const chunk = values.slice(offset, offset + 100);
      const params: unknown[] = [];
      const rows = chunk.map((row, index) => {
        const base = index * 11;
        params.push(tenantId, row.employee_id, workDate, row.day_status, row.payable_days,
          row.lop_days, row.overtime_hours, row.shift_id, row.source_record_id,
          JSON.stringify(row.calculation_snapshot), user.id);
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10}::jsonb,$${base + 11})`;
      });
      await client.query(
        `INSERT INTO core_attendance_daily_results
          (tenant_id,employee_id,work_date,day_status,payable_days,lop_days,overtime_hours,
           shift_id,source_record_id,calculation_snapshot,processed_by)
         VALUES ${rows.join(",")}
         ON CONFLICT(tenant_id,employee_id,work_date) DO UPDATE SET
           day_status=EXCLUDED.day_status,payable_days=EXCLUDED.payable_days,
           lop_days=EXCLUDED.lop_days,overtime_hours=EXCLUDED.overtime_hours,
           shift_id=EXCLUDED.shift_id,source_record_id=EXCLUDED.source_record_id,
           calculation_snapshot=EXCLUDED.calculation_snapshot,
           processed_by=EXCLUDED.processed_by,processed_at=now()`,
        params,
      );
    }
    return {
      processed: values.length,
      unconfigured: values.filter((row) => row.day_status === "unconfigured").length,
      absent: values.filter((row) => row.day_status === "absent").length,
      half_day: values.filter((row) => row.day_status === "half_day").length,
      late: values.filter((row) => row.day_status === "late").length,
      weekly_off: values.filter((row) => row.day_status === "weekly_off").length,
      holidays: values.filter((row) => row.day_status === "holiday").length,
    };
  }

  private async checkOvertimeCap(
    client: PoolClient,
    tenantId: string,
    employeeId: string,
    workDate: string,
    requestedHours: number,
    capValue: unknown,
    excludeRequestId?: string,
  ) {
    if (capValue == null) return;
    const period = workDate.slice(0, 7);
    const result = await client.query(
      `SELECT COALESCE(sum(hours),0)::numeric AS hours
       FROM core_attendance_requests
       WHERE tenant_id=$1 AND employee_id=$2 AND request_type='overtime'
         AND status IN ('pending','approved') AND work_date>=$3::date
         AND work_date<($3::date+interval '1 month')
         AND id<>COALESCE($4::uuid,'00000000-0000-0000-0000-000000000000'::uuid)`,
      [tenantId, employeeId, `${period}-01`, excludeRequestId ?? null],
    );
    if (Number(result.rows[0]?.hours ?? 0) + requestedHours > Number(capValue)) {
      throw new ConflictException(`The monthly overtime cap is ${capValue} hours.`);
    }
  }

  private async creditCompOff(
    client: PoolClient,
    tenantId: string,
    user: CoreUser,
    request: Record<string, unknown>,
  ) {
    const settings = await client.query(
      `SELECT full_day_hours,comp_off_enabled,comp_off_minimum_hours
       FROM core_work_settings WHERE tenant_id=$1`,
      [tenantId],
    );
    const work = settings.rows[0];
    if (!work?.comp_off_enabled || Number(request.hours) < Number(work.comp_off_minimum_hours)) {
      throw new ConflictException("Comp-off settings no longer permit this request.");
    }
    const leaveType = await client.query(
      `SELECT id FROM core_leave_types WHERE tenant_id=$1 AND code='comp_off' AND archived_at IS NULL`,
      [tenantId],
    );
    if (!leaveType.rowCount) throw new ConflictException("Add an active Comp-off leave type before approving this request.");
    const fullDayHours = Number(work.full_day_hours);
    if (!Number.isFinite(fullDayHours) || fullDayHours <= 0) {
      throw new ConflictException("Set full-day working hours before granting comp-off.");
    }
    await client.query(
      `INSERT INTO core_employee_leave_balances
        (tenant_id,employee_id,leave_type_id,accrual_start_on,opening_balance,created_by,updated_by)
       VALUES($1,$2,$3,$4::date,0,$5,$5)
       ON CONFLICT(tenant_id,employee_id,leave_type_id) DO NOTHING`,
      [tenantId, request.employee_id, leaveType.rows[0].id, request.work_date, user.id],
    );
    const credit = Math.round((Number(request.hours) / fullDayHours) * 100) / 100;
    await client.query(
      `INSERT INTO core_leave_balance_adjustments
        (tenant_id,employee_id,leave_type_id,effective_on,amount,reason,created_by)
       VALUES($1,$2,$3,$4::date,$5,$6,$7)`,
      [tenantId, request.employee_id, leaveType.rows[0].id, request.work_date, credit,
        `Approved comp-off request for ${request.hours} hours.`, user.id],
    );
    return credit;
  }

  private async requireOpenDate(client: PoolClient, tenantId: string, workDate: string) {
    const result = await client.query(
      `SELECT 1 FROM core_attendance_month_closures
       WHERE tenant_id=$1 AND month_start=date_trunc('month',$2::date)::date LIMIT 1`,
      [tenantId, workDate],
    );
    if (result.rowCount) throw new ConflictException("This attendance month is already locked.");
  }

  private async requireProcessingSchema(client: PoolClient) {
    const result = await client.query(`SELECT
      to_regclass('public.core_attendance_requests') IS NOT NULL
      AND to_regclass('public.core_attendance_daily_results') IS NOT NULL
      AND to_regclass('public.core_attendance_month_closures') IS NOT NULL
      AND to_regclass('public.core_attendance_month_employee_totals') IS NOT NULL AS ready`);
    if (result.rows[0]?.ready !== true) {
      throw new ConflictException("Attendance processing is waiting for the approved tenant database migration.");
    }
  }

  private async findLinkedEmployee(client: PoolClient, tenantId: string, user: CoreUser) {
    if (!user.email) throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const result = await client.query<EmployeeRow>(
      `SELECT e.id,e.employee_code,e.full_name,e.employment_type,e.location_id,d.grade_id
       FROM core_employees e
       LEFT JOIN core_designations d ON d.tenant_id=e.tenant_id AND d.id=e.designation_id
         WHERE e.tenant_id=$1 AND lower(e.work_email)=lower($2)
           AND e.status<>'terminated' ORDER BY e.id LIMIT 2`,
      [tenantId, user.email.trim()],
    );
    if (result.rows.length !== 1) {
      throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    }
    return result.rows[0]!;
  }

  private async employeeForPolicy(client: PoolClient,tenantId: string,employeeId: string): Promise<EmployeeRow> {
    const result = await client.query<EmployeeRow>(
      `SELECT e.id,e.employee_code,e.full_name,e.employment_type,e.location_id,d.grade_id
       FROM core_employees e
       LEFT JOIN core_designations d ON d.tenant_id=e.tenant_id AND d.id=e.designation_id
         WHERE e.tenant_id=$1 AND e.id=$2`,
      [tenantId,employeeId],
    );
    if (!result.rowCount) throw new NotFoundException("Employee not found.");
    return result.rows[0]!;
  }

  private async policyRows<T extends ScopedAttendancePolicy>(
    client: PoolClient,
    tenantId: string,
    type: "attendance" | "overtime",
  ): Promise<T[]> {
    const ready = await client.query(
      "SELECT to_regclass('public.core_attendance_policy_masters') IS NOT NULL AS ready",
    );
    if (!ready.rows[0]?.ready) return [];
    const result = await client.query<T & { policy_type: string }>(
      `SELECT id,policy_type,code,employee_types,grade_ids,location_ids,
              half_day_hours,full_day_hours,late_marks_to_half_day,late_mark_period_days,
              early_exit_grace_minutes,early_exit_marks_to_half_day,absent_below_hours,
              missed_punch_action,overtime_enabled,overtime_max_hours_month,
              overtime_approval_required
       FROM core_attendance_policy_masters
       WHERE tenant_id=$1 AND policy_type=$2 AND status='active' AND archived_at IS NULL`,
      [tenantId,type],
    );
    return result.rows as T[];
  }

  private async policySchemaReady(client: PoolClient) {
    const result = await client.query(
      "SELECT to_regclass('public.core_attendance_policy_masters') IS NOT NULL AS ready",
    );
    return result.rows[0]?.ready === true;
  }

  private async policyForEmployee<T extends ScopedAttendancePolicy>(
    client: PoolClient,
    tenantId: string,
    type: "attendance" | "overtime",
    employee: EmployeeRow,
  ): Promise<T|null> {
    const policies = await this.policyRows<T>(client,tenantId,type);
    const selected = selectPolicyForEmployee(policies,employee);
    if (selected.ambiguous) {
      throw new ConflictException("This employee matches more than one equally specific attendance policy.");
    }
    return selected.policy;
  }

  private async requireTeamMember(
    client: PoolClient,
    tenantId: string,
    user: CoreUser,
    employeeId: string,
  ) {
    if (organizationRoles.has(user.role) || this.hasOrganizationAttendanceAccess(user)) return;
    if (user.role !== "manager") throw new ForbiddenException("Only a manager or HR administrator can review requests.");
    const manager = await this.findLinkedEmployee(client, tenantId, user);
    const result = await client.query(
      `WITH RECURSIVE team(id) AS (
         SELECT e.id FROM core_employees e
         WHERE e.tenant_id=$1 AND e.manager_id=$2 AND e.status<>'terminated'
         UNION
         SELECT e.id FROM core_employees e JOIN team t ON e.manager_id=t.id
         WHERE e.tenant_id=$1 AND e.status<>'terminated'
       )
       SELECT EXISTS(SELECT 1 FROM team WHERE id=$3) AS allowed`,
      [tenantId, manager.id, employeeId],
    );
    if (!result.rows[0]?.allowed) throw new ForbiddenException("This request is outside your reporting team.");
  }

  private async todayForTenant(client: PoolClient, tenantId: string) {
    const result = await client.query("SELECT timezone FROM core_work_settings WHERE tenant_id=$1", [tenantId]);
    return this.todayInTimeZone(String(result.rows[0]?.timezone ?? "Asia/Kolkata"));
  }

  private todayInTimeZone(timeZone: string) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  private hasOrganizationAttendanceAccess(user: CoreUser) {
    return organizationRoles.has(user.role) || managerSeesEveryone(user) ||
      hasExplicitPermission(user, "hrms.attendance.manage");
  }

  private requireSelfService(user: CoreUser) {
    if (!selfServiceRoles.has(user.role) && !hasOwnRecordPermission(user, [
      "hrms.attendance.correct", "hrms.attendance.view",
    ])) {
      throw new ForbiddenException("Attendance self-service is not available for this account.");
    }
  }

  private requireReviewer(user: CoreUser) {
    if (!reviewerRoles.has(user.role) && !hasExplicitPermission(user, "hrms.attendance.approve")) {
      throw new ForbiddenException("You cannot review attendance requests.");
    }
  }

  private requireAttendanceViewer(user: CoreUser) {
    if (!["owner", "admin", "hr_admin", "manager", "employee", "payroll_admin"].includes(user.role) &&
        !hasAnyExplicitPermission(user, ["hrms.attendance.view", "hrms.attendance.manage", "hrms.payroll.view"])) {
      throw new ForbiddenException("You do not have access to attendance results.");
    }
  }

  private requireAttendanceManager(user: CoreUser) {
    if (user.role === "manager" ||
        (!this.hasOrganizationAttendanceAccess(user) &&
        !hasExplicitPermission(user, "hrms.payroll.lock"))) {
      throw new ForbiddenException("Attendance management access is required.");
    }
  }

  private requireTenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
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
      [user.id, tenantId, action, entity, entityId, JSON.stringify(afterValue), ip],
    );
  }
}
