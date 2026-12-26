import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ZodError } from "zod";
import { TenantDbService } from "../database/tenant-db.service.js";
import { EmployeeDocumentStorage } from "./core/employee-document-storage.js";
import type { CoreUser } from "./core/core.service.js";
import { auditSnapshot, cleanInput, masterActions, masterDefinition, masterFieldGuide, queryFor, safeMaster, requireUsableCompany,
  type MasterAction, type MasterDefinition, type MasterQuery, type MasterRow } from "./master-registry.js";
import { masterWorkbook, parseMasterFile, validatedLogo } from "./master-files.js";
import { catalogueScopeSchema } from "./core/organisation-reference.schema.js";
import { validateReferenceLinks } from "./core/company-reference-links.js";
import { hasAnyExplicitPermission, hasExplicitPermission } from "../security/user-permissions.js";

@Injectable()
export class MastersService {
  constructor(@Inject(TenantDbService) private readonly db:TenantDbService,
    @Inject(EmployeeDocumentStorage) private readonly storage:EmployeeDocumentStorage){}

  private identity(user:CoreUser) {
    if(!user.tenantId||(!["owner","admin","hr_admin"].includes(user.role)&&!hasAnyExplicitPermission(user,[
      "hrms.masters.view","hrms.masters.create","hrms.masters.edit",
      "hrms.masters.deactivate","hrms.masters.import","hrms.masters.export",
    ])))
      throw new ForbiddenException("This master action is not available for your role.");
    return user.tenantId;
  }
  private async ready(client:PoolClient,definition:MasterDefinition){
    const result=await client.query(`SELECT to_regclass('public.core_legal_entities') IS NOT NULL
      AND to_regclass('public.core_master_audit') IS NOT NULL
      AND to_regclass('public.core_master_action_permissions') IS NOT NULL
      AND to_regclass($1) IS NOT NULL
      AND (NOT $2::boolean OR to_regclass('public.core_master_seed_claims') IS NOT NULL)
      AND (NOT $3::boolean OR to_regclass('public.core_document_type_seed_claims') IS NOT NULL)
      AND (NOT $4::boolean OR to_regclass('public.core_tenant_master_seed_claims') IS NOT NULL)
      AND (NOT $5::boolean OR to_regclass('public.core_employee_categories') IS NOT NULL)
      AND (NOT $6::boolean OR to_regclass('public.core_document_types') IS NOT NULL) AS ready`,
      [`public.${definition.table}`,Boolean(definition.catalogue),
        definition.tenantSeedClaims==="document-types",definition.tenantSeedClaims==="tenant-masters",
        definition.key==="document-checklists",definition.key==="document-checklists"]);
    return result.rows[0]?.ready===true;
  }
  private async capabilities(client:PoolClient,user:CoreUser,definition:MasterDefinition){
    if(user.accessProfileAssigned) {
      const permissionForAction:Record<MasterAction,string>={
        view:"hrms.masters.view",
        create:"hrms.masters.create",
        edit:"hrms.masters.edit",
        deactivate:"hrms.masters.deactivate",
        import:"hrms.masters.import",
        export:"hrms.masters.export",
      };
      return Object.fromEntries(masterActions.map(action=>[
        action,hasExplicitPermission(user,permissionForAction[action]),
      ])) as Record<MasterAction,boolean>;
    }
    const overrides=await client.query<{action:MasterAction;allowed:boolean}>(
      "SELECT action,allowed FROM core_master_action_permissions WHERE tenant_id=$1 AND master_key=$2 AND role_code=$3",
      [user.tenantId,definition.key,user.role],
    );
    const permissions=Object.fromEntries(masterActions.map(action=>[action,true])) as Record<MasterAction,boolean>;
    for(const row of overrides.rows)permissions[row.action]=row.allowed;
    // No action may disclose a record when view is denied.
    if(!permissions.view)for(const action of masterActions)permissions[action]=false;
    permissions.import=permissions.import&&permissions.create;
    return permissions;
  }
  private async transaction<T>(user:CoreUser,key:string,actions:MasterAction[],write:boolean,
    run:(client:PoolClient,definition:MasterDefinition,tenantId:string)=>Promise<T>){
    const tenantId=this.identity(user);const definition=masterDefinition(key);
    try{return await this.db.withTenantTransaction(async client=>{
      if(!await this.ready(client,definition))throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"This master is awaiting approval of its database migration."});
      const permissions=await this.capabilities(client,user,definition);
      if(actions.some(action=>!permissions[action]))throw new ForbiddenException("You do not have permission for this master action.");
      // The department/default-center relationship is circular: all its writers use this lock order.
      if(write&&key==="cost-centers")await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:department-tree`]);
      if(write)await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:masters:${key}`]);
      return run(client,definition,tenantId);
    });}catch(error){
      if(error instanceof ZodError)throw new BadRequestException(error.issues.map(issue=>`${issue.path.join(".")}: ${issue.message}`));
      const code=(error as {code?:string})?.code;
      if(code==="23505")throw new ConflictException(
        key==="companies"?"That company code already exists in this workspace.":
          definition.scope==="tenant"?"That code or name already exists in this workspace.":"That code or name already exists in this company.",
      );
      if(["23503","23514","42501"].includes(code??""))throw new ConflictException("The record did not pass company relationship, validity or workspace checks.");
      if(["40001","40P01"].includes(code??""))throw new ConflictException("A related record changed concurrently. Review it and retry.");
      if(["42P01","42703"].includes(code??""))throw new ServiceUnavailableException("Master schema is not ready. Ask the operator to review the approved migration status.");
      throw error;
    }
  }
  async meta(user:CoreUser,key:string){
    this.identity(user);const definition=masterDefinition(key);
    return this.db.withTenantTransaction(async client=>{
      const ready=await this.ready(client,definition);
      const validationDate=(await client.query("SELECT CURRENT_DATE::text AS validation_date")).rows[0].validation_date as string;
      return {ready,scope:definition.scope,validation_date:validationDate,field_guide:masterFieldGuide(definition),permissions:ready?await this.capabilities(client,user,definition):
        Object.fromEntries(masterActions.map(action=>[action,false]))};
    });
  }
  private where(definition:MasterDefinition,tenantId:string,query:MasterQuery){
    const values:unknown[]=[tenantId];const terms=["tenant_id=$1"];
    if(query.search){
      // Escape LIKE metacharacters: a user's % or _ is literal search text.
      values.push(`%${query.search.replace(/[\\%_]/g,"\\$&")}%`);
      terms.push(`(${definition.search.map(field=>`${field} ILIKE $${values.length}`).join(" OR ")})`);
    }
    if(query.status!=="all"){values.push(query.status);terms.push(`status=$${values.length}`);}
    if(definition.scope==="company"&&query.company_id){values.push(query.company_id);terms.push(`company_id=$${values.length}`);}
    return {sql:terms.join(" AND "),values};
  }
  async list(user:CoreUser,key:string,input:unknown){
    return this.transaction(user,key,["view"],false,async(client,definition,tenantId)=>{
      const query=queryFor(definition,input);const where=this.where(definition,tenantId,query);
      const count=await client.query(`SELECT count(*)::int AS total FROM ${definition.table} WHERE ${where.sql}`,where.values);
      const order=`${definition.sort[query.sort]} ${query.direction==="desc"?"DESC":"ASC"} NULLS LAST,id ASC`;
      const rows=await client.query<MasterRow>(`SELECT * FROM ${definition.table} WHERE ${where.sql} ORDER BY ${order}
        LIMIT $${where.values.length+1} OFFSET $${where.values.length+2}`,[...where.values,query.page_size,(query.page-1)*query.page_size]);
      const items=rows.rows.map(row=>safeMaster(definition,row));
      if(key==="cost-centers"&&rows.rowCount){
        const names=await client.query(`SELECT cc.id,d.name AS department_name,e.full_name AS owner_name FROM core_cost_centers cc
          LEFT JOIN core_departments d ON d.tenant_id=cc.tenant_id AND d.company_id=cc.company_id AND d.id=cc.department_id
          LEFT JOIN core_employees e ON e.tenant_id=cc.tenant_id AND e.company_id=cc.company_id AND e.id=cc.owner_id
          WHERE cc.tenant_id=$1 AND cc.id=ANY($2::uuid[])`,[tenantId,rows.rows.map(row=>row.id)]);
        const labels=new Map(names.rows.map(row=>[row.id,row]));
        for(const item of items){const label=labels.get(item.id);item.department_name=label?.department_name??null;item.owner_name=label?.owner_name??null;}
      }
      return {items,total:count.rows[0].total,page:query.page,page_size:query.page_size};
    });
  }
  private async row(client:PoolClient,definition:MasterDefinition,tenantId:string,id:string,lock=false){
    const result=await client.query<MasterRow>(`SELECT * FROM ${definition.table} WHERE tenant_id=$1 AND id=$2${lock?" FOR UPDATE":""}`,[tenantId,id]);
    if(!result.rows[0])throw new NotFoundException("This record does not exist in your workspace.");
    return result.rows[0];
  }
  async get(user:CoreUser,key:string,id:string){
    return this.transaction(user,key,["view"],false,async(client,definition,tenantId)=>safeMaster(definition,await this.row(client,definition,tenantId,id)));
  }
  private async audit(client:PoolClient,user:CoreUser,definition:MasterDefinition,action:string,before:MasterRow|undefined,after:MasterRow){
    const changedFields=[...definition.fields,"logo_object_key"].filter(field=>
      before ? JSON.stringify(before[field])!==JSON.stringify(after[field]) : after[field]!=null);
    await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::text[])`,
      [user.tenantId,definition.key,after.id,user.id,action,JSON.stringify(auditSnapshot(definition,before)),
        JSON.stringify(auditSnapshot(definition,after)),changedFields.map(field=>field==="logo_object_key"?"logo":field)]);
  }
  private async insert(client:PoolClient,user:CoreUser,definition:MasterDefinition,input:Record<string,unknown>,action="created"){
    await this.companyScope(client,definition,user.tenantId!,input);
    await this.validateEmployeeSetupReferences(client,definition,user.tenantId!,input);
    const fields=definition.fields.filter(field=>input[field]!==undefined);
    const result=await client.query<MasterRow>(`INSERT INTO ${definition.table}(tenant_id,${fields.join(",")})
      VALUES($1,${fields.map((_,i)=>`$${i+2}`).join(",")}) RETURNING *`,[user.tenantId,...fields.map(field=>input[field])]);
    const row=result.rows[0]!;await this.audit(client,user,definition,action,undefined,row);return row;
  }
  async create(user:CoreUser,key:string,body:unknown){
    return this.transaction(user,key,["view","create"],true,async(client,definition)=>safeMaster(definition,await this.insert(client,user,definition,cleanInput(definition,body))));
  }
  async update(user:CoreUser,key:string,id:string,body:unknown){
    return this.transaction(user,key,["view","edit"],true,async(client,definition,tenantId)=>{
      const before=await this.row(client,definition,tenantId,id,true);
      const input=cleanInput(definition,body,before);
      if(definition.scope==="company"&&input.company_id!==before.company_id)
        throw new BadRequestException("Company ownership cannot be changed. Create a separate record instead.");
      await this.companyScope(client,definition,tenantId,input,before);
      await this.validateEmployeeSetupReferences(client,definition,tenantId,input);
      if(input.status==="inactive"&&before.status!=="inactive")
        throw new BadRequestException("Use Deactivate to review dependencies first.");
      if(before.status==="active"&&input.status==="draft")
        throw new BadRequestException("Deactivate this record before returning it to draft.");
      // Skip columns a pending migration has not added yet, unless a value was sent for them.
      const fields=definition.fields.filter(field=>field in before||input[field]!==undefined);
      const result=await client.query<MasterRow>(`UPDATE ${definition.table} SET ${fields.map((field,i)=>`${field}=$${i+3}`).join(",")},
        updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 RETURNING *`,[tenantId,id,...fields.map(field=>input[field]??null)]);
      const after=result.rows[0]!;await this.audit(client,user,definition,"updated",before,after);return safeMaster(definition,after);
    });
  }
  async clone(user:CoreUser,key:string,id:string,body:unknown){
    return this.transaction(user,key,["view","create"],true,async(client,definition,tenantId)=>{
      const before=await this.row(client,definition,tenantId,id);
      const allowed=definition.scope==="company"?["code","name"]:["code"];
      if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(key=>!allowed.includes(key)))
        throw new BadRequestException("Provide a new unique code.");
      const base:Record<string,unknown>={};
      for(const field of definition.cloneFields)if(before[field]!=null)base[field]=before[field];
      const input=cleanInput(definition,{...base,...body,status:"draft"});
      if(input.code===before.code)throw new ConflictException("A clone needs a new unique code.");
      return safeMaster(definition,await this.insert(client,user,definition,input,"cloned"));
    });
  }
  private async companyScope(client:PoolClient,definition:MasterDefinition,tenantId:string,input:Record<string,unknown>,previous?:MasterRow){
    if(definition.scope!=="company")return;
    if(typeof input.company_id!=="string")throw new BadRequestException("Choose a company for this record.");
    await requireUsableCompany(client,tenantId,input.company_id);
    await validateReferenceLinks(client,tenantId,input,definition.references??[],previous);
  }
  private async usages(client:PoolClient,definition:MasterDefinition,tenantId:string,id:string){
    const items=[];
    // Fixed server-owned dependency registry; new masters register their own
    // tenant/company-aware queries, never table identifiers supplied by the client.
    for(const {table,module,label,reference} of definition.dependencies){
      // A later additive dependency cannot exist before its table is applied.
      if(!(await client.query("SELECT to_regclass($1) IS NOT NULL AS present",[`public.${table}`])).rows[0].present)continue;
      // Existing tables can acquire a dependency column in a later additive migration.
      if(!(await client.query(`SELECT EXISTS(SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name=$1 AND column_name=$2) AS present`,[table,reference])).rows[0].present)continue;
      const result=await client.query(`SELECT count(*)::int AS count FROM ${table} WHERE tenant_id=$1 AND ${reference}=$2`,[tenantId,id]);
      const count=result.rows[0].count as number;
      const examples=count? (await client.query(`SELECT id,${label} AS label FROM ${table} WHERE tenant_id=$1 AND ${reference}=$2 ORDER BY id LIMIT 5`,[tenantId,id])).rows:[];
      items.push({module,count,examples});
    }
    if(definition.key==="document-types"&&
      (await client.query("SELECT to_regclass('public.core_document_checklist_templates') IS NOT NULL AS present")).rows[0].present){
      const result=await client.query<{count:number}>(
        `SELECT count(*)::int AS count FROM core_document_checklist_templates
          WHERE tenant_id=$1 AND $2::text=ANY(document_type_codes)`,
        [tenantId,(await this.row(client,definition,tenantId,id)).code],
      );
      const count=result.rows[0]?.count??0;
      if(count)items.push({module:"Document checklists",count,examples:[]});
    }
    return {total:items.reduce((sum,item)=>sum+item.count,0),items};
  }
  private async validateEmployeeSetupReferences(client:PoolClient,definition:MasterDefinition,tenantId:string,input:Record<string,unknown>){
    if(definition.key!=="document-checklists")return;
    const categoryId=input.employee_category_id;
    if(categoryId){
      const category=await client.query(`SELECT 1 FROM core_employee_categories WHERE tenant_id=$1 AND id=$2`,
        [tenantId,categoryId]);
      if(!category.rowCount)throw new BadRequestException("Choose an employee category from this workspace.");
    }
    const codes=input.document_type_codes;
    if(!Array.isArray(codes))throw new BadRequestException("Choose valid document types.");
    if(!codes.length&&input.status==="active")throw new BadRequestException("An active checklist must include at least one document type.");
    if(codes.length){
      const valid=await client.query<{code:string}>(
        `SELECT code FROM core_document_types WHERE tenant_id=$1 AND status='active'
          AND code=ANY($2::text[]) AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
          AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`,
        [tenantId,codes],
      );
      if(valid.rowCount!==codes.length)throw new BadRequestException("Every checklist document must be an active document type in this workspace.");
    }
  }
  async dependencies(user:CoreUser,key:string,id:string){
    return this.transaction(user,key,["view"],false,async(client,definition,tenantId)=>{
      await this.row(client,definition,tenantId,id);return this.usages(client,definition,tenantId,id);
    });
  }
  async deactivate(user:CoreUser,key:string,id:string){
    return this.transaction(user,key,["view","deactivate"],true,async(client,definition,tenantId)=>{
      const before=await this.row(client,definition,tenantId,id,true);
      const dependencies=await this.usages(client,definition,tenantId,id);
      if(dependencies.total)throw new ConflictException({message:"This record is in use. Review linked records before deactivating it.",dependencies});
      if(before.status==="inactive")return safeMaster(definition,before);
      const after=(await client.query<MasterRow>(`UPDATE ${definition.table} SET status='inactive',updated_at=clock_timestamp()
        WHERE tenant_id=$1 AND id=$2 RETURNING *`,[tenantId,id])).rows[0]!;
      await this.audit(client,user,definition,"deactivated",before,after);return safeMaster(definition,after);
    });
  }
  async seedDrafts(user:CoreUser,key:string){
    return this.transaction(user,key,["view","create"],true,async(client,definition,tenantId)=>{
      if(definition.tenantCatalogue){
        if(!definition.tenantSeedClaims)throw new BadRequestException("This catalogue is not available for seeding.");
        if(!definition.tenantCatalogue.length)return {created:0,matched:0,skipped:0};
        let created=0,matched=0,skipped=0;
        for(const item of definition.tenantCatalogue){
          const seedCode=String(item.code);
          const claim=definition.tenantSeedClaims==="document-types"
            ?await client.query("SELECT record_id FROM core_document_type_seed_claims WHERE tenant_id=$1 AND seed_code=$2",[tenantId,seedCode])
            :await client.query("SELECT record_id FROM core_tenant_master_seed_claims WHERE tenant_id=$1 AND master_key=$2 AND seed_code=$3",[tenantId,key,seedCode]);
          if(claim.rowCount){skipped++;continue;}
          const match=await client.query<MasterRow>(`SELECT * FROM ${definition.table}
            WHERE tenant_id=$1
              AND (code=$2 OR lower(regexp_replace(btrim(name),'\\s+',' ','g'))=lower($3))
            ORDER BY (code=$2) DESC,id LIMIT 1 FOR UPDATE`,[tenantId,seedCode,String(item.name)]);
          let record=match.rows[0];
          if(record){matched++;await this.audit(client,user,definition,"catalogue_matched",record,record);}
          else{record=await this.insert(client,user,definition,
            cleanInput(definition,{...item,status:"active"}),"catalogue_seeded");created++;}
          if(definition.tenantSeedClaims==="document-types")
            await client.query(`INSERT INTO core_document_type_seed_claims(tenant_id,seed_code,record_id)
              VALUES($1,$2,$3)`,[tenantId,seedCode,record.id]);
          else
            await client.query(`INSERT INTO core_tenant_master_seed_claims(tenant_id,master_key,seed_code,record_id)
              VALUES($1,$2,$3,$4)`,[tenantId,key,seedCode,record.id]);
        }
        return {created,matched,skipped};
      }
      if(!definition.draftSeedCodes)throw new BadRequestException("This master has no approved draft seed.");
      const count=(await client.query(`SELECT count(*)::int AS total FROM ${definition.table} WHERE tenant_id=$1`,[tenantId])).rows[0].total;
      if(count)return {created:0};
      for(const code of definition.draftSeedCodes)
        await this.insert(client,user,definition,cleanInput(definition,{code}),"draft_seeded");
      return {created:definition.draftSeedCodes.length};
    });
  }
  async seedCatalogue(user:CoreUser,key:string,body:unknown){
    return this.transaction(user,key,["view","create"],true,async(client,definition,tenantId)=>{
      if(!definition.catalogue||definition.scope!=="company")throw new BadRequestException("This master has no approved catalogue.");
      const {company_id}=catalogueScopeSchema.parse(body);
      await requireUsableCompany(client,tenantId,company_id);
      let created=0,matched=0,skipped=0;
      for(const item of definition.catalogue){
        const claim=await client.query(`SELECT record_id FROM core_master_seed_claims
          WHERE tenant_id=$1 AND company_id=$2 AND master_key=$3 AND seed_code=$4`,[tenantId,company_id,key,item.code]);
        if(claim.rowCount){skipped++;continue;}
        const match=await client.query<MasterRow>(`SELECT * FROM ${definition.table}
          WHERE tenant_id=$1 AND company_id=$2
            AND (code=$3 OR lower(regexp_replace(btrim(name),'\\s+',' ','g'))=lower($4))
          ORDER BY (code=$3) DESC,id LIMIT 1 FOR UPDATE`,[tenantId,company_id,item.code,item.name]);
        let record=match.rows[0];
        if(record){matched++;await this.audit(client,user,definition,"catalogue_matched",record,record);}
        else{record=await this.insert(client,user,definition,cleanInput(definition,{...item,company_id,status:"active"}),"catalogue_seeded");created++;}
        await client.query(`INSERT INTO core_master_seed_claims(tenant_id,company_id,master_key,seed_code,record_id)
          VALUES($1,$2,$3,$4,$5)`,[tenantId,company_id,key,item.code,record.id]);
      }
      return {created,matched,skipped};
    });
  }
  async auditHistory(user:CoreUser,key:string,id:string){
    return this.transaction(user,key,["view"],false,async(client,definition,tenantId)=>{
      await this.row(client,definition,tenantId,id);
      return {items:(await client.query(`SELECT id,action,changed_fields,created_at,actor_user_id,before_value,after_value FROM core_master_audit
        WHERE tenant_id=$1 AND master_key=$2 AND record_id=$3 ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId,key,id])).rows};
    });
  }
  async file(user:CoreUser,key:string,kind:"template"|"export",format:"csv"|"xlsx",input:unknown){
    return this.transaction(user,key,[kind==="export"?"export":"import","view"],false,async(client,definition,tenantId)=>{
      const fields=[...definition.fields];
      let rows:unknown[][]=[];
      if(kind==="export"){
        const query=queryFor(definition,input);const where=this.where(definition,tenantId,query);
        const records=await client.query<MasterRow>(`SELECT * FROM ${definition.table} WHERE ${where.sql}
          ORDER BY ${definition.sort[query.sort]} ${query.direction==="desc"?"DESC":"ASC"} NULLS LAST,id ASC LIMIT 10001`,where.values);
        if(records.rowCount!>10000)throw new BadRequestException("Narrow your filters to export at most 10,000 records.");
        rows=records.rows.map(row=>fields.map(field=>definition.sensitive.includes(field)?"":row[field] instanceof Date?
          (row[field] as Date).toISOString().slice(0,10):row[field]??""));
      }
      const guide=kind==="template"?masterFieldGuide(definition):undefined;
      return {bytes:await masterWorkbook(fields,rows,format,guide),name:`${key}-${kind}.${format}`};
    });
  }
  private async importPreview(client:PoolClient,definition:MasterDefinition,tenantId:string,file:Awaited<ReturnType<typeof parseMasterFile>>,companyId?:string){
    if(!file.headers.includes("code")||file.headers.some(key=>!definition.fields.includes(key)))
      throw new BadRequestException("Use the downloaded template headers, including code. Logos cannot be imported.");
    const named=definition.fields.includes("name");
    const existingRows=(await client.query(`SELECT code${named?",name":""} FROM ${definition.table} WHERE tenant_id=$1${companyId?" AND company_id=$2":""}`,[tenantId,...(companyId?[companyId]:[])])).rows;
    const existing=new Set(existingRows.map(row=>row.code));
    const normalizedName=(value:unknown)=>typeof value==="string"?value.trim().replace(/\s+/g," ").toLowerCase():"";
    const existingNames=new Set(named?existingRows.map(row=>normalizedName(row.name)):[]);
    const seen=new Set<string>(),seenNames=new Set<string>();const inputs:Record<string,unknown>[]=[];
    const rows=await Promise.all(file.rows.map(async row=>{
      const body:Record<string,unknown>={};const errors:string[]=[];
      file.headers.forEach((header,i)=>{
        const value=row.values[i]??"";
        if(value==="")return;
        body[header]=definition.numbers?.includes(header)?Number(value):
          definition.booleans?.includes(header)?value==="true"?true:value==="false"?false:value:value;
      });
      if(companyId){
        if(body.company_id&&String(body.company_id).toLowerCase()!==companyId.toLowerCase())errors.push("Company does not match the selected import company.");
        body.company_id=companyId;
      }
      const code=String(body.code??"").toUpperCase();
      try{
        const input=cleanInput(definition,body);inputs.push(input);
        await validateReferenceLinks(client,tenantId,input,definition.references??[]);
      }
      catch(error){
        if(error instanceof ZodError)errors.push(...error.issues.map(issue=>`${issue.path.join(".")}: ${issue.message}`));
        else if(error instanceof BadRequestException)errors.push(error.message);
        else throw error;
      }
      if(seen.has(code))errors.push("Duplicate code within this file.");
      if(existing.has(code))errors.push("Code already exists; imports create only and never overwrite existing records.");
      const rowName=normalizedName(body.name);
      if(named&&rowName){
        if(seenNames.has(rowName))errors.push("Duplicate name within this file.");
        if(existingNames.has(rowName))errors.push("Name already exists in this company.");
        seenNames.add(rowName);
      }
      seen.add(code);
      return {row:row.row,code,errors};
    }));
    return {valid:rows.length>0&&rows.every(row=>!row.errors.length),rows,total:rows.length,inputs};
  }
  async importFile(user:CoreUser,key:string,body:unknown,name:string|undefined,commit:boolean,companyId?:string){
    // Parse only AFTER authorization, to avoid using parser resources for denied users.
    return this.transaction(user,key,["view","import","create"],commit,async(client,definition,tenantId)=>{
      if(definition.scope==="company"){
        companyId=catalogueScopeSchema.parse({company_id:companyId}).company_id;
        await requireUsableCompany(client,tenantId,companyId);
      }else if(companyId)throw new BadRequestException("This master does not accept an import company.");
      const file=await parseMasterFile(body,name);
      const preview=await this.importPreview(client,definition,tenantId,file,companyId);
      if(!commit){const {inputs:_,...safe}=preview;return safe;}
      if(!preview.valid)throw new BadRequestException({message:"Import failed validation. Nothing was written.",rows:preview.rows});
      for(const input of preview.inputs)await this.insert(client,user,definition,input,"imported");
      return {imported:preview.total};
    });
  }
  private logoKey(user:CoreUser,key:string,id:string){return `tenants/${user.tenantId}/masters/${key}/${id}/`;}
  async uploadLogo(user:CoreUser,key:string,id:string,body:unknown,name?:string,type?:string){
    let uploadedKey:string|undefined;
    try{return await this.transaction(user,key,["view","edit"],true,async(client,definition,tenantId)=>{
      if(!definition.supportsLogo)throw new BadRequestException("Logos are not supported for this master.");
      const before=await this.row(client,definition,tenantId,id,true);
      const bytes=await validatedLogo(body,name,type);
      uploadedKey=`${this.logoKey(user,key,id)}${randomUUID()}.png`;
      uploadedKey=await this.storage.upload(uploadedKey,bytes,"image/png")||uploadedKey;
      const after=(await client.query<MasterRow>(`UPDATE ${definition.table} SET logo_object_key=$3,updated_at=clock_timestamp()
        WHERE tenant_id=$1 AND id=$2 RETURNING *`,[tenantId,id,uploadedKey])).rows[0]!;
      await this.audit(client,user,definition,"logo_uploaded",before,after);return safeMaster(definition,after);
    });}catch(error){
      if(uploadedKey){try{await this.storage.remove(uploadedKey);}catch{/* Private orphan, never exposed. Do not replace original failure. */}}
      throw error;
    }
  }
  async logo(user:CoreUser,key:string,id:string){
    return this.transaction(user,key,["view"],false,async(client,definition,tenantId)=>{
      if(!definition.supportsLogo)throw new BadRequestException("Logos are not supported for this master.");
      const row=await this.row(client,definition,tenantId,id);
      if(typeof row.logo_object_key!=="string"||!row.logo_object_key.startsWith(this.logoKey(user,key,id)))
        throw new NotFoundException("No logo is available for this company.");
      return this.storage.download(row.logo_object_key);
    });
  }
  async workspaceLogo(user:CoreUser):Promise<Buffer|null>{
    if(!user.tenantId)throw new ForbiddenException("This workspace logo is not available.");
    return this.db.withTenantTransaction(async client=>{
      const ready=await client.query("SELECT to_regclass('public.core_legal_entities') IS NOT NULL AS ready");
      if(!ready.rows[0]?.ready)return null;
      const result=await client.query<{id:string;status:string;logo_object_key:string}>(`
        SELECT id,status,logo_object_key
        FROM core_legal_entities
        WHERE tenant_id=$1 AND logo_object_key IS NOT NULL
        ORDER BY (status='active') DESC,code,id`,[user.tenantId]);
      const active=result.rows.filter(row=>row.status==="active");
      const selected=active.length===1?active[0]:active.length===0&&result.rows.length===1?result.rows[0]:null;
      if(!selected||!selected.logo_object_key.startsWith(this.logoKey(user,"companies",selected.id)))return null;
      return this.storage.download(selected.logo_object_key);
    });
  }
  async removeLogo(user:CoreUser,key:string,id:string){
    return this.transaction(user,key,["view","edit"],true,async(client,definition,tenantId)=>{
      if(!definition.supportsLogo)throw new BadRequestException("Logos are not supported for this master.");
      const before=await this.row(client,definition,tenantId,id,true);
      const after=(await client.query<MasterRow>(`UPDATE ${definition.table} SET logo_object_key=NULL,updated_at=clock_timestamp()
        WHERE tenant_id=$1 AND id=$2 RETURNING *`,[tenantId,id])).rows[0]!;
      await this.audit(client,user,definition,"logo_removed",before,after);return safeMaster(definition,after);
    });
  }
}
