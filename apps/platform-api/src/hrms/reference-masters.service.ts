import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { ZodError } from "zod";
import { TenantDbService } from "../database/tenant-db.service.js";
import type { CoreUser } from "./core/core.service.js";
import {
  approvalWorkflowInputSchema, referenceMasterKinds, referenceMasterQuerySchema,
  referenceMasterRecordSchema, type ApprovalWorkflowInput, type ReferenceMasterKind,
} from "./reference-masters.schema.js";

const definition: Record<ReferenceMasterKind,{table:string;parent?:{field:string;table:string;label:string}}>={
  countries:{table:"core_hr_countries"},
  states:{table:"core_hr_states",parent:{field:"country_id",table:"core_hr_countries",label:"country"}},
  cities:{table:"core_hr_cities",parent:{field:"state_id",table:"core_hr_states",label:"state"}},
  banks:{table:"core_hr_banks"},
  location_codes:{table:"core_hr_location_codes"},
};
const safeKind=(value:string):ReferenceMasterKind=>{
  if(!(referenceMasterKinds as readonly string[]).includes(value))throw new NotFoundException("Reference master not found.");
  return value as ReferenceMasterKind;
};

@Injectable()
export class ReferenceMastersService {
  constructor(@Inject(TenantDbService) private readonly db:TenantDbService){}

  private tenant(user:CoreUser,kind?:ReferenceMasterKind){
    if(!user.tenantId||(!["owner","admin","hr_admin"].includes(user.role)&&
      !user.permissionCodes?.some(code=>code.startsWith("hrms.masters."))&&
      !(kind==="banks"&&user.permissionCodes?.includes("hrms.payroll.setup"))))
      throw new ForbiddenException("You do not have access to reference masters.");
    return user.tenantId;
  }
  private async ready(client:PoolClient,kind?:ReferenceMasterKind){
    const result=await client.query(`SELECT to_regclass('public.core_master_audit') IS NOT NULL
      AND to_regclass('public.core_hr_countries') IS NOT NULL
      AND to_regclass('public.core_approval_workflows') IS NOT NULL AS ready`);
    if(!result.rows[0]?.ready)throw new ServiceUnavailableException({
      code:"MASTER_SCHEMA_PENDING",message:"Country, state, city, bank and approval workflow masters need the approved database migration.",
    });
    if(kind==="location_codes"){
      const codes=await client.query("SELECT to_regclass('public.core_hr_location_codes') IS NOT NULL AS ready");
      if(!codes.rows[0]?.ready)throw new ServiceUnavailableException({
        code:"LOCATION_CODE_SCHEMA_PENDING",message:"The location-code master needs its approved database migration.",
      });
    }
  }
  private async log(client:PoolClient,user:CoreUser,master:string,id:string,action:string,before:unknown,after:unknown,fields:string[]){
    await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
      [user.tenantId,master,id,user.id,action,fields,JSON.stringify(before??null),JSON.stringify(after??null)]);
  }
  async list(user:CoreUser,kindValue:string,input:unknown){
    const kind=safeKind(kindValue),tenantId=this.tenant(user,kind),kindDef=definition[kind];
    const query=referenceMasterQuerySchema.parse(input);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client,kind);
      const values:unknown[]=[tenantId];const filters=["m.tenant_id=$1"];
      if(query.search){values.push(`%${query.search.replace(/[\\%_]/g,"\\$&")}%`);filters.push(`(m.code ILIKE $${values.length} OR m.name ILIKE $${values.length})`);}
      if(query.status!=="all"){values.push(query.status);filters.push(`m.status=$${values.length}`);}
      if(kindDef.parent){
        if(query.parent_id){values.push(query.parent_id);filters.push(`m.${kindDef.parent.field}=$${values.length}`);}
      }else if(query.parent_id)throw new BadRequestException("This master does not have a parent filter.");
      const where=filters.join(" AND ");
      const total=(await client.query(`SELECT count(*)::int AS total FROM ${kindDef.table} m WHERE ${where}`,values)).rows[0].total as number;
      const joins=kind==="states"
        ? "JOIN core_hr_countries p ON p.tenant_id=m.tenant_id AND p.id=m.country_id"
        : kind==="cities"
          ? "JOIN core_hr_states p ON p.tenant_id=m.tenant_id AND p.id=m.state_id JOIN core_hr_countries c ON c.tenant_id=p.tenant_id AND c.id=p.country_id"
          : kind==="location_codes"
            ? "LEFT JOIN core_locations used_location ON used_location.tenant_id=m.tenant_id AND used_location.code=m.code"
            : "";
      const extra=kind==="states"?",p.name AS parent_name,p.code AS parent_code"
        : kind==="cities"?",p.name AS parent_name,p.code AS parent_code,c.name AS country_name,c.code AS country_code"
          : kind==="location_codes"?",(used_location.id IS NOT NULL) AS is_used":"";
      const rows=await client.query(`SELECT m.*${extra} FROM ${kindDef.table} m ${joins}
        WHERE ${where}
        ORDER BY m.name,m.id LIMIT $${values.length+1} OFFSET $${values.length+2}`,
        [...values,query.page_size,(query.page-1)*query.page_size]);
      return {items:rows.rows,total,page:query.page,page_size:query.page_size};
    }).catch(error=>this.map(error));
  }
  async create(user:CoreUser,kindValue:string,body:unknown){
    const kind=safeKind(kindValue),tenantId=this.tenant(user,kind);
    const input=referenceMasterRecordSchema.parse({kind,...(body as object)});
    if(input.kind!==kind)throw new BadRequestException("The reference type does not match the selected screen.");
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client,kind);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:reference-master:${kind}`]);
      await this.validateParent(client,tenantId,kind,input);
      const fields=Object.keys(input).filter(field=>field!=="kind");
      const result=await client.query(`INSERT INTO ${definition[kind].table}(tenant_id,${fields.join(",")})
        VALUES($1,${fields.map((_,index)=>`$${index+2}`).join(",")}) RETURNING *`,
        [tenantId,...fields.map(field=>(input as Record<string,unknown>)[field])]);
      const row=result.rows[0];
      await this.log(client,user,kind,row.id,"created",null,row,fields);
      return row;
    }).catch(error=>this.map(error));
  }
  async update(user:CoreUser,kindValue:string,id:string,body:unknown){
    const kind=safeKind(kindValue),tenantId=this.tenant(user,kind);
    const input=referenceMasterRecordSchema.parse({kind,...(body as object)});
    if(input.kind!==kind)throw new BadRequestException("The reference type does not match the selected screen.");
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client,kind);
      const beforeResult=await client.query(`SELECT * FROM ${definition[kind].table} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,id]);
      const before=beforeResult.rows[0];if(!before)throw new NotFoundException("Reference record not found.");
      if(kind==="location_codes"&&(input.code!==before.code||input.status!==before.status)){
        const used=await client.query("SELECT 1 FROM core_locations WHERE tenant_id=$1 AND code=$2 LIMIT 1",[tenantId,before.code]);
        if(used.rowCount)throw new ConflictException("A location code already used by a work location cannot be changed or deactivated.");
      }
      await this.validateParent(client,tenantId,kind,input);
      const fields=Object.keys(input).filter(field=>field!=="kind");
      const result=await client.query(`UPDATE ${definition[kind].table} SET ${fields.map((field,index)=>`${field}=$${index+3}`).join(",")},
        updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [tenantId,id,...fields.map(field=>(input as Record<string,unknown>)[field])]);
      const row=result.rows[0];
      await this.log(client,user,kind,id,"updated",before,row,fields);
      return row;
    }).catch(error=>this.map(error));
  }
  async deactivate(user:CoreUser,kindValue:string,id:string){
    const kind=safeKind(kindValue),tenantId=this.tenant(user,kind);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client,kind);
      const before=(await client.query(`SELECT * FROM ${definition[kind].table} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,id])).rows[0];
      if(!before)throw new NotFoundException("Reference record not found.");
      if(kind==="location_codes"){
        const used=await client.query("SELECT 1 FROM core_locations WHERE tenant_id=$1 AND code=$2 LIMIT 1",[tenantId,before.code]);
        if(used.rowCount)throw new ConflictException("A location code already used by a work location cannot be changed or deactivated.");
      }
      const child=kind==="countries"
        ? await client.query("SELECT EXISTS(SELECT 1 FROM core_hr_states WHERE tenant_id=$1 AND country_id=$2 AND status='active') AS used",[tenantId,id])
        :kind==="states"
          ? await client.query("SELECT EXISTS(SELECT 1 FROM core_hr_cities WHERE tenant_id=$1 AND state_id=$2 AND status='active') AS used",[tenantId,id])
          :{rows:[{used:false}]};
      if(child.rows[0].used)throw new ConflictException("This record has active child records. Deactivate those first.");
      if(before.status==="inactive")return before;
      const after=(await client.query(`UPDATE ${definition[kind].table} SET status='inactive',updated_at=clock_timestamp()
        WHERE tenant_id=$1 AND id=$2 RETURNING *`,[tenantId,id])).rows[0];
      await this.log(client,user,kind,id,"deactivated",before,after,["status"]);
      return after;
    }).catch(error=>this.map(error));
  }
  async seedLocationCodes(user:CoreUser){
    const tenantId=this.tenant(user,"location_codes");
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client,"location_codes");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:location-code-seed`]);
      const existingRows=await client.query<{code:string;in_master:boolean}>(`
        SELECT code,true AS in_master FROM core_hr_location_codes WHERE tenant_id=$1
        UNION
        SELECT code,false AS in_master FROM core_locations WHERE tenant_id=$1 AND code IS NOT NULL`,[tenantId]);
      const blocked=new Set(existingRows.rows.map(row=>row.code.toUpperCase()));
      const existingCount=existingRows.rows.filter(row=>row.in_master).length;
      let total=existingCount,created=0,sequence=1;
      while(total<100&&sequence<=10000){
        const code=`LOC-${String(sequence).padStart(4,"0")}`;sequence++;
        if(blocked.has(code))continue;
        const inserted=await client.query(`INSERT INTO core_hr_location_codes(tenant_id,code,name,status)
          VALUES($1,$2,$2,'active') ON CONFLICT(tenant_id,code) DO NOTHING RETURNING *`,[tenantId,code]);
        const row=inserted.rows[0];
        if(!row)continue;
        await this.log(client,user,"location_codes",row.id,"seeded",null,row,["code","name","status"]);
        blocked.add(code);total++;created++;
      }
      return {created,matched:existingCount,total};
    }).catch(error=>this.map(error));
  }
  async seedIndiaGeography(user:CoreUser){
    const tenantId=this.tenant(user,"countries");
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client,"countries");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:india-geography-seed`]);
      const created={countries:0,states:0,cities:0};
      const matched={countries:0,states:0,cities:0};
      const seed=async(
        kind:"countries"|"states"|"cities",
        table:"core_hr_countries"|"core_hr_states"|"core_hr_cities",
        code:string,
        name:string,
        parent?:{field:"country_id"|"state_id";id:string},
        district?:string,
      )=>{
        const parentClause=parent?` AND ${parent.field}=$2`:"";
        const codeIndex=parent?3:2;
        const nameIndex=codeIndex+1;
        const values=parent?[tenantId,parent.id,code,name]:[tenantId,code,name];
        const found=await client.query<{id:string;status:string}>(
          `SELECT id,status FROM ${table} WHERE tenant_id=$1${parentClause}
            AND (code=$${codeIndex} OR lower(name)=lower($${nameIndex})) FOR UPDATE`,
          values,
        );
        if(found.rows.length>1)throw new ConflictException(`Resolve the duplicate ${kind} code or name before using the starter geography.`);
        let row=found.rows[0];
        if(row){
          if(row.status!=="active")throw new ConflictException(`Activate the existing ${name} record in Reference masters before using it.`);
          matched[kind]++;
          return row;
        }
        const columns=parent?`${parent.field},`:"";
        const cityFields=kind==="cities"?",district":"";
        const insertValues=parent
          ?kind==="cities"?[tenantId,parent.id,code,name,district??null]:[tenantId,parent.id,code,name]
          :[tenantId,code,name];
        const placeholders=insertValues.map((_,index)=>`$${index+1}`).join(",");
        const result=await client.query<{id:string;status:string;code:string;name:string;district?:string|null}>(
          `INSERT INTO ${table}(tenant_id,${columns}code,name${cityFields},status)
           VALUES(${placeholders},'active') RETURNING id,status,code,name${cityFields}`,
          insertValues,
        );
        row=result.rows[0];
        created[kind]++;
        const fields=kind==="countries"?["code","name","status"]
          :kind==="states"?["country_id","code","name","status"]
            :["state_id","code","name","district","status"];
        await this.log(client,user,kind,row.id,"seeded",null,row,fields);
        return row;
      };
      const country=await seed("countries","core_hr_countries","IN","India");
      const stateRecords=[
        {code:"DL",name:"Delhi"},
        {code:"HR",name:"Haryana"},
        {code:"UP",name:"Uttar Pradesh"},
      ];
      const states=new Map<string,{id:string}>();
      for(const state of stateRecords){
        states.set(state.code,await seed("states","core_hr_states",state.code,state.name,{field:"country_id",id:country.id}));
      }
      const cities=[
        {code:"DEL",name:"Delhi",stateCode:"DL",district:"New Delhi"},
        {code:"GGN",name:"Gurgaon",stateCode:"HR",district:"Gurugram"},
        {code:"NOI",name:"Noida",stateCode:"UP",district:"Gautam Buddha Nagar"},
        {code:"FBD",name:"Faridabad",stateCode:"HR",district:"Faridabad"},
      ];
      for(const city of cities){
        const state=states.get(city.stateCode);
        if(!state)throw new ConflictException(`The ${city.name} city is missing its state reference.`);
        await seed("cities","core_hr_cities",city.code,city.name,{field:"state_id",id:state.id},city.district);
      }
      const totalCreated=Object.values(created).reduce((sum,count)=>sum+count,0);
      const totalMatched=Object.values(matched).reduce((sum,count)=>sum+count,0);
      return {created,matched,totalCreated,totalMatched};
    }).catch(error=>this.map(error));
  }
  private async validateParent(client:PoolClient,tenantId:string,kind:ReferenceMasterKind,input:Record<string,unknown>){
    const parent=definition[kind].parent;if(!parent)return;
    const id=input[parent.field];
    if(typeof id!=="string")throw new BadRequestException(`Choose a ${parent.label}.`);
    const found=await client.query(`SELECT status FROM ${parent.table} WHERE tenant_id=$1 AND id=$2 FOR SHARE`,[tenantId,id]);
    if(!found.rowCount||found.rows[0].status!=="active")throw new BadRequestException(`Choose an active ${parent.label}.`);
  }
  private map(error:unknown):never{
    if(error instanceof ZodError)throw new BadRequestException(error.issues.map(issue=>`${issue.path.join(".")}: ${issue.message}`));
    const code=(error as {code?:string})?.code;
    if(code==="23505")throw new ConflictException("A record with this code or name already exists in this parent.");
    if(code==="23503"||code==="23514")throw new ConflictException("The selected parent or field value is not valid.");
    if(code==="42P01"||code==="42703")throw new ServiceUnavailableException("The reference-master schema is not ready.");
    throw error;
  }
}

@Injectable()
export class ApprovalWorkflowMasterService {
  constructor(@Inject(TenantDbService) private readonly db:TenantDbService){}
  private tenant(user:CoreUser){if(!user.tenantId||(!["owner","admin","hr_admin"].includes(user.role)&&!user.permissionCodes?.includes("hrms.masters.view")))throw new ForbiddenException("You do not have access to workflow configuration.");return user.tenantId;}
  private async ready(client:PoolClient){const result=await client.query("SELECT to_regclass('public.core_approval_workflows') IS NOT NULL AS ready");if(!result.rows[0]?.ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"Approval workflow configuration awaits the approved database migration."});}
  async list(user:CoreUser){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{await this.ready(client);
      const result=await client.query(`SELECT * FROM core_approval_workflows WHERE tenant_id=$1 ORDER BY module_code,name,id`,[tenant]);
      return {items:result.rows};
    });
  }
  async create(user:CoreUser,body:unknown,ip:string){
    const tenant=this.tenant(user),input=approvalWorkflowInputSchema.parse(body);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      const result=await client.query(`INSERT INTO core_approval_workflows
        (tenant_id,code,name,module_code,description,steps,escalation_after_days,allow_delegation,auto_approve_when_no_match,status,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$11) RETURNING *`,
        [tenant,input.code,input.name,input.module_code,input.description??null,JSON.stringify(input.steps),input.escalation_after_days??null,input.allow_delegation,input.auto_approve_when_no_match,input.status,user.id]);
      const row=result.rows[0];
      await this.audit(client,user,tenant,row.id,"created",null,row);
      return row;
    }).catch(error=>this.map(error));
  }
  async update(user:CoreUser,id:string,body:unknown){
    const tenant=this.tenant(user),input=approvalWorkflowInputSchema.parse(body);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      const before=(await client.query("SELECT * FROM core_approval_workflows WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[tenant,id])).rows[0];
      if(!before)throw new NotFoundException("Approval workflow not found.");
      const result=await client.query(`UPDATE core_approval_workflows SET code=$3,name=$4,module_code=$5,description=$6,
        steps=$7::jsonb,escalation_after_days=$8,allow_delegation=$9,auto_approve_when_no_match=$10,status=$11,
        updated_by=$12,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [tenant,id,input.code,input.name,input.module_code,input.description??null,JSON.stringify(input.steps),input.escalation_after_days??null,input.allow_delegation,input.auto_approve_when_no_match,input.status,user.id]);
      const row=result.rows[0];
      await this.audit(client,user,tenant,id,"updated",before,row);
      return row;
    }).catch(error=>this.map(error));
  }
  async deactivate(user:CoreUser,id:string){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      const before=(await client.query("SELECT * FROM core_approval_workflows WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[tenant,id])).rows[0];
      if(!before)throw new NotFoundException("Approval workflow not found.");
      if(before.status==="inactive")return before;
      const after=(await client.query("UPDATE core_approval_workflows SET status='inactive',updated_by=$3,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 RETURNING *",[tenant,id,user.id])).rows[0];
      await this.audit(client,user,tenant,id,"deactivated",before,after);
      return after;
    }).catch(error=>this.map(error));
  }
  async history(user:CoreUser,id:string){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.ready(client);
      const exists=await client.query("SELECT 1 FROM core_approval_workflows WHERE tenant_id=$1 AND id=$2",[tenant,id]);
      if(!exists.rowCount)throw new NotFoundException("Approval workflow not found.");
      const rows=await client.query(`SELECT id,action,changed_fields,before_value,after_value,actor_user_id,created_at
        FROM core_master_audit WHERE tenant_id=$1 AND master_key='approval-workflows' AND record_id=$2
        ORDER BY created_at DESC,id DESC LIMIT 100`,[tenant,id]);
      return {items:rows.rows};
    });
  }
  private async audit(client:PoolClient,user:CoreUser,tenant:string,id:string,action:string,before:Record<string,unknown>|null,after:Record<string,unknown>){
    const fields=["code","name","module_code","description","steps","escalation_after_days","allow_delegation","auto_approve_when_no_match","status"];
    const changed=fields.filter(field=>JSON.stringify(before?.[field]??null)!==JSON.stringify(after[field]??null));
    await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
      VALUES($1,'approval-workflows',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenant,id,user.id,action,changed,JSON.stringify(before),JSON.stringify(after)]);
  }
  private map(error:unknown):never{
    if(error instanceof ZodError)throw new BadRequestException(error.issues.map(issue=>`${issue.path.join(".")}: ${issue.message}`));
    const code=(error as {code?:string})?.code;
    if(code==="23505")throw new ConflictException("That workflow code or module/name combination already exists.");
    if(code==="42P01"||code==="42703")throw new ServiceUnavailableException("Approval workflow schema is not ready.");
    throw error;
  }
}
