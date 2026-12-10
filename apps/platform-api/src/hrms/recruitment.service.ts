import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantDbService } from "../database/tenant-db.service.js";
import type { CoreUser } from "./core/core.service.js";
import type { CandidateCreate, CandidateList, CandidateUpdate } from "./recruitment.schema.js";
import { hasAnyExplicitPermission } from "../security/user-permissions.js";

const allowedRoles = new Set(["owner", "admin", "hr_admin"]);

@Injectable()
export class RecruitmentService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  async list(user: CoreUser, query: CandidateList) {
    this.requireHr(user);
    const tenantId = this.tenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `SELECT id,full_name,email,phone,position_title,source,stage,applied_on,notes,
                created_at,updated_at
         FROM recruitment_candidates
         WHERE tenant_id=$1
           AND ($2::text IS NULL OR stage=$2)
           AND ($3::text IS NULL OR
             full_name ILIKE '%'||$3||'%' OR position_title ILIKE '%'||$3||'%' OR
             COALESCE(email,'') ILIKE '%'||$3||'%')
         ORDER BY applied_on DESC,created_at DESC,id DESC LIMIT $4`,
        [tenantId, query.stage ?? null, query.search || null, query.limit],
      );
      return { items: result.rows };
    });
  }

  async dashboardSummary(user: CoreUser) {
    this.requireHr(user);
    const tenantId = this.tenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `SELECT stage,count(*)::integer AS count
         FROM recruitment_candidates
         WHERE tenant_id=$1
         GROUP BY stage
         ORDER BY CASE stage
           WHEN 'applied' THEN 1
           WHEN 'screening' THEN 2
           WHEN 'interview' THEN 3
           WHEN 'offer' THEN 4
           WHEN 'hired' THEN 5
           WHEN 'rejected' THEN 6
           WHEN 'withdrawn' THEN 7
         END`,
        [tenantId],
      );
      const byStage = result.rows.map((row) => ({
        stage: String(row.stage),
        count: Number(row.count),
      }));
      const countFor = (stage: string) => byStage.find((item) => item.stage === stage)?.count ?? 0;
      const activeCandidates = ["applied", "screening", "interview", "offer"]
        .reduce((total, stage) => total + countFor(stage), 0);
      return {
        total_candidates: byStage.reduce((total, item) => total + item.count, 0),
        active_candidates: activeCandidates,
        interviews: countFor("interview"),
        offers: countFor("offer"),
        hired: countFor("hired"),
        by_stage: byStage,
      };
    });
  }

  async create(user: CoreUser, input: CandidateCreate, ip: string) {
    this.requireHr(user);
    const tenantId = this.tenant(user);
    const id = randomUUID();
    const row = await this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO recruitment_candidates
           (tenant_id,id,full_name,email,phone,position_title,source,stage,applied_on,notes,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::date,current_date),$10,$11,$11)
         RETURNING id,full_name,email,phone,position_title,source,stage,applied_on,notes,created_at,updated_at`,
        [tenantId,id,input.full_name,input.email??null,input.phone??null,input.position_title,
          input.source??null,input.stage,input.applied_on??null,input.notes??null,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.recruitment.candidate.created",id,{stage:input.stage},ip);
    return row;
  }

  async update(user: CoreUser, id: string, input: CandidateUpdate, ip: string) {
    this.requireHr(user);
    const tenantId = this.tenant(user);
    const row = await this.tenantDb.withTenantTransaction(async (client) => {
      const before = await client.query(
        `SELECT id,full_name,email,phone,position_title,source,stage,applied_on,notes
         FROM recruitment_candidates WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      if (!before.rowCount) throw new NotFoundException("Candidate not found.");
      const current = before.rows[0] as Record<string,unknown>;
      const fields = Object.keys(input) as (keyof CandidateUpdate)[];
      const values = fields.map((field) => input[field] === undefined ? current[field] : input[field]);
      const assignments = fields.map((field,index) => `${field}=$${index+3}`).join(",");
      const updated = await client.query(
        `UPDATE recruitment_candidates SET ${assignments},updated_by=$2,updated_at=now()
         WHERE tenant_id=$1 AND id=$${fields.length+3}
         RETURNING id,full_name,email,phone,position_title,source,stage,applied_on,notes,created_at,updated_at`,
        [tenantId,user.id,...values,id],
      );
      return updated.rows[0];
    });
    await this.audit(user,tenantId,"hrms.recruitment.candidate.updated",id,{fields:Object.keys(input)},ip);
    return row;
  }

  private requireHr(user: CoreUser) {
    if (!user.tenantId || (!allowedRoles.has(user.role) && !hasAnyExplicitPermission(user, [
      "hrms.recruitment.view", "hrms.recruitment.create", "hrms.recruitment.edit",
    ]))) {
      throw new ForbiddenException("Candidate records are available only to workspace HR administrators.");
    }
  }

  private tenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace account is required.");
    return user.tenantId;
  }

  private async audit(user: CoreUser, tenantId: string, action: string, id: string, value: Record<string,unknown>, ip: string) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,'recruitment_candidate',$4,$5::jsonb,NULLIF($6,'')::inet)`,
      [user.id,tenantId,action,id,JSON.stringify(value),ip],
    );
  }
}
