import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import type {
  PayComponentCreate,
  PayComponentUpdate,
  PayGroupCreate,
  PayGroupUpdate,
} from "./payroll.schema.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";

const payrollAdmins=new Set(["owner","admin","hr_admin","payroll_admin"]);

@Injectable()
export class PayrollSetupService{
  constructor(
    @Inject(TenantDbService) private readonly tenantDb:TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb:PlatformDatabase,
  ){}

  groups(user:CoreUser){
    const tenantId=this.authorize(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `SELECT id,code,name,description,currency_code,pay_frequency,archived_at,created_at,updated_at
         FROM core_pay_groups WHERE tenant_id=$1
         ORDER BY archived_at NULLS FIRST,name,id`,
        [tenantId],
      );
      return {items:result.rows};
    });
  }

  async createGroup(user:CoreUser,input:PayGroupCreate,ip:string){
    const tenantId=this.authorize(user);
    const group=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `INSERT INTO core_pay_groups
          (tenant_id,code,name,description,currency_code,pay_frequency,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$7)
         RETURNING id,code,name,description,currency_code,pay_frequency,archived_at,created_at,updated_at`,
        [tenantId,input.code,input.name,input.description??null,input.currency_code,input.pay_frequency,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.pay_group.created",group.id,{code:input.code},ip);
    return group;
  }

  async updateGroup(user:CoreUser,id:string,input:PayGroupUpdate,ip:string){
    const tenantId=this.authorize(user);
    const group=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `UPDATE core_pay_groups SET name=COALESCE($3,name),
           description=CASE WHEN $4::boolean THEN $5 ELSE description END,
           currency_code=COALESCE($6,currency_code),pay_frequency=COALESCE($7,pay_frequency),
           updated_by=$8,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL
         RETURNING id,code,name,description,currency_code,pay_frequency,archived_at,created_at,updated_at`,
        [tenantId,id,input.name??null,input.description!==undefined,input.description??null,
          input.currency_code??null,input.pay_frequency??null,user.id],
      );
      if(!result.rowCount)throw new NotFoundException("Active pay group not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.pay_group.updated",id,{fields:Object.keys(input)},ip);
    return group;
  }

  async archiveGroup(user:CoreUser,id:string,ip:string){return this.setGroupArchived(user,id,true,ip);}
  async restoreGroup(user:CoreUser,id:string,ip:string){return this.setGroupArchived(user,id,false,ip);}

  components(user:CoreUser){
    const tenantId=this.authorize(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `SELECT c.id,c.code,c.name,c.description,c.component_type,c.calculation_basis,
                NULLIF(to_jsonb(c)->>'taxable','')::boolean AS taxable,
                NULLIF(to_jsonb(c)->>'pf_wage','')::boolean AS pf_wage,
                NULLIF(to_jsonb(c)->>'esi_wage','')::boolean AS esi_wage,
                c.archived_at,c.created_at,c.updated_at
         FROM core_pay_components c WHERE c.tenant_id=$1
         ORDER BY c.archived_at NULLS FIRST,c.component_type,c.name,c.id`,
        [tenantId],
      );
      return {items:result.rows};
    });
  }

  async createComponent(user:CoreUser,input:PayComponentCreate,ip:string){
    const tenantId=this.authorize(user);
    const component=await this.tenantDb.withTenantTransaction(async(client)=>{
      const hasClassification=await this.componentClassificationsReady(client);
      if(!hasClassification&&(input.taxable!=null||input.pf_wage!=null||input.esi_wage!=null))
        throw new ConflictException("Pay-component classifications need the approved Payroll setup migration.");
      if(!hasClassification){
        const result=await client.query(
          `INSERT INTO core_pay_components
            (tenant_id,code,name,description,component_type,calculation_basis,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$7)
           RETURNING id,code,name,description,component_type,calculation_basis,archived_at,created_at,updated_at`,
          [tenantId,input.code,input.name,input.description??null,input.component_type,input.calculation_basis,user.id],
        );
        return result.rows[0];
      }
      const result=await client.query(
        `INSERT INTO core_pay_components
          (tenant_id,code,name,description,component_type,calculation_basis,taxable,pf_wage,esi_wage,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
         RETURNING id,code,name,description,component_type,calculation_basis,taxable,pf_wage,esi_wage,
                   archived_at,created_at,updated_at`,
        [tenantId,input.code,input.name,input.description??null,input.component_type,input.calculation_basis,
          input.taxable??null,input.pf_wage??null,input.esi_wage??null,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.pay_component.created",component.id,
      {code:input.code,component_type:input.component_type,calculation_basis:input.calculation_basis,
        taxable:input.taxable??null,pf_wage:input.pf_wage??null,esi_wage:input.esi_wage??null},ip);
    return component;
  }

  async updateComponent(user:CoreUser,id:string,input:PayComponentUpdate,ip:string){
    const tenantId=this.authorize(user);
    const component=await this.tenantDb.withTenantTransaction(async(client)=>{
      const hasClassification=await this.componentClassificationsReady(client);
      if(!hasClassification&&(input.taxable!=null||input.pf_wage!=null||input.esi_wage!=null))
        throw new ConflictException("Pay-component classifications need the approved Payroll setup migration.");
      if(!hasClassification){
        const result=await client.query(
          `UPDATE core_pay_components SET name=COALESCE($3,name),
             description=CASE WHEN $4::boolean THEN $5 ELSE description END,
             component_type=COALESCE($6,component_type),calculation_basis=COALESCE($7,calculation_basis),
             updated_by=$8,updated_at=now()
           WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL
           RETURNING id,code,name,description,component_type,calculation_basis,archived_at,created_at,updated_at`,
          [tenantId,id,input.name??null,input.description!==undefined,input.description??null,
            input.component_type??null,input.calculation_basis??null,user.id],
        );
        if(!result.rowCount)throw new NotFoundException("Active pay component not found.");
        return result.rows[0];
      }
      const result=await client.query(
        `UPDATE core_pay_components SET name=COALESCE($3,name),
           description=CASE WHEN $4::boolean THEN $5 ELSE description END,
           component_type=COALESCE($6,component_type),calculation_basis=COALESCE($7,calculation_basis),
           taxable=CASE WHEN $8::boolean THEN $9::boolean ELSE taxable END,
           pf_wage=CASE WHEN $10::boolean THEN $11::boolean ELSE pf_wage END,
           esi_wage=CASE WHEN $12::boolean THEN $13::boolean ELSE esi_wage END,
           updated_by=$14,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL
         RETURNING id,code,name,description,component_type,calculation_basis,taxable,pf_wage,esi_wage,
                   archived_at,created_at,updated_at`,
        [tenantId,id,input.name??null,input.description!==undefined,input.description??null,
          input.component_type??null,input.calculation_basis??null,input.taxable!==undefined,input.taxable??null,
          input.pf_wage!==undefined,input.pf_wage??null,input.esi_wage!==undefined,input.esi_wage??null,user.id],
      );
      if(!result.rowCount)throw new NotFoundException("Active pay component not found.");
      return result.rows[0];
    });
      await this.audit(user,tenantId,"hrms.pay_component.updated",id,{fields:Object.keys(input)},ip);
    return component;
  }

  async archiveComponent(user:CoreUser,id:string,ip:string){return this.setComponentArchived(user,id,true,ip);}
  async restoreComponent(user:CoreUser,id:string,ip:string){return this.setComponentArchived(user,id,false,ip);}

  private async setGroupArchived(user:CoreUser,id:string,archive:boolean,ip:string){
    const tenantId=this.authorize(user);
    const group=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `UPDATE core_pay_groups SET archived_at=CASE WHEN $3 THEN COALESCE(archived_at,now()) ELSE NULL END,
           archived_by=CASE WHEN $3 THEN $4 ELSE NULL END,updated_by=$4,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,code,name,description,currency_code,pay_frequency,archived_at,created_at,updated_at`,
        [tenantId,id,archive,user.id],
      );
      if(!result.rowCount)throw new NotFoundException("Pay group not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,`hrms.pay_group.${archive?"archived":"restored"}`,id,{},ip);
    return group;
  }

  private async setComponentArchived(user:CoreUser,id:string,archive:boolean,ip:string){
    const tenantId=this.authorize(user);
    const component=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `UPDATE core_pay_components SET archived_at=CASE WHEN $3 THEN COALESCE(archived_at,now()) ELSE NULL END,
           archived_by=CASE WHEN $3 THEN $4 ELSE NULL END,updated_by=$4,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,code,name,description,component_type,calculation_basis,
           NULLIF(to_jsonb(core_pay_components)->>'taxable','')::boolean AS taxable,
           NULLIF(to_jsonb(core_pay_components)->>'pf_wage','')::boolean AS pf_wage,
           NULLIF(to_jsonb(core_pay_components)->>'esi_wage','')::boolean AS esi_wage,
           archived_at,created_at,updated_at`,
        [tenantId,id,archive,user.id],
      );
      if(!result.rowCount)throw new NotFoundException("Pay component not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,`hrms.pay_component.${archive?"archived":"restored"}`,id,{},ip);
    return component;
  }

  private authorize(user:CoreUser){
    if(!user.tenantId)throw new ForbiddenException("A workspace owner account is required.");
    if(!payrollAdmins.has(user.role)&&!hasExplicitPermission(user,"hrms.payroll.setup"))
      throw new ForbiddenException("Only authorized workspace members can change payroll setup.");
    return user.tenantId;
  }

  private async componentClassificationsReady(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>}){
    const result=await client.query(
      `SELECT count(*)=3 AS ready FROM information_schema.columns
       WHERE table_schema='public' AND table_name='core_pay_components'
         AND column_name=ANY(ARRAY['taxable','pf_wage','esi_wage']::text[])`,
    );
    return result.rows[0]?.ready===true;
  }

  private async audit(user:CoreUser,tenantId:string,action:string,id:string,value:Record<string,unknown>,ip:string){
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,action.includes("pay_group")?"pay_group":"pay_component",id,JSON.stringify(value),ip],
    );
  }
}
