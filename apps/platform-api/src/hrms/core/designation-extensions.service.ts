import {
  ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";
import { designationCatalogue } from "./designation-catalogue.js";
import type {
  DesignationCatalogueCommit, DesignationCatalogueEntryCreate, DesignationCataloguePreview,
  DesignationReferenceOptionsQuery,
} from "./core.schema.js";
import { hasAnyExplicitPermission, hasExplicitPermission } from "../../security/user-permissions.js";

type CatalogueEntry = {
  seed_code:string;code:string;name:string;group:string;
  action:"create"|"match"|"blocked";record_id?:string;reason?:string;selected:boolean;
  source:"built-in"|"company";
};
type CatalogueSeed={seed_code:string;code:string;name:string;group:string;source:"built-in"|"company"};
type CatalogueManifest = {
  company_id:string;digest:string;items:CatalogueEntry[];
  totals:{to_create:number;matched:number;blocked:number};can_commit:boolean;
};

const managerRoles=new Set(["owner","admin","hr_admin"]);
const dateFilter=(alias:string)=>`(${alias}.effective_from IS NULL OR ${alias}.effective_from<=CURRENT_DATE)
  AND (${alias}.effective_to IS NULL OR ${alias}.effective_to>=CURRENT_DATE)`;
const normalizeName=(value:string)=>value.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("en");
const normalizeCode=(value:string|null)=>value?.trim().toLocaleUpperCase("en")??null;
const optionSpecs={
  departments:{table:"core_departments",label:"name",code:"code",valid:(alias:string)=>`${alias}.archived_at IS NULL AND ${dateFilter(alias)}`,permission:"departments"},
  designations:{table:"core_designations",label:"name",code:"code",valid:(alias:string)=>`${alias}.archived_at IS NULL`,permission:"designations"},
  grades:{table:"core_grades",label:"name",code:"code",valid:(alias:string)=>`${alias}.status='active' AND ${dateFilter(alias)}`,permission:"grades"},
  bands:{table:"core_bands",label:"name",code:"code",valid:(alias:string)=>`${alias}.status='active' AND ${dateFilter(alias)}`,permission:"bands"},
  "job-families":{table:"core_job_families",label:"name",code:"code",valid:(alias:string)=>`${alias}.status='active' AND ${dateFilter(alias)}`,permission:"job-families"},
} as const;

@Injectable()
export class DesignationExtensionsService {
  constructor(@Inject(TenantDbService) private readonly db:TenantDbService){}

  private tenant(user:CoreUser){
    if(!user.tenantId||(!managerRoles.has(user.role)&&!hasAnyExplicitPermission(user,[
      "hrms.masters.view","hrms.masters.create","hrms.masters.edit","hrms.masters.deactivate",
    ])))throw new ForbiddenException("This designation action is not available for your role.");
    return user.tenantId;
  }

  private async allowed(client:PoolClient,user:CoreUser,master:string,action:"view"|"create"){
    if(hasExplicitPermission(user,`hrms.masters.${action}`))return true;
    const result=await client.query(
      `SELECT allowed FROM core_master_action_permissions WHERE tenant_id=$1 AND role_code=$2 AND master_key=$3 AND action=$4`,
      [user.tenantId,user.role,master,action],
    );
    return result.rows[0]?.allowed!==false;
  }

  private async schemaState(client:PoolClient){
    const result=await client.query<{ready:boolean;validation_date:string}>(
      `SELECT
         (SELECT count(*)=8 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='core_designations'
            AND column_name=ANY(ARRAY['code','grade_id','band_id','job_family_id','department_id','reporting_designation_id','is_managerial','is_active']))
         AND to_regclass('public.core_master_audit') IS NOT NULL
         AND to_regclass('public.core_master_seed_claims') IS NOT NULL
         AND to_regclass('public.core_grades') IS NOT NULL
         AND to_regclass('public.core_bands') IS NOT NULL
         AND to_regclass('public.core_job_families') IS NOT NULL AS ready,
         CURRENT_DATE::text AS validation_date`,
    );
    return result.rows[0]!;
  }

  async meta(user:CoreUser){
    this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      const state=await this.schemaState(client);
      const customCatalogueReady=await this.customCatalogueReady(client);
      const canView=state.ready&&await this.allowed(client,user,"designations","view");
      const canSeed=canView&&await this.allowed(client,user,"designations","create");
      return {...state,can_seed:canSeed,custom_catalogue_ready:customCatalogueReady&&canSeed};
    });
  }

  async addCatalogueEntry(user:CoreUser,input:DesignationCatalogueEntryCreate){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.requireReady(client);
      if(!await this.allowed(client,user,"designations","create"))
        throw new ForbiddenException("You do not have permission to add catalogue designations.");
      if(!await this.customCatalogueReady(client))
        throw new ServiceUnavailableException({code:"DESIGNATION_CATALOGUE_MIGRATION_PENDING",message:"Company catalogue additions are waiting for the approved database migration."});
      await this.requireCompany(client,tenant,input.company_id);
      const normalizedCode=input.code.toUpperCase();
      const normalizedName=normalizeName(input.name);
      if(designationCatalogue.some(item=>normalizeCode(item.code)===normalizedCode||normalizeName(item.name)===normalizedName))
        throw new ConflictException("This code or designation is already part of the built-in catalogue.");
      const id=randomUUID();
      const seedCode=`company:${id}`;
      try{
        await client.query(
          `INSERT INTO core_designation_catalogue_entries
             (tenant_id,id,company_id,seed_code,code,name,group_name,created_by_user_id)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [tenant,id,input.company_id,seedCode,normalizedCode,input.name.trim(),input.group.trim(),user.id],
        );
      }catch(error){
        if((error as {code?:string})?.code==="23505")
          throw new ConflictException("A catalogue entry with this code or designation name already exists for this company.");
        throw error;
      }
      await this.audit(client,user,tenant,id,"catalogue_entry_created",
        ["company_id","group","code","name"],null,
        {company_id:input.company_id,group:input.group.trim(),code:normalizedCode,name:input.name.trim(),seed_code:seedCode});
      return {seed_code:seedCode,company_id:input.company_id,group:input.group.trim(),code:normalizedCode,name:input.name.trim()};
    });
  }

  async options(user:CoreUser,query:DesignationReferenceOptionsQuery){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      const state=await this.schemaState(client);
      if(!state.ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"Designation fields are awaiting the approved database migration."});
      const spec=optionSpecs[query.kind];
      if(!await this.allowed(client,user,spec.permission,"view"))throw new ForbiddenException("You do not have permission to view these options.");
      const cursor=query.cursor;
      if(cursor&&!/^[0-9a-f-]{36}$/i.test(cursor))throw new ConflictException("Refresh the options list to continue.");
      const search=query.search?.trim()?`%${query.search.trim().replace(/[\\%_]/g,"\\$&")}%`:null;
      const result=await client.query(
        `SELECT r.id,concat_ws(' · ',NULLIF(r.${spec.code},''),r.${spec.label}) AS label
         FROM ${spec.table} r
         WHERE r.tenant_id=$1 AND r.company_id=$2 AND ${spec.valid("r")}
           AND ($3::text IS NULL OR r.${spec.label} ILIKE $3 OR COALESCE(r.${spec.code},'') ILIKE $3)
           AND ($4::uuid IS NULL OR r.id>$4::uuid)
         ORDER BY r.id LIMIT $5`,
        [tenant,query.company_id,search,cursor??null,query.limit+1],
      );
      const items=result.rows.slice(0,query.limit);
      return {items,next_cursor:result.rows.length>query.limit?items.at(-1)!.id:null};
    });
  }

  async preview(user:CoreUser,input:DesignationCataloguePreview):Promise<CatalogueManifest>{
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.requireReady(client);
      if(!await this.allowed(client,user,"designations","view")||!await this.allowed(client,user,"designations","create"))
        throw new ForbiddenException("You do not have permission to preview or seed designation records.");
      await this.requireCompany(client,tenant,input.company_id);
      return this.manifest(client,tenant,input.company_id,input.selected_codes??[]);
    });
  }

  async commit(user:CoreUser,input:DesignationCatalogueCommit){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      await this.requireReady(client);
      if(!await this.allowed(client,user,"designations","create"))throw new ForbiddenException("You do not have permission to seed designation records.");
      await this.requireCompany(client,tenant,input.company_id);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenant}:designations:${input.company_id}`]);
      const manifest=await this.manifest(client,tenant,input.company_id,input.selected_codes);
      if(manifest.digest!==input.digest)throw new ConflictException("Designation data changed after the preview. Review a refreshed preview before seeding.");
      if(!manifest.can_commit)throw new ConflictException("Resolve the blocked catalogue matches before seeding.");
      let created=0,matched=0;
      for(const item of manifest.items.filter(row=>row.selected)){
        let recordId=item.record_id;
        if(item.action==="create"){
          const result=await client.query(
            `INSERT INTO core_designations(tenant_id,company_id,code,name,level)
             VALUES($1,$2,$3,$4,NULL) RETURNING id`,
            [tenant,input.company_id,item.code,item.name],
          );
          recordId=result.rows[0]?.id;
          if(!recordId)throw new ConflictException("The catalogue insert did not return a designation ID.");
          created++;
          await this.audit(client,user,tenant,recordId,"catalogue_created",["company_id","code","name"],null,
            {company_id:input.company_id,code:item.code,name:item.name,group:item.group});
        }else{
          matched++;
        }
        if(!recordId)throw new ConflictException("A designation match could not be confirmed. Refresh the preview.");
        await client.query(
          `INSERT INTO core_master_seed_claims(tenant_id,company_id,master_key,seed_code,record_id)
           VALUES($1,$2,'designations',$3,$4) ON CONFLICT(tenant_id,company_id,master_key,seed_code) DO NOTHING`,
          [tenant,input.company_id,item.seed_code,recordId],
        );
        if(item.action==="match"){
          await this.audit(client,user,tenant,recordId,"catalogue_match_claimed",["seed_code"],null,
            {seed_code:item.seed_code,company_id:input.company_id});
        }
      }
      return {created,matched,skipped:0};
    });
  }

  private async requireReady(client:PoolClient){
    if(!(await this.schemaState(client)).ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"Designation fields are awaiting the approved database migration."});
  }

  private async customCatalogueReady(client:PoolClient){
    const result=await client.query<{ready:boolean}>(
      "SELECT to_regclass('public.core_designation_catalogue_entries') IS NOT NULL AS ready",
    );
    return result.rows[0]?.ready===true;
  }

  private async requireCompany(client:PoolClient,tenant:string,companyId:string){
    const result=await client.query(
      `SELECT 1 FROM core_legal_entities c WHERE c.tenant_id=$1 AND c.id=$2 AND c.status='active'
       AND ${dateFilter("c")}`,
      [tenant,companyId],
    );
    if(!result.rowCount)throw new ConflictException("Choose an active company that is valid today.");
  }

  private async manifest(client:PoolClient,tenant:string,companyId:string,selectedCodes:string[]=[]):Promise<CatalogueManifest>{
    const customReady=await this.customCatalogueReady(client);
    const customRows=customReady?await client.query<{seed_code:string;code:string;name:string;group_name:string}>(
      `SELECT seed_code,code,name,group_name FROM core_designation_catalogue_entries
       WHERE tenant_id=$1 AND company_id=$2 ORDER BY created_at,id`,
      [tenant,companyId],
    ):null;
    const catalogueItems:CatalogueSeed[]=[
      ...designationCatalogue.map(item=>({...item,source:"built-in" as const})),
      ...(customRows?.rows??[]).map(item=>({
        seed_code:item.seed_code,code:item.code,name:item.name,group:item.group_name,
        source:"company" as const,
      })),
    ];
    const knownCodes=new Set(catalogueItems.map(item=>item.seed_code));
    const selected=new Set(selectedCodes);
    if(selected.size!==selectedCodes.length||[...selected].some(code=>!knownCodes.has(code)))
      throw new ConflictException("Select valid designation rows from the catalogue and preview again.");
    const [recordsResult,claimsResult]=await Promise.all([
      client.query<{id:string;company_id:string|null;code:string|null;name:string;archived_at:string|null}>(
        `SELECT id,company_id,code,name,archived_at FROM core_designations
         WHERE tenant_id=$1 AND (company_id=$2 OR lower(regexp_replace(btrim(name),'\\s+',' ','g'))=ANY($3::text[]))`,
        [tenant,companyId,catalogueItems.map(item=>normalizeName(item.name))],
      ),
      client.query<{seed_code:string;record_id:string;company_id:string|null;code:string|null;name:string|null;archived_at:string|null}>(
        `SELECT c.seed_code,c.record_id,d.company_id,d.code,d.name,d.archived_at
         FROM core_master_seed_claims c LEFT JOIN core_designations d
           ON d.tenant_id=c.tenant_id AND d.id=c.record_id
         WHERE c.tenant_id=$1 AND c.company_id=$2 AND c.master_key='designations'`,
        [tenant,companyId],
      ),
    ]);
    const records=recordsResult.rows;
    const claims=new Map(claimsResult.rows.map(row=>[row.seed_code,row]));
    const items:CatalogueEntry[]=catalogueItems.map(seed=>{
      const selected=selectedCodes.includes(seed.seed_code);
      const claim=claims.get(seed.seed_code);
      if(claim){
        if(!claim.name||claim.company_id!==companyId)
          return {...seed,selected,action:"blocked",reason:"The catalogue claim no longer points to a designation in this company."};
        return {...seed,selected,action:"match",record_id:claim.record_id,reason:claim.archived_at?"Already seeded and archived; it will remain archived.":"Already seeded; existing edits will be preserved."};
      }
      const scoped=records.filter(row=>row.company_id===companyId);
      const codeMatches=scoped.filter(row=>normalizeCode(row.code)===seed.code);
      const nameMatches=scoped.filter(row=>normalizeName(row.name)===normalizeName(seed.name));
      const externalName=records.some(row=>row.company_id!==companyId&&normalizeName(row.name)===normalizeName(seed.name));
      if(codeMatches.length>1||nameMatches.length>1)
        return {...seed,selected,action:"blocked",reason:"More than one existing designation matches; review the records manually."};
      if(codeMatches.length&&nameMatches.length&&codeMatches[0]!.id!==nameMatches[0]!.id)
        return {...seed,selected,action:"blocked",reason:"The code and name point to different records."};
      if(codeMatches.length&&nameMatches.length)
        return {...seed,selected,action:"match",record_id:codeMatches[0]!.id,reason:codeMatches[0]!.archived_at?"Matching designation is archived; it will stay archived.":"Exact code and name match; no fields will be changed."};
      if(nameMatches.length)
        return {...seed,selected,action:"match",record_id:nameMatches[0]!.id,reason:nameMatches[0]!.archived_at?"Name match is archived; it will stay archived.":"Name match; the existing code and all edits will be preserved."};
      if(codeMatches.length)
        return {...seed,selected,action:"blocked",reason:"This code already belongs to a differently named designation."};
      if(externalName)
        return {...seed,selected,action:"blocked",reason:"The same designation name exists outside this company scope; it will not be mapped across companies."};
      return {...seed,selected,action:"create",reason:"Will add a new designation with no grade, band, job family, department, manager flag, or reporting link assigned."};
    });
    const chosen=items.filter(item=>item.selected);
    const totals={
      to_create:chosen.filter(item=>item.action==="create").length,
      matched:chosen.filter(item=>item.action==="match").length,
      blocked:chosen.filter(item=>item.action==="blocked").length,
    };
    const digest=createHash("sha256").update(JSON.stringify({company_id:companyId,items:items.map(({seed_code,code,name,action,record_id,reason,selected})=>({seed_code,code,name,action,record_id,reason,selected}))})).digest("hex");
    return {company_id:companyId,digest,items,totals,can_commit:chosen.length>0&&totals.blocked===0};
  }

  private async audit(
    client:PoolClient,user:CoreUser,tenant:string,recordId:string,action:string,fields:string[],
    before:Record<string,unknown>|null,after:Record<string,unknown>,
  ){
    await client.query(
      `INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
       VALUES($1,'designations',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenant,recordId,user.id,action,fields,before?JSON.stringify(before):null,JSON.stringify(after)],
    );
  }
}
