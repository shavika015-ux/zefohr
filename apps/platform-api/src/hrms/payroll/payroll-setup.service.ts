import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException,
} from "@nestjs/common";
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
const componentMasterKey="pay-components";
const starterComponents=[
  {code:"basic",name:"Basic",description:"50% of gross",counts_as_wages:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,taxable:true},
  {code:"dearness_allowance",name:"Dearness Allowance",description:"Linked to VDA",counts_as_wages:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,taxable:true},
  {code:"house_rent_allowance",name:"House Rent Allowance",description:"40% / 50% of Basic",counts_as_wages:false,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,taxable:false},
  {code:"special_allowance",name:"Special Allowance",description:"Balance of gross",counts_as_wages:false,pf_wage:null,esi_wage:true,bonus_wage:false,gratuity_wage:false,taxable:true},
  {code:"conveyance_allowance",name:"Conveyance Allowance",description:"Flat",counts_as_wages:false,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,taxable:true},
  {code:"shift_night_allowance",name:"Shift/Night Allowance",description:"Per shift",counts_as_wages:false,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,taxable:true},
  {code:"overtime",name:"Overtime",description:"2× ordinary rate",counts_as_wages:false,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,taxable:true},
  {code:"minimum_wage_top_up",name:"Minimum Wage Top-up",description:"Shortfall vs rate",counts_as_wages:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,taxable:true},
  {code:"arrears",name:"Arrears",description:"From revisions",counts_as_wages:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,taxable:true},
  {code:"commission_incentive",name:"Commission / Incentive",description:"Flat",counts_as_wages:false,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,taxable:true},
  {code:"statutory_bonus",name:"Statutory Bonus",description:"From bonus rules",counts_as_wages:false,pf_wage:false,esi_wage:false,bonus_wage:false,gratuity_wage:false,taxable:true},
  {code:"leave_encashment",name:"Leave Encashment",description:"Per-day × days",counts_as_wages:false,pf_wage:false,esi_wage:false,bonus_wage:false,gratuity_wage:false,taxable:false},
];
const starterDefaultColumns = [
  "description","counts_as_wages","pf_wage","esi_wage","bonus_wage","gratuity_wage","taxable",
] as const;
const componentColumns={
  name:"name",
  name_on_payslip:"name_on_payslip",
  description:"description",
  component_type:"component_type",
  calculation_basis:"calculation_basis",
  pay_frequency:"pay_frequency",
  amount_per_month:"amount_per_month",
  percentage:"percentage",
  max_amount_per_month:"max_amount_per_month",
  rounding_rule:"rounding_rule",
  effective_from:"effective_from",
  taxable:"taxable",
  pf_wage:"pf_wage",
  esi_wage:"esi_wage",
  prorate_by_paid_days:"prorate_by_paid_days",
  counts_for_overtime_rate:"counts_for_overtime_rate",
  bonus_wage:"bonus_wage",
  gratuity_wage:"gratuity_wage",
  counts_as_wages:"counts_as_wages",
  tax_exemption_section:"tax_exemption_section",
  show_on_payslip:"show_on_payslip",
  is_active:"is_active",
} as const;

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
      if(!await this.componentMasterDetailsReady(client))
        throw new ServiceUnavailableException("The pay-component master migration has not been applied.");
      await this.ensureStarterComponents(client,user,tenantId);
      const result=await client.query(
        `SELECT c.id,c.code,c.name,c.description,c.component_type,c.calculation_basis,
                c.name_on_payslip,c.pay_frequency,c.amount_per_month,c.percentage,c.rounding_rule,c.effective_from::text,
                c.taxable,c.pf_wage,c.esi_wage,c.prorate_by_paid_days,c.bonus_wage,c.gratuity_wage,c.counts_as_wages,
                c.max_amount_per_month,c.counts_for_overtime_rate,c.tax_exemption_section,c.show_on_payslip,c.is_active,
                c.archived_at,c.created_at,c.updated_at
         FROM core_pay_components c WHERE c.tenant_id=$1
         ORDER BY c.archived_at NULLS FIRST,c.component_type,c.name,c.id`,
        [tenantId],
      );
      return {items:result.rows};
    });
  }

  private async ensureStarterComponents(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    user:CoreUser,tenantId:string,
  ){
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`pay-components:${tenantId}:starter-v1`]);
    for(const item of starterComponents){
      const claim=await client.query(
        `SELECT record_id FROM core_tenant_master_seed_claims
         WHERE tenant_id=$1 AND master_key=$2 AND seed_code=$3`,
        [tenantId,componentMasterKey,item.code],
      );
      if(claim.rows[0]){
        const current=await client.query(
          "SELECT * FROM core_pay_components WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
          [tenantId,claim.rows[0].record_id],
        );
        const record=current.rows[0];
        if(record?.code===item.code&&record.name===item.name){
          const defaults=item as typeof item&Record<string,unknown>;
          const patch=starterDefaultColumns.filter((key)=>record[key]===null&&defaults[key]!==null);
          if(patch.length){
            const values:unknown[]=[tenantId,record.id];
            const assignments=patch.map((key)=>{
              values.push(defaults[key]);
              return `${key}=$${values.length}`;
            });
            values.push(user.id);
            assignments.push(`updated_by=$${values.length}`,"updated_at=now()");
            const updated=await client.query(
              `UPDATE core_pay_components SET ${assignments.join(",")}
               WHERE tenant_id=$1 AND id=$2 RETURNING *`,
              values,
            );
            await this.writePayComponentAudit(client,user,tenantId,String(record.id),"updated",record,updated.rows[0]!);
          }
        }
        continue;
      }
      const existing=await client.query(
        `SELECT id FROM core_pay_components
         WHERE tenant_id=$1 AND (
           code=$2 OR lower(regexp_replace(btrim(name),'\\s+',' ','g'))=
             lower(regexp_replace(btrim($3),'\\s+',' ','g'))
         )
         ORDER BY CASE WHEN code=$2 THEN 0 ELSE 1 END
         LIMIT 1 FOR UPDATE`,
        [tenantId,item.code,item.name],
      );
      const row=existing.rows[0]??(await client.query(
       `INSERT INTO core_pay_components
          (tenant_id,code,name,description,component_type,calculation_basis,pay_frequency,rounding_rule,
           counts_as_wages,pf_wage,esi_wage,bonus_wage,gratuity_wage,taxable,created_by,updated_by)
          VALUES($1,$2,$3,$4,'earning','manual','monthly','nearest_rupee',$5,$6,$7,$8,$9,$10,$11,$11)
          ON CONFLICT(tenant_id,code) DO NOTHING
          RETURNING id,code,name,component_type,calculation_basis,pay_frequency,rounding_rule`,
         [tenantId,item.code,item.name,item.description,item.counts_as_wages,item.pf_wage,item.esi_wage,
           item.bonus_wage,item.gratuity_wage,item.taxable,user.id],
      )).rows[0];
      const record=row??(await client.query(
        `SELECT id,code,name,component_type,calculation_basis,pay_frequency,rounding_rule
         FROM core_pay_components WHERE tenant_id=$1 AND code=$2 FOR UPDATE`,
        [tenantId,item.code],
      )).rows[0];
      if(!record)continue;
      await client.query(
        `INSERT INTO core_tenant_master_seed_claims(tenant_id,master_key,seed_code,record_id)
         VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,master_key,seed_code) DO NOTHING`,
        [tenantId,componentMasterKey,item.code,record.id],
      );
      if(!existing.rows[0]&&row){
        const after={...record,description:item.description,name_on_payslip:null,amount_per_month:null,effective_from:null,
          taxable:item.taxable,pf_wage:item.pf_wage,esi_wage:item.esi_wage,prorate_by_paid_days:null,
          bonus_wage:item.bonus_wage,gratuity_wage:item.gratuity_wage,counts_as_wages:item.counts_as_wages};
        await this.writePayComponentAudit(client,user,tenantId,String(record.id),"created",null,after);
      }
    }
  }

  async createComponent(user:CoreUser,input:PayComponentCreate,ip:string){
    const tenantId=this.authorize(user);
    const component=await this.tenantDb.withTenantTransaction(async(client)=>{
      if(!await this.componentMasterDetailsReady(client))
        throw new ServiceUnavailableException("The pay-component master migration has not been applied.");
      const result=await client.query(
        `INSERT INTO core_pay_components
          (tenant_id,code,name,name_on_payslip,description,component_type,calculation_basis,
           pay_frequency,amount_per_month,max_amount_per_month,rounding_rule,effective_from,taxable,pf_wage,esi_wage,
           prorate_by_paid_days,counts_for_overtime_rate,bonus_wage,gratuity_wage,counts_as_wages,
           tax_exemption_section,show_on_payslip,is_active,percentage,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$25)
         RETURNING id,code,name,name_on_payslip,description,component_type,calculation_basis,pay_frequency,
           amount_per_month,percentage,max_amount_per_month,rounding_rule,effective_from::text,taxable,pf_wage,esi_wage,prorate_by_paid_days,
           counts_for_overtime_rate,bonus_wage,gratuity_wage,counts_as_wages,tax_exemption_section,
           show_on_payslip,is_active,archived_at,created_at,updated_at`,
        [tenantId,input.code,input.name,input.name_on_payslip??null,input.description??null,input.component_type,
          input.calculation_basis,input.pay_frequency??null,input.amount_per_month??null,input.max_amount_per_month??null,
          input.rounding_rule??null,input.effective_from??null,input.taxable??null,input.pf_wage??null,input.esi_wage??null,
          input.prorate_by_paid_days??null,input.counts_for_overtime_rate??null,input.bonus_wage??null,
          input.gratuity_wage??null,input.counts_as_wages??null,input.tax_exemption_section??null,
          input.show_on_payslip??true,input.is_active??true,input.percentage??null,user.id],
      );
      await this.writePayComponentAudit(client,user,tenantId,String(result.rows[0].id),"created",null,result.rows[0]);
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.pay_component.created",component.id,
      {...input},ip);
    return component;
  }

  async updateComponent(user:CoreUser,id:string,input:PayComponentUpdate,ip:string){
    const tenantId=this.authorize(user);
    const component=await this.tenantDb.withTenantTransaction(async(client)=>{
      if(!await this.componentMasterDetailsReady(client))
        throw new ServiceUnavailableException("The pay-component master migration has not been applied.");
      const beforeResult=await client.query(
        "SELECT * FROM core_pay_components WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE",
        [tenantId,id],
      );
      if(!beforeResult.rowCount)throw new NotFoundException("Active pay component not found.");
      const changes:PayComponentUpdate={...input};
      if(input.calculation_basis!==undefined||input.percentage!==undefined){
        const basis=input.calculation_basis??beforeResult.rows[0]!.calculation_basis;
        const percentage=input.percentage===undefined?beforeResult.rows[0]!.percentage:input.percentage;
        if(basis==="percent_of_gross"){
          if(!percentage)throw new BadRequestException("Enter the percentage of gross for this component.");
        }else{
          if(input.percentage)throw new BadRequestException("A percentage applies only when the component is calculated as a percentage of gross.");
          changes.percentage=null;
        }
      }
      const entries=Object.entries(changes).filter(([key])=>key in componentColumns) as Array<[keyof typeof componentColumns,unknown]>;
      const params:unknown[]=[tenantId,id];
      const assignments=entries.map(([key,value])=>{
        params.push(value);
        return `${componentColumns[key]}=$${params.length}`;
      });
      params.push(user.id);
      const updatedByIndex=params.length;
      const result=await client.query(
        `UPDATE core_pay_components SET ${assignments.join(",")},
           updated_by=$${updatedByIndex},updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL
         RETURNING id,code,name,name_on_payslip,description,component_type,calculation_basis,pay_frequency,
           amount_per_month,percentage,max_amount_per_month,rounding_rule,effective_from::text,taxable,pf_wage,esi_wage,prorate_by_paid_days,
           counts_for_overtime_rate,bonus_wage,gratuity_wage,counts_as_wages,tax_exemption_section,
           show_on_payslip,is_active,archived_at,created_at,updated_at`,
        params,
      );
      if(!result.rowCount)throw new NotFoundException("Active pay component not found.");
      await this.writePayComponentAudit(client,user,tenantId,id,"updated",beforeResult.rows[0],result.rows[0]);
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
      if(!await this.componentMasterDetailsReady(client))
        throw new ServiceUnavailableException("The pay-component master migration has not been applied.");
      const beforeResult=await client.query(
        "SELECT * FROM core_pay_components WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,id],
      );
      if(!beforeResult.rowCount)throw new NotFoundException("Pay component not found.");
      const result=await client.query(
        `UPDATE core_pay_components SET archived_at=CASE WHEN $3 THEN COALESCE(archived_at,now()) ELSE NULL END,
           archived_by=CASE WHEN $3 THEN $4 ELSE NULL END,updated_by=$4,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,code,name,name_on_payslip,description,component_type,calculation_basis,pay_frequency,
           amount_per_month,percentage,max_amount_per_month,rounding_rule,effective_from::text,taxable,pf_wage,esi_wage,prorate_by_paid_days,
           counts_for_overtime_rate,bonus_wage,gratuity_wage,counts_as_wages,tax_exemption_section,show_on_payslip,is_active,
           archived_at,created_at,updated_at`,
        [tenantId,id,archive,user.id],
      );
      if(!result.rowCount)throw new NotFoundException("Pay component not found.");
      await this.writePayComponentAudit(client,user,tenantId,id,archive?"archived":"restored",beforeResult.rows[0],result.rows[0]);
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

  private async componentMasterDetailsReady(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>}){
    const result=await client.query(
      `SELECT count(*)=18 AS ready FROM information_schema.columns
       WHERE table_schema='public' AND table_name='core_pay_components'
         AND column_name=ANY(ARRAY[
           'taxable','pf_wage','esi_wage','name_on_payslip','pay_frequency','amount_per_month',
           'rounding_rule','effective_from','prorate_by_paid_days','bonus_wage','gratuity_wage','counts_as_wages',
           'max_amount_per_month','counts_for_overtime_rate','tax_exemption_section','show_on_payslip','is_active','percentage'
         ]::text[])`,
    );
    return result.rows[0]?.ready===true;
  }

  private async writePayComponentAudit(
    client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>},
    user:CoreUser,tenantId:string,id:string,action:string,before:Record<string,unknown>|null,after:Record<string,unknown>,
  ){
    const changedFields=Object.keys(after).filter(field=>
      !["id","tenant_id","created_at","updated_at","created_by","updated_by"].includes(field) &&
      (!before||JSON.stringify(before[field]??null)!==JSON.stringify(after[field]??null)));
    await client.query(
      `INSERT INTO core_master_audit
        (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::text[])`,
      [tenantId,componentMasterKey,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),changedFields],
    );
  }

  private async audit(user:CoreUser,tenantId:string,action:string,id:string,value:Record<string,unknown>,ip:string){
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,action.includes("pay_group")?"pay_group":"pay_component",id,JSON.stringify(value),ip],
    );
  }
}
