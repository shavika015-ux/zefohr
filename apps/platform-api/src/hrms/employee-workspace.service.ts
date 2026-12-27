import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantDbService } from "../database/tenant-db.service.js";
import { hasExplicitPermission } from "../security/user-permissions.js";
import type { CoreUser } from "./core/core.service.js";
import type {
  OpeningCreate, PostCreate, ProfileExtras, ProjectCreate, Referral, TimeEntry, TimesheetDecision,
} from "./employee-workspace.schema.js";

const hrRoles = new Set(["owner", "admin", "hr_admin"]);
const extrasColumns = ["about_me", "tags", "seating_location", "phone_extension"] as const;
type Me = { id: string; manager_name: string | null };

/** What people keep about their own work: profile extras, time, timesheets, jobs and announcements. */
@Injectable()
export class EmployeeWorkspaceService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  myExtras(user: CoreUser) {
    return this.asEmployee(user, async (client, tenantId, me) => (await client.query(
      `SELECT about_me,tags,seating_location,phone_extension
       FROM core_employee_profile_extras WHERE tenant_id=$1 AND employee_id=$2`,
      [tenantId, me.id],
    )).rows[0] ?? { about_me: null, tags: [], seating_location: null, phone_extension: null });
  }

  async saveMyExtras(user: CoreUser, input: ProfileExtras, ip: string) {
    const fields = extrasColumns.filter((field) => input[field] !== undefined);
    const saved = await this.asEmployee(user, async (client, tenantId, me) => {
      const result = await client.query(
        `INSERT INTO core_employee_profile_extras(tenant_id,employee_id,updated_by,${fields.join(",")})
         VALUES($1,$2,$3,${fields.map((_, index) => `$${index + 4}`).join(",")})
         ON CONFLICT (tenant_id,employee_id) DO UPDATE SET updated_by=EXCLUDED.updated_by,updated_at=now(),
           ${fields.map((field) => `${field}=EXCLUDED.${field}`).join(",")}
         RETURNING about_me,tags,seating_location,phone_extension`,
        [tenantId, me.id, user.id, ...fields.map((field) => input[field])],
      );
      return { id: me.id, row: result.rows[0] };
    });
    await this.audit(user, "hrms.employee.profile_extras.updated", "employee", saved.id, { fields }, ip);
    return saved.row;
  }

  posts(user: CoreUser, kind: "post" | "policy") {
    return this.inTenant(user, async (client, tenantId) => ({
      can_manage: this.isHr(user),
      items: (await client.query(
        `SELECT id,title,body,author_name,created_at FROM core_workspace_posts
         WHERE tenant_id=$1 AND kind=$2 AND archived_at IS NULL ORDER BY created_at DESC,id LIMIT 100`,
        [tenantId, kind],
      )).rows,
    }));
  }

  async createPost(user: CoreUser, input: PostCreate, ip: string) {
    this.requireHr(user);
    const id = randomUUID();
    await this.inTenant(user, (client, tenantId) => client.query(
      `INSERT INTO core_workspace_posts(tenant_id,id,kind,title,body,author_name,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [tenantId, id, input.kind, input.title, input.body, user.fullName || "HR Team", user.id],
    ));
    await this.audit(user, `hrms.workspace.${input.kind}.created`, "workspace_post", id, { title: input.title }, ip);
    return { id };
  }

  async archivePost(user: CoreUser, id: string, ip: string) {
    this.requireHr(user);
    await this.inTenant(user, async (client, tenantId) => {
      const result = await client.query(
        "UPDATE core_workspace_posts SET archived_at=now() WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
        [tenantId, id],
      );
      if (!result.rowCount) throw new NotFoundException("This post was not found.");
    });
    await this.audit(user, "hrms.workspace.post.archived", "workspace_post", id, {}, ip);
    return { id };
  }

  myTime(user: CoreUser) {
    return this.asEmployee(user, async (client, tenantId, me) => {
      const today = await this.today(client, tenantId);
      const entries = await client.query(
        `SELECT t.id,t.project_id,p.name AS project_name,t.work_date::text,t.minutes,t.task,t.is_billable
         FROM core_time_entries t JOIN core_projects p ON p.tenant_id=t.tenant_id AND p.id=t.project_id
         WHERE t.tenant_id=$1 AND t.employee_id=$2 AND t.work_date>=$3::date-100
         ORDER BY t.work_date DESC,t.created_at DESC,t.id`,
        [tenantId, me.id, today],
      );
      const projects = await client.query(
        "SELECT id,name,is_billable FROM core_projects WHERE tenant_id=$1 AND status='active' ORDER BY name", [tenantId],
      );
      const timesheets = await client.query(
        `SELECT id,week_start::text,total_minutes,status,comment,submitted_at,decided_at
         FROM core_timesheets WHERE tenant_id=$1 AND employee_id=$2 ORDER BY week_start DESC LIMIT 20`,
        [tenantId, me.id],
      );
      return {
        today, approver: me.manager_name, can_manage_projects: this.isHr(user),
        entries: entries.rows, projects: projects.rows, timesheets: timesheets.rows,
      };
    });
  }

  addTimeEntry(user: CoreUser, input: TimeEntry) {
    return this.asEmployee(user, async (client, tenantId, me) => {
      await this.lockTime(client, tenantId, me.id);
      if (input.work_date > await this.today(client, tenantId)) throw new ConflictException("Time cannot be logged for a future date.");
      await this.requireOpenWeek(client, tenantId, me.id, input.work_date);
      const project = await client.query(
        "SELECT 1 FROM core_projects WHERE tenant_id=$1 AND id=$2 AND status='active'", [tenantId, input.project_id],
      );
      if (!project.rowCount) throw new NotFoundException("Choose an active project.");
      const logged = await client.query<{ minutes: number }>(
        `SELECT COALESCE(sum(minutes),0)::integer AS minutes FROM core_time_entries
         WHERE tenant_id=$1 AND employee_id=$2 AND work_date=$3::date`,
        [tenantId, me.id, input.work_date],
      );
      if (logged.rows[0]!.minutes + input.minutes > 1440) throw new ConflictException("A day cannot have more than 24 hours logged.");
      const id = randomUUID();
      await client.query(
        `INSERT INTO core_time_entries(tenant_id,id,employee_id,project_id,work_date,minutes,task,is_billable,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [tenantId, id, me.id, input.project_id, input.work_date, input.minutes, input.task, input.is_billable, user.id],
      );
      return { id };
    });
  }

  removeTimeEntry(user: CoreUser, id: string) {
    return this.asEmployee(user, async (client, tenantId, me) => {
      await this.lockTime(client, tenantId, me.id);
      const entry = await client.query<{ work_date: string }>(
        "SELECT work_date::text FROM core_time_entries WHERE tenant_id=$1 AND employee_id=$2 AND id=$3", [tenantId, me.id, id],
      );
      if (!entry.rows[0]) throw new NotFoundException("This time log was not found.");
      await this.requireOpenWeek(client, tenantId, me.id, entry.rows[0].work_date);
      await client.query("DELETE FROM core_time_entries WHERE tenant_id=$1 AND employee_id=$2 AND id=$3", [tenantId, me.id, id]);
      return { id };
    });
  }

  async createProject(user: CoreUser, input: ProjectCreate, ip: string) {
    this.requireHr(user);
    const id = randomUUID();
    await this.inTenant(user, (client, tenantId) => client.query(
      "INSERT INTO core_projects(tenant_id,id,name,is_billable,created_by) VALUES($1,$2,$3,$4,$5)",
      [tenantId, id, input.name, input.is_billable, user.id],
    ));
    await this.audit(user, "hrms.project.created", "project", id, input, ip);
    return { id };
  }

  async submitTimesheet(user: CoreUser, weekStart: string, ip: string) {
    const id = await this.asEmployee(user, async (client, tenantId, me) => {
      await this.lockTime(client, tenantId, me.id);
      await this.requireOpenWeek(client, tenantId, me.id, weekStart);
      const total = await client.query<{ minutes: number }>(
        `SELECT COALESCE(sum(minutes),0)::integer AS minutes FROM core_time_entries
         WHERE tenant_id=$1 AND employee_id=$2 AND work_date BETWEEN $3::date AND $3::date+6`,
        [tenantId, me.id, weekStart],
      );
      if (!total.rows[0]!.minutes) throw new ConflictException("Log some project time for this week before submitting it.");
      const result = await client.query<{ id: string }>(
        `INSERT INTO core_timesheets(tenant_id,employee_id,week_start,total_minutes) VALUES($1,$2,$3,$4)
         ON CONFLICT (tenant_id,employee_id,week_start) DO UPDATE SET status='submitted',submitted_at=now(),
           total_minutes=EXCLUDED.total_minutes,comment=NULL,decided_by=NULL,decided_at=NULL
         RETURNING id`,
        [tenantId, me.id, weekStart, total.rows[0]!.minutes],
      );
      return result.rows[0]!.id;
    });
    await this.audit(user, "hrms.timesheet.submitted", "timesheet", id, { week_start: weekStart }, ip);
    return { id };
  }

  /** HR sees every timesheet; other people see those of their direct reports. Nobody sees their own here. */
  timesheets(user: CoreUser, status: string) {
    return this.inTenant(user, async (client, tenantId) => {
      const me = await this.linked(client, tenantId, user);
      if (!me && !this.isHr(user)) return { items: [] };
      const result = await client.query(
        `SELECT t.id,e.employee_code,e.full_name,t.week_start::text,t.total_minutes,t.status,t.submitted_at,t.decided_at
         FROM core_timesheets t JOIN core_employees e ON e.tenant_id=t.tenant_id AND e.id=t.employee_id
         WHERE t.tenant_id=$1 AND t.status=$2 AND e.id IS DISTINCT FROM $3::uuid AND ($4 OR e.manager_id=$3::uuid)
         ORDER BY t.submitted_at DESC,t.id LIMIT 100`,
        [tenantId, status, me?.id ?? null, this.isHr(user)],
      );
      return { items: result.rows };
    });
  }

  async decideTimesheet(user: CoreUser, id: string, input: TimesheetDecision, ip: string) {
    await this.inTenant(user, async (client, tenantId) => {
      const me = await this.linked(client, tenantId, user);
      const found = await client.query<{ employee_id: string; manager_id: string | null; status: string }>(
        `SELECT t.employee_id,e.manager_id,t.status FROM core_timesheets t
         JOIN core_employees e ON e.tenant_id=t.tenant_id AND e.id=t.employee_id
         WHERE t.tenant_id=$1 AND t.id=$2 FOR UPDATE OF t`,
        [tenantId, id],
      );
      const sheet = found.rows[0];
      if (!sheet || !(this.isHr(user) || (me && sheet.manager_id === me.id))) throw new NotFoundException("This timesheet was not found.");
      if (me?.id === sheet.employee_id) throw new ForbiddenException("You cannot decide on your own timesheet.");
      if (sheet.status !== "submitted") throw new ConflictException("This timesheet has already been decided.");
      await client.query(
        "UPDATE core_timesheets SET status=$3,comment=$4,decided_by=$5,decided_at=now() WHERE tenant_id=$1 AND id=$2",
        [tenantId, id, input.status, input.comment ?? null, user.id],
      );
    });
    await this.audit(user, `hrms.timesheet.${input.status}`, "timesheet", id, {}, ip);
    return { id };
  }

  jobs(user: CoreUser) {
    return this.asEmployee(user, async (client, tenantId, me) => {
      const openings = await client.query(
        `SELECT o.id,o.title,o.department,o.location,o.employment_type,o.description,o.status,o.created_at,
                s.opening_id IS NOT NULL AS saved
         FROM recruitment_openings o
         LEFT JOIN recruitment_saved_openings s ON s.tenant_id=o.tenant_id AND s.opening_id=o.id AND s.employee_id=$2
         WHERE o.tenant_id=$1 AND (o.status='open' OR s.opening_id IS NOT NULL)
         ORDER BY o.created_at DESC,o.id LIMIT 200`,
        [tenantId, me.id],
      );
      const referrals = await client.query(
        `SELECT id,full_name,position_title,stage,applied_on::text FROM recruitment_candidates
         WHERE tenant_id=$1 AND referred_by_employee_id=$2 ORDER BY applied_on DESC,created_at DESC,id LIMIT 200`,
        [tenantId, me.id],
      );
      return { can_manage: this.canRecruit(user), openings: openings.rows, referrals: referrals.rows };
    });
  }

  async createOpening(user: CoreUser, input: OpeningCreate, ip: string) {
    this.requireRecruiter(user);
    const id = randomUUID();
    await this.inTenant(user, (client, tenantId) => client.query(
      `INSERT INTO recruitment_openings(tenant_id,id,title,department,location,employment_type,description,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenantId, id, input.title, input.department ?? null, input.location ?? null, input.employment_type, input.description ?? null, user.id],
    ));
    await this.audit(user, "hrms.recruitment.opening.created", "recruitment_opening", id, { title: input.title }, ip);
    return { id };
  }

  async closeOpening(user: CoreUser, id: string, ip: string) {
    this.requireRecruiter(user);
    await this.inTenant(user, async (client, tenantId) => {
      const result = await client.query(
        "UPDATE recruitment_openings SET status='closed' WHERE tenant_id=$1 AND id=$2 AND status='open'", [tenantId, id],
      );
      if (!result.rowCount) throw new NotFoundException("This opening was not found.");
    });
    await this.audit(user, "hrms.recruitment.opening.closed", "recruitment_opening", id, {}, ip);
    return { id };
  }

  saveOpening(user: CoreUser, id: string, saved: boolean) {
    return this.asEmployee(user, async (client, tenantId, me) => {
      if (saved) {
        const opening = await client.query("SELECT 1 FROM recruitment_openings WHERE tenant_id=$1 AND id=$2 AND status='open'", [tenantId, id]);
        if (!opening.rowCount) throw new NotFoundException("This opening was not found.");
        await client.query(
          "INSERT INTO recruitment_saved_openings(tenant_id,employee_id,opening_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [tenantId, me.id, id],
        );
      } else {
        await client.query("DELETE FROM recruitment_saved_openings WHERE tenant_id=$1 AND employee_id=$2 AND opening_id=$3", [tenantId, me.id, id]);
      }
      return { saved };
    });
  }

  async refer(user: CoreUser, openingId: string, input: Referral, ip: string) {
    const id = randomUUID();
    await this.asEmployee(user, async (client, tenantId, me) => {
      const opening = await client.query<{ title: string }>(
        "SELECT title FROM recruitment_openings WHERE tenant_id=$1 AND id=$2 AND status='open'", [tenantId, openingId],
      );
      if (!opening.rows[0]) throw new NotFoundException("This opening was not found.");
      await client.query(
        `INSERT INTO recruitment_candidates
           (tenant_id,id,full_name,email,phone,position_title,source,notes,opening_id,referred_by_employee_id,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,'Employee referral',$7,$8,$9,$10,$10)`,
        [tenantId, id, input.full_name, input.email, input.phone ?? null, opening.rows[0].title, input.notes ?? null, openingId, me.id, user.id],
      );
    });
    await this.audit(user, "hrms.recruitment.candidate.referred", "recruitment_candidate", id, { opening_id: openingId }, ip);
    return { id };
  }

  private isHr(user: CoreUser) { return hrRoles.has(user.role) || hasExplicitPermission(user, "hrms.employees.edit"); }
  private canRecruit(user: CoreUser) { return hrRoles.has(user.role) || hasExplicitPermission(user, "hrms.recruitment.create"); }
  private requireHr(user: CoreUser) {
    if (!this.isHr(user)) throw new ForbiddenException("Only HR administrators can change this.");
  }
  private requireRecruiter(user: CoreUser) {
    if (!this.canRecruit(user)) throw new ForbiddenException("Only HR administrators can change job openings.");
  }

  private inTenant<T>(user: CoreUser, work: (client: PoolClient, tenantId: string) => Promise<T>) {
    const tenantId = user.tenantId;
    if (!tenantId) throw new ForbiddenException("A workspace account is required.");
    return this.tenantDb.withTenantTransaction((client) => work(client, tenantId));
  }

  /** The employee is always resolved from the login, never taken from the request. */
  private asEmployee<T>(user: CoreUser, work: (client: PoolClient, tenantId: string, me: Me) => Promise<T>) {
    return this.inTenant(user, async (client, tenantId) => {
      const me = await this.linked(client, tenantId, user);
      if (!me) throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
      return work(client, tenantId, me);
    });
  }

  private async linked(client: PoolClient, tenantId: string, user: CoreUser) {
    if (!user.email) return null;
    const result = await client.query<Me>(
      `SELECT e.id,m.full_name AS manager_name FROM core_employees e
       LEFT JOIN core_employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
       WHERE e.tenant_id=$1 AND lower(e.work_email)=lower($2) AND e.status<>'terminated' ORDER BY e.id LIMIT 2`,
      [tenantId, user.email.trim()],
    );
    return result.rows.length === 1 ? result.rows[0]! : null;
  }

  private async today(client: PoolClient, tenantId: string) {
    const result = await client.query<{ today: string }>(
      `SELECT (now() AT TIME ZONE COALESCE((SELECT timezone FROM core_work_settings WHERE tenant_id=$1),'Asia/Kolkata'))::date::text AS today`,
      [tenantId],
    );
    return result.rows[0]!.today;
  }

  /** Logging time and submitting a week wait for each other, so a submitted week cannot change. */
  private lockTime(client: PoolClient, tenantId: string, employeeId: string) {
    return client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`time:${tenantId}:${employeeId}`]);
  }

  private async requireOpenWeek(client: PoolClient, tenantId: string, employeeId: string, date: string) {
    const sheet = await client.query(
      `SELECT 1 FROM core_timesheets WHERE tenant_id=$1 AND employee_id=$2
         AND week_start=date_trunc('week',$3::date)::date AND status<>'rejected'`,
      [tenantId, employeeId, date],
    );
    if (sheet.rowCount) throw new ConflictException("This week's timesheet has already been submitted.");
  }

  private async audit(user: CoreUser, action: string, entity: string, id: string, value: unknown, ip: string) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id, user.tenantId, action, entity, id, JSON.stringify(value), ip],
    );
  }
}
