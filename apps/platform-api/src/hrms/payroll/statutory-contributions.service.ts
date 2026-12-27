import { hasExplicitPermission } from "../../security/user-permissions.js";
import {
  ConflictException,ForbiddenException,Inject,Injectable,NotFoundException,
} from "@nestjs/common";
import {TenantDbService} from "../../database/tenant-db.service.js";
import type {CoreUser} from "../core/core.service.js";
import type {StatutoryContributionRule} from "./payroll.schema.js";

const allowedRoles=new Set(["owner","admin","hr_admin","payroll_admin"]);
const masterKey="statutory-contributions";
// Dates are read as text: a JavaScript date would move them to the previous day in India's time zone.
const ruleColumns=`r.id,r.contribution_type,r.wage_ceiling,r.employee_rate,r.employer_rate,
  NULLIF(to_jsonb(r)->>'epf_rate','') AS epf_rate,
  NULLIF(to_jsonb(r)->>'eps_rate','') AS eps_rate,
  r.effective_from::text,r.effective_to::text,r.status,r.created_at,r.updated_at`;
type Action="view"|"create"|"edit"|"deactivate";
type TenantClient={query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>};

@Injectable()
export class StatutoryContributionsService{
  constructor(@Inject(TenantDbService) private readonly tenantDb:TenantDbService){}

  list(user:CoreUser,contributionType?:"pf"|"esi"){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const result=await client.query(
        `SELECT ${ruleColumns}
         FROM core_statutory_contribution_rules r
         WHERE r.tenant_id=$1 AND ($2::text IS NULL OR r.contribution_type=$2)
         ORDER BY r.contribution_type,r.effective_from DESC,r.id`,
        [tenantId,contributionType??null],
      );
      return {items:result.rows};
    });
  }

  effective(user:CoreUser,contributionType:"pf"|"esi",date:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const result=await client.query(
        `SELECT ${ruleColumns}
         FROM core_statutory_contribution_rules r
         WHERE r.tenant_id=$1 AND r.contribution_type=$2 AND r.status='active'
           AND r.effective_from<=$3::date AND (r.effective_to IS NULL OR r.effective_to>=$3::date)
         ORDER BY r.effective_from DESC,r.id LIMIT 2`,
        [tenantId,contributionType,date],
      );
      if(result.rows.length>1)throw new ConflictException("More than one active statutory rule covers the selected date.");
      return {item:result.rows[0]??null,date,contribution_type:contributionType};
    });
  }

  audit(user:CoreUser,id:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"view");
      const exists=await client.query(
        "SELECT 1 FROM core_statutory_contribution_rules WHERE tenant_id=$1 AND id=$2",
        [tenantId,id],
      );
      if(!exists.rowCount)throw new NotFoundException("Contribution rule not found.");
      const result=await client.query(
        `SELECT id,action,actor_user_id,changed_fields,before_value,after_value,created_at
         FROM core_master_audit
         WHERE tenant_id=$1 AND master_key=$2 AND record_id=$3
         ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId,masterKey,id],
      );
      return {items:result.rows};
    });
  }

  async create(user:CoreUser,input:StatutoryContributionRule){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      await this.allow(client,user,"create");
      await this.assertNoOverlap(client,tenantId,input);
      const hasSplit=await this.pfSplitReady(client);
      if(!hasSplit&&(input.epf_rate!=null||input.eps_rate!=null))
        throw new ConflictException("The EPF and EPS split fields need the approved Payroll setup migration.");
      if(!hasSplit){
        const result=await client.query(
          `INSERT INTO core_statutory_contribution_rules
            (tenant_id,contribution_type,wage_ceiling,employee_rate,employer_rate,
             effective_from,effective_to,status,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,'active',$8,$8)
           RETURNING id,contribution_type,wage_ceiling,employee_rate,employer_rate,
                     effective_from::text,effective_to::text,status,created_at,updated_at`,
          [tenantId,input.contribution_type,input.wage_ceiling,input.employee_rate,input.employer_rate,
            input.effective_from,input.effective_to,user.id],
        );
        const created=result.rows[0]!;
        await this.writeAudit(client,user,tenantId,String(created.id),"created",null,created);
        return created;
      }
      const result=await client.query(
        `INSERT INTO core_statutory_contribution_rules
          (tenant_id,contribution_type,wage_ceiling,employee_rate,employer_rate,epf_rate,eps_rate,
           effective_from,effective_to,status,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10,$10)
         RETURNING id,contribution_type,wage_ceiling,employee_rate,employer_rate,epf_rate,eps_rate,
                   effective_from::text,effective_to::text,status,created_at,updated_at`,
        [tenantId,input.contribution_type,input.wage_ceiling,input.employee_rate,input.employer_rate,
          input.epf_rate??null,input.eps_rate??null,input.effective_from,input.effective_to,user.id],
      );
      const created=result.rows[0]!;
      await this.writeAudit(client,user,tenantId,String(created.id),"created",null,created);
      return created;
    });
  }

  async update(user:CoreUser,id:string,input:StatutoryContributionRule){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const existingResult=await client.query(
        "SELECT id,status FROM core_statutory_contribution_rules WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,id],
      );
      if(!existingResult.rowCount)throw new NotFoundException("Contribution rule not found.");
      await this.allow(client,user,"edit");
      if(existingResult.rows[0]!.status==="active")await this.assertNoOverlap(client,tenantId,input,id);
      const before=await this.load(client,tenantId,id);
      const hasSplit=await this.pfSplitReady(client);
      if(!hasSplit&&(input.epf_rate!=null||input.eps_rate!=null))
        throw new ConflictException("The EPF and EPS split fields need the approved Payroll setup migration.");
      if(!hasSplit){
        const legacyResult=await client.query(
          `UPDATE core_statutory_contribution_rules
           SET contribution_type=$3,wage_ceiling=$4,employee_rate=$5,employer_rate=$6,
               effective_from=$7,effective_to=$8,updated_by=$9,updated_at=now()
           WHERE tenant_id=$1 AND id=$2
           RETURNING id,contribution_type,wage_ceiling,employee_rate,employer_rate,
                     effective_from::text,effective_to::text,status,created_at,updated_at`,
          [tenantId,id,input.contribution_type,input.wage_ceiling,input.employee_rate,
            input.employer_rate,input.effective_from,input.effective_to,user.id],
        );
        const updated=legacyResult.rows[0]!;
        await this.writeAudit(client,user,tenantId,id,"updated",before,updated);
        return updated;
      }
      const result=await client.query(
        `UPDATE core_statutory_contribution_rules r
         SET contribution_type=$3,wage_ceiling=$4,employee_rate=$5,employer_rate=$6,
             epf_rate=CASE WHEN $7::boolean THEN $8::numeric ELSE epf_rate END,
             eps_rate=CASE WHEN $9::boolean THEN $10::numeric ELSE eps_rate END,
             effective_from=$11,effective_to=$12,updated_by=$13,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING ${ruleColumns}`,
        [tenantId,id,input.contribution_type,input.wage_ceiling,input.employee_rate,
          input.employer_rate,input.epf_rate!==undefined,input.epf_rate??null,input.eps_rate!==undefined,
          input.eps_rate??null,input.effective_from,input.effective_to,user.id],
      );
      const updated=result.rows[0]!;
      await this.writeAudit(client,user,tenantId,id,"updated",before,updated);
      return updated;
    });
  }

  async deactivate(user:CoreUser,id:string){
    const tenantId=this.tenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const before=await this.load(client,tenantId,id,true);
      await this.allow(client,user,"deactivate");
      const result=await client.query(
        `UPDATE core_statutory_contribution_rules r SET status='inactive',updated_by=$3,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND status='active'
         RETURNING ${ruleColumns}`,
        [tenantId,id,user.id],
      );
      if(!result.rowCount)throw new NotFoundException("Active contribution rule not found.");
      const updated=result.rows[0]!;
      await this.writeAudit(client,user,tenantId,id,"deactivated",before,updated);
      return updated;
    });
  }

  private tenant(user:CoreUser){
    if(!allowedRoles.has(user.role)&&!hasExplicitPermission(user,"hrms.payroll.setup"))throw new ForbiddenException("Only authorised payroll administrators can access contribution rules.");
    if(!user.tenantId)throw new ForbiddenException("Choose a workspace before managing contribution rules.");
    return user.tenantId;
  }

  private async allow(client:TenantClient,user:CoreUser,action:Action){
    const override=await client.query(
      `SELECT allowed FROM core_master_action_permissions
       WHERE tenant_id=$1 AND master_key=$2 AND role_code=$3 AND action=$4`,
      [user.tenantId,masterKey,user.role,action],
    );
    if(override.rows[0]?.allowed===false)
      throw new ForbiddenException("You do not have permission to manage contribution rules.");
  }

  private async assertNoOverlap(client:TenantClient,tenantId:string,input:StatutoryContributionRule,excludeId?:string){
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      [`${tenantId}:${input.contribution_type}`],
    );
    const conflict=await client.query(
      `SELECT id FROM core_statutory_contribution_rules
       WHERE tenant_id=$1 AND contribution_type=$2 AND status='active'
         AND id IS DISTINCT FROM $5::uuid
         AND (effective_to IS NULL OR effective_to >= $3::date)
         AND ($4::date IS NULL OR effective_from <= $4::date)
       LIMIT 1`,
      [tenantId,input.contribution_type,input.effective_from,input.effective_to,excludeId??null],
    );
    if(conflict.rowCount)
      throw new ConflictException("An active contribution rule already covers part of this effective period.");
  }

  private async load(client:TenantClient,tenantId:string,id:string,lock=false){
    const result=await client.query(
      `SELECT ${ruleColumns} FROM core_statutory_contribution_rules r
       WHERE tenant_id=$1 AND id=$2${lock?" FOR UPDATE":""}`,
      [tenantId,id],
    );
    if(!result.rowCount)throw new NotFoundException("Contribution rule not found.");
    return result.rows[0]!;
  }

  private async writeAudit(
    client:TenantClient,user:CoreUser,tenantId:string,id:string,action:string,before:unknown,after:Record<string,unknown>,
  ){
    const fields=["contribution_type","wage_ceiling","employee_rate","employer_rate","epf_rate","eps_rate",
      "effective_from","effective_to","status"];
    const beforeValue=(before??{}) as Record<string,unknown>;
    const changedFields=fields.filter(field=>before
      ?JSON.stringify(beforeValue[field])!==JSON.stringify(after[field])
      :after[field]!==null&&after[field]!==undefined);
    await client.query(
      `INSERT INTO core_master_audit
        (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::text[])`,
      [tenantId,masterKey,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),changedFields],
    );
  }

  private async pfSplitReady(client:TenantClient){
    const result=await client.query(
      `SELECT count(*)=2 AS ready FROM information_schema.columns
       WHERE table_schema='public' AND table_name='core_statutory_contribution_rules'
         AND column_name=ANY(ARRAY['epf_rate','eps_rate']::text[])`,
    );
    return result.rows[0]?.ready===true;
  }
}
