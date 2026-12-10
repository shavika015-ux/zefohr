import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";
import type {
  ReportingRelationshipCreate, ReportingRelationshipQuery, ReportingRelationshipUpdate,
} from "./core.schema.js";
import { hasAnyExplicitPermission, hasExplicitPermission } from "../../security/user-permissions.js";

const managerRoles = new Set(["owner","admin","hr_admin"]);
const dateOnly=(value:unknown)=>value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);
type RelationshipRecord = {
  id:string;tenant_id:string;company_id:string;employee_id:string;manager_employee_id:string;
  reporting_type_id:string;effective_from:string;effective_to:string|null;archived_at:string|null;
};

@Injectable()
export class ReportingRelationshipsService {
  constructor(@Inject(TenantDbService) private readonly db:TenantDbService) {}

  private tenant(user:CoreUser) {
    if (!user.tenantId||(!managerRoles.has(user.role)&&!hasAnyExplicitPermission(user,[
      "hrms.masters.view","hrms.masters.create","hrms.masters.edit","hrms.masters.deactivate",
    ])))
      throw new ForbiddenException("Typed reporting relationships are not available for your role.");
    return user.tenantId;
  }

  private async ready(client:PoolClient) {
    const result=await client.query(
      `SELECT to_regclass('public.core_reporting_types') IS NOT NULL
        AND to_regclass('public.core_employee_reporting_relationships') IS NOT NULL
        AND to_regclass('public.core_master_audit') IS NOT NULL AS ready`,
    );
    if (!result.rows[0]?.ready)
      throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"Typed reporting relationships are awaiting the approved database migration."});
  }

  private async allowed(client:PoolClient,user:CoreUser,master:string,action:"view"|"create"|"edit"|"deactivate") {
    if(hasExplicitPermission(user,`hrms.masters.${action}`))return true;
    const result=await client.query(
      `SELECT allowed FROM core_master_action_permissions WHERE tenant_id=$1 AND role_code=$2 AND master_key=$3 AND action=$4`,
      [user.tenantId,user.role,master,action],
    );
    return result.rows[0]?.allowed!==false;
  }

  private async authorize(client:PoolClient,user:CoreUser,action:"view"|"create"|"edit"|"deactivate") {
    if (!await this.allowed(client,user,"reporting-relationships",action))
      throw new ForbiddenException(`You do not have permission to ${action} typed reporting relationships.`);
    if (!await this.allowed(client,user,"reporting-types",action==="view"?"view":"view"))
      throw new ForbiddenException("You do not have permission to view reporting types.");
  }

  async options(user:CoreUser,companyId:string,search:string|undefined,cursor:string|undefined,limit:number) {
    const tenant=this.tenant(user);
    if (cursor&&!/^[0-9a-f-]{36}$/i.test(cursor)) throw new BadRequestException("Refresh the employee options to continue.");
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      await this.authorize(client,user,"view");
      await this.requireCompany(client,tenant,companyId);
      const term=search?.trim()?`%${search.trim().replace(/[\\%_]/g,"\\$&")}%`:null;
      const people=await client.query(
        `SELECT e.id,e.employee_code,e.full_name,e.work_email,e.job_title,
                e.manager_id,m.full_name AS manager_name
         FROM core_employees e
         LEFT JOIN core_employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
         WHERE e.tenant_id=$1 AND e.company_id=$2 AND e.status IN ('active','on_leave')
           AND ($3::text IS NULL OR e.full_name ILIKE $3 OR e.employee_code ILIKE $3 OR COALESCE(e.work_email,'') ILIKE $3)
           AND ($4::uuid IS NULL OR e.id>$4::uuid)
         ORDER BY e.full_name,e.id LIMIT $5`,
        [tenant,companyId,term,cursor??null,limit+1],
      );
      const types=await client.query(
        `SELECT t.id,t.code,t.name,t.description
         FROM core_reporting_types t
         WHERE t.tenant_id=$1 AND t.company_id=$2 AND t.status='active'
           AND (t.effective_from IS NULL OR t.effective_from<=CURRENT_DATE)
           AND (t.effective_to IS NULL OR t.effective_to>=CURRENT_DATE)
           AND t.code<>'PRIMARY_MANAGER'
           AND NOT EXISTS (
             SELECT 1 FROM core_master_seed_claims claim
             WHERE claim.tenant_id=t.tenant_id AND claim.company_id=t.company_id
               AND claim.master_key='reporting-types' AND claim.seed_code='PRIMARY_MANAGER' AND claim.record_id=t.id
           )
         ORDER BY t.name,t.id`,
        [tenant,companyId],
      );
      const items=people.rows.slice(0,limit);
      return {employees:items,types:types.rows,next_cursor:people.rows.length>limit?items.at(-1)!.id:null};
    });
  }

  async list(user:CoreUser,query:ReportingRelationshipQuery) {
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      await this.authorize(client,user,"view");
      await this.requireCompany(client,tenant,query.company_id);
      const result=await client.query(
        `SELECT relation.id,relation.company_id,relation.employee_id,employee.employee_code,
                employee.full_name AS employee_name,relation.manager_employee_id,manager.employee_code AS manager_employee_code,
                manager.full_name AS manager_name,relation.reporting_type_id,type.code AS reporting_type_code,
                type.name AS reporting_type_name,relation.effective_from,relation.effective_to,
                relation.archived_at,relation.created_at,relation.updated_at
         FROM core_employee_reporting_relationships relation
         JOIN core_employees employee ON employee.tenant_id=relation.tenant_id AND employee.id=relation.employee_id
         JOIN core_employees manager ON manager.tenant_id=relation.tenant_id AND manager.id=relation.manager_employee_id
         JOIN core_reporting_types type ON type.tenant_id=relation.tenant_id AND type.company_id=relation.company_id AND type.id=relation.reporting_type_id
         WHERE relation.tenant_id=$1 AND relation.company_id=$2
           AND ($3::boolean OR relation.archived_at IS NULL)
         ORDER BY employee.full_name,type.name,relation.effective_from DESC,relation.id
         LIMIT 1001`,
        [tenant,query.company_id,query.include_archived],
      );
      if(result.rowCount!>1000)throw new BadRequestException("Narrow the typed reporting list to 1,000 records or fewer.");
      return {items:result.rows};
    });
  }

  async create(user:CoreUser,input:ReportingRelationshipCreate) {
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      await this.authorize(client,user,"create");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenant}:reporting-relationships`]);
      await this.validate(client,tenant,input.company_id,input);
      const result=await client.query(
        `INSERT INTO core_employee_reporting_relationships(
          tenant_id,company_id,employee_id,manager_employee_id,reporting_type_id,effective_from,effective_to,created_by
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [tenant,input.company_id,input.employee_id,input.manager_employee_id,input.reporting_type_id,
          input.effective_from,input.effective_to??null,user.id],
      );
      const after=result.rows[0] as RelationshipRecord;
      await this.audit(client,user,tenant,after.id,"created",Object.keys(input),null,after);
      return after;
    });
  }

  async update(user:CoreUser,id:string,input:ReportingRelationshipUpdate) {
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      const action=input.archived===true?"deactivate":"edit";
      await this.authorize(client,user,action);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenant}:reporting-relationships`]);
      const currentResult=await client.query<RelationshipRecord>(
        "SELECT * FROM core_employee_reporting_relationships WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenant,id],
      );
      if(!currentResult.rowCount)throw new ConflictException("Typed reporting relationship not found.");
      const before=currentResult.rows[0]!;
      const next={
        company_id:before.company_id,
        employee_id:input.employee_id??before.employee_id,
        manager_employee_id:input.manager_employee_id??before.manager_employee_id,
        reporting_type_id:input.reporting_type_id??before.reporting_type_id,
        effective_from:input.effective_from??dateOnly(before.effective_from),
        effective_to:Object.hasOwn(input,"effective_to")?input.effective_to??null:before.effective_to==null?null:dateOnly(before.effective_to),
      };
      const archived=Object.hasOwn(input,"archived")?Boolean(input.archived):Boolean(before.archived_at);
      if(!archived)await this.validate(client,tenant,before.company_id,next,id);
      const result=await client.query(
        `UPDATE core_employee_reporting_relationships SET
           employee_id=$3,manager_employee_id=$4,reporting_type_id=$5,effective_from=$6,effective_to=$7,
           archived_at=CASE WHEN $8::boolean THEN COALESCE(archived_at,clock_timestamp()) ELSE NULL END,
           updated_at=clock_timestamp()
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [tenant,id,next.employee_id,next.manager_employee_id,next.reporting_type_id,next.effective_from,next.effective_to,archived],
      );
      const after=result.rows[0]!;
      await this.audit(client,user,tenant,id,archived?"deactivated":"updated",Object.keys(input),before,after);
      return after;
    });
  }

  private async validate(
    client:PoolClient,tenant:string,companyId:string,
    input:Pick<ReportingRelationshipCreate,"employee_id"|"manager_employee_id"|"reporting_type_id"|"effective_from"|"effective_to">,
    currentId?:string,
  ) {
    if(input.employee_id===input.manager_employee_id)throw new BadRequestException("An employee cannot report to themselves.");
    if(input.effective_to&&input.effective_to<input.effective_from)throw new BadRequestException("End date must not precede start date.");
    await this.requireCompany(client,tenant,companyId);
    const people=await client.query(
      `SELECT id FROM core_employees WHERE tenant_id=$1 AND company_id=$2 AND id=ANY($3::uuid[])
         AND status IN ('active','on_leave') FOR SHARE`,
      [tenant,companyId,[input.employee_id,input.manager_employee_id]],
    );
    if(people.rowCount!==2)throw new ConflictException("Choose active employees from the same company.");
    const type=await client.query(
      `SELECT type.id FROM core_reporting_types type
       WHERE type.tenant_id=$1 AND type.company_id=$2 AND type.id=$3 AND type.status='active'
         AND (type.effective_from IS NULL OR type.effective_from<=$4::date)
         AND (type.effective_to IS NULL OR ($5::date IS NOT NULL AND type.effective_to>=$5::date))
         AND type.code<>'PRIMARY_MANAGER'
         AND NOT EXISTS (
           SELECT 1 FROM core_master_seed_claims claim
           WHERE claim.tenant_id=type.tenant_id AND claim.company_id=type.company_id
             AND claim.master_key='reporting-types' AND claim.seed_code='PRIMARY_MANAGER' AND claim.record_id=type.id
         ) FOR SHARE`,
      [tenant,companyId,input.reporting_type_id,input.effective_from,input.effective_to??null],
    );
    if(!type.rowCount)throw new ConflictException("Choose an active relationship type valid for the full date range. Primary Manager remains in Employee Master.");
    const duplicate=await client.query(
      `SELECT id FROM core_employee_reporting_relationships
       WHERE tenant_id=$1 AND company_id=$2 AND employee_id=$3
         AND manager_employee_id=$4 AND reporting_type_id=$5
         AND archived_at IS NULL
         AND ($6::uuid IS NULL OR id<>$6)
         AND (effective_to IS NULL OR effective_to >= $7::date)
         AND ($8::date IS NULL OR effective_from <= $8::date)
       LIMIT 1 FOR UPDATE`,
      [tenant,companyId,input.employee_id,input.manager_employee_id,input.reporting_type_id,
        currentId??null,input.effective_from,input.effective_to??null],
    );
    if(duplicate.rowCount) {
      throw new ConflictException("This employee already has the same reporting relationship for an overlapping date range.");
    }
  }

  private async requireCompany(client:PoolClient,tenant:string,companyId:string) {
    const result=await client.query(
      `SELECT 1 FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
       AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
       AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
      [tenant,companyId],
    );
    if(!result.rowCount)throw new BadRequestException("Choose an active company that is valid today.");
  }

  private async audit(
    client:PoolClient,user:CoreUser,tenant:string,recordId:string,action:string,fields:string[],
    before:Record<string,unknown>|null,after:Record<string,unknown>,
  ) {
    await client.query(
      `INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
       VALUES($1,'reporting-relationships',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenant,recordId,user.id,action,fields,before?JSON.stringify(before):null,JSON.stringify(after)],
    );
  }
}
