import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";
import type { PoolClient } from "pg";
import { hasAnyExplicitPermission, hasExplicitPermission } from "../../security/user-permissions.js";

const departments = [
  "Human Resources","Talent Acquisition","Payroll","HR Operations","Learning and Development","Finance","Accounts Payable","Accounts Receivable","Taxation","Internal Audit",
  "Engineering","Quality Assurance","DevOps","Data and Analytics","Product Management","UI/UX Design","IT Infrastructure","Information Security",
  "Sales","Business Development","Marketing","Customer Support","Operations","Procurement","Administration","Facilities","Legal and Compliance",
  "Corporate Communications","Projects","Training","Security","Transport","Cafeteria","Research","Strategy Office",
];
const extraCenters:Record<string,string[]>={
  "Talent Acquisition":["Recruitment Operations"],Payroll:["Statutory Compliance"],Engineering:["Product Engineering"],
  "Customer Support":["Customer Success"],Finance:["Treasury"],
};
const key=(value:string)=>value.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/[^A-Z0-9]+/g,"_").replace(/^_|_$/g,"").slice(0,28);
type Entry={seed_code:string;code:string;name:string;department_code?:string;department_name?:string;department_id?:string;action:"create"|"match"|"blocked";record_id?:string;reason?:string;selected?:boolean};
type Manifest={departments:Entry[];cost_centers:Entry[];totals:{departments_to_create:number;cost_centers_to_create:number;matched:number;blocked:number};can_commit:boolean};
const departmentItems=departments.map((name,index)=>({seed_code:`DEPT_${key(name)}`,codeIndex:index+1,name}));
const costCenterCodeIndexes=new Map<string,number>();
let nextCostCenterCodeIndex=0;
for(const department of departments)for(const name of [`${department} Cost Center`,...(extraCenters[department]??[])])
  costCenterCodeIndexes.set(`CC_${key(name)}`,++nextCostCenterCodeIndex);
function requireManager(user:CoreUser):string {
  if(!user.tenantId||(!["owner","admin","hr_admin"].includes(user.role)&&!hasAnyExplicitPermission(user,[
    "hrms.masters.view","hrms.masters.create","hrms.masters.edit","hrms.masters.deactivate",
  ])))throw new ForbiddenException("This department action is not available for your role.");
  return user.tenantId;
}
async function schemaReady(client:PoolClient) {
  const row=await client.query<{ready:boolean;validation_date:string}>(
    `SELECT to_regclass('public.core_cost_centers') IS NOT NULL
      AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='core_departments' AND column_name='business_unit_id')
      AND to_regclass('public.core_master_audit') IS NOT NULL
      AND to_regclass('public.core_master_seed_claims') IS NOT NULL AS ready,CURRENT_DATE::text AS validation_date`);
  return row.rows[0]!;
}
function dateFilter(alias:string){return `(${alias}.effective_from IS NULL OR ${alias}.effective_from<=CURRENT_DATE) AND (${alias}.effective_to IS NULL OR ${alias}.effective_to>=CURRENT_DATE)`;}
@Injectable()
export class DepartmentExtensionsService {
  constructor(@Inject(TenantDbService) private readonly db:TenantDbService){}
  private tenant(user:CoreUser){return requireManager(user);}
  async catalogue(user:CoreUser){
    this.tenant(user);
    return {items:departmentItems.map(({seed_code,name})=>({seed_code,name}))};
  }
  async meta(user:CoreUser){
    this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      const state=await schemaReady(client);
      return {...state,can_seed:state.ready&&await this.allowed(client,user,"departments","create")&&await this.allowed(client,user,"cost-centers","create")};
    });
  }
  async hierarchy(user:CoreUser,includeArchived:boolean,companyId?:string){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      const state=await schemaReady(client);
      if(!state.ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"Department extensions are awaiting approval of their database migration."});
      if(!await this.allowed(client,user,"departments","view")||!await this.allowed(client,user,"cost-centers","view"))
        throw new ForbiddenException("You do not have permission to view the department hierarchy.");
      const result=await client.query(`SELECT d.id,d.tenant_id,d.company_id,d.name,d.code,d.parent_id,d.archived_at,d.created_at,d.updated_at,
          d.department_head_id,d.business_unit_id,d.cost_center_id,d.description,d.effective_from,d.effective_to,d.is_active,
          p.name AS parent_name,c.legal_name AS company_name,head.full_name AS department_head_name,
          bu.name AS business_unit_name,cc.name AS cost_center_name,
          (SELECT count(*)::integer FROM core_employees e WHERE e.tenant_id=d.tenant_id AND e.department_id=d.id) AS employee_count,
          (SELECT count(*)::integer FROM core_cost_centers center WHERE center.tenant_id=d.tenant_id AND center.department_id=d.id) AS cost_center_count
        FROM core_departments d
        LEFT JOIN core_departments p ON p.tenant_id=d.tenant_id AND p.id=d.parent_id
        LEFT JOIN core_legal_entities c ON c.tenant_id=d.tenant_id AND c.id=d.company_id
        LEFT JOIN core_employees head ON head.tenant_id=d.tenant_id AND head.id=d.department_head_id
        LEFT JOIN core_business_units bu ON bu.tenant_id=d.tenant_id AND bu.company_id=d.company_id AND bu.id=d.business_unit_id
        LEFT JOIN core_cost_centers cc ON cc.tenant_id=d.tenant_id AND cc.company_id=d.company_id AND cc.id=d.cost_center_id
        WHERE d.tenant_id=$1 AND ($2::boolean OR d.archived_at IS NULL)
          AND ($3::text IS NULL OR CASE WHEN $3='unassigned' THEN d.company_id IS NULL ELSE d.company_id=$3::uuid END)
        ORDER BY d.name,d.code,d.id LIMIT 10001`,
        [tenant,includeArchived,companyId??null]);
      if(result.rowCount!>10000)throw new BadRequestException("The department hierarchy exceeds 10,000 records. Filter it by company before viewing.");
      return {items:result.rows,total:result.rowCount};
    });
  }
  async options(user:CoreUser,kind:"departments"|"employees"|"business-units"|"cost-centers"|"employee-categories"|"skills",companyId:string|undefined,search:string|undefined,cursor:string|undefined,limit:number){
    const tenant=this.tenant(user);
    if(cursor&&!/^[0-9a-f-]{36}$/i.test(cursor))throw new BadRequestException("Refresh the options list to continue.");
    return this.db.withTenantTransaction(async client=>{
      if(kind==="skills"){
        const skills=await client.query(`SELECT id,name,name AS label FROM core_company_setup_option_masters
          WHERE master_key='company-setup:minimum-wages:skill' AND is_active=true AND (tenant_id IS NULL OR tenant_id=$1)
          ORDER BY sort_order,name`,[tenant]);
        return {items:skills.rows,next_cursor:null};
      }
      const state=await schemaReady(client);if(!state.ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"These options require the approved department extension migration."});
      const permissionMaster=kind==="business-units"?"business-units":kind==="cost-centers"?"cost-centers":kind==="employee-categories"?"employee-categories":kind;
      if(!await this.allowed(client,user,permissionMaster,"view"))throw new ForbiddenException("You do not have permission to view these options.");
      if(kind==="employee-categories"){
        const catalogueReady=await client.query(`SELECT to_regclass('public.core_employee_categories') IS NOT NULL AS ready`);
        if(!catalogueReady.rows[0]?.ready)throw new ServiceUnavailableException({
          code:"MASTER_SCHEMA_PENDING",message:"Employee category options are awaiting their approved database migration.",
        });
        const params:unknown[]=[tenant,search?`%${search.replace(/[\\%_]/g,"\\$&")}%`:null,cursor??null,limit+1];
        const result=await client.query(`SELECT r.id,r.name,r.name AS label FROM core_employee_categories r
          WHERE r.tenant_id=$1 AND r.status='active'
            AND (r.effective_from IS NULL OR r.effective_from<=CURRENT_DATE)
            AND (r.effective_to IS NULL OR r.effective_to>=CURRENT_DATE)
            AND ($2::text IS NULL OR r.name ILIKE $2) AND ($3::uuid IS NULL OR r.id>$3::uuid)
          ORDER BY r.name,r.id LIMIT $4`,params);
        const items=result.rows.slice(0,limit);
        return {items,next_cursor:result.rows.length>limit?items.at(-1)!.id:null};
      }
      const specs={
        departments:{table:"core_departments",label:"name",valid:`archived_at IS NULL AND ${dateFilter("r")}`},
        employees:{table:"core_employees",label:"full_name",valid:"status='active'"},
        "business-units":{table:"core_business_units",label:"name",valid:`status='active' AND ${dateFilter("r")}`},
        "cost-centers":{table:"core_cost_centers",label:"name",valid:`status='active' AND ${dateFilter("r")}`},
      } as const;
      const spec=specs[kind];
      const params:unknown[]=[tenant,companyId??null,search?`%${search.replace(/[\\%_]/g,"\\$&")}%`:null,cursor??null,limit+1];
      const result=await client.query(`SELECT r.id,r.${spec.label} AS label FROM ${spec.table} r
        WHERE r.tenant_id=$1 AND r.company_id IS NOT DISTINCT FROM $2::uuid AND ${spec.valid}
          AND ($3::text IS NULL OR r.${spec.label} ILIKE $3) AND ($4::uuid IS NULL OR r.id>$4::uuid)
        ORDER BY r.id LIMIT $5`,params);
      const items=result.rows.slice(0,limit);
      return {items,next_cursor:result.rows.length>limit?items.at(-1)!.id:null};
    });
  }
  private async permission(client:PoolClient,user:CoreUser,action:"create"|"edit"){
    if(hasExplicitPermission(user,action==="create"?"hrms.masters.create":"hrms.masters.edit"))return;
    const row=await client.query(`SELECT allowed FROM core_master_action_permissions WHERE tenant_id=$1 AND role_code=$2
      AND action=$3 AND master_key IN ('departments','cost-centers')`,[user.tenantId,user.role,action]);
    if(row.rows.some(item=>item.allowed===false))throw new ForbiddenException(`You do not have permission to ${action} these records.`);
  }
  private async allowed(client:PoolClient,user:CoreUser,master:string,action:"view"|"create"){
    if(hasExplicitPermission(user,`hrms.masters.${action}`))return true;
    const result=await client.query(`SELECT allowed FROM core_master_action_permissions WHERE tenant_id=$1
      AND role_code=$2 AND master_key=$3 AND action=$4`,[user.tenantId,user.role,master,action]);
    return result.rows[0]?.allowed!==false;
  }
  private async company(client:PoolClient,tenant:string,id:string){
    const result=await client.query(`SELECT code FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active' AND ${dateFilter("core_legal_entities")}`,
      [tenant,id]);
    if(!result.rowCount)throw new BadRequestException("Choose an active company valid on today's date.");
    return result.rows[0].code as string;
  }
  private async manifest(client:PoolClient,tenant:string,companyId:string,selectedCodes?:string[],excludedCenterCodes?:string[]):Promise<Manifest>{
    const companyCode=key(await this.company(client,tenant,companyId)).slice(0,24)||"COMPANY";
    const normalize=(value:unknown)=>String(value??"").trim().replace(/\s+/g," ").toLowerCase();
    const knownCodes=new Set(departmentItems.map(item=>item.seed_code));
    const selected=new Set(selectedCodes??departmentItems.map(item=>item.seed_code));
    if(!selected.size||[...selected].some(code=>!knownCodes.has(code)))
      throw new BadRequestException("Select at least one valid department from the catalogue.");
    const excludedCenters=new Set(excludedCenterCodes??[]);
    if([...excludedCenters].some(code=>!costCenterCodeIndexes.has(code)))
      throw new BadRequestException("Refresh the catalogue and select valid cost centers.");
    const deptItems=departmentItems.filter(item=>selected.has(item.seed_code))
      .map(item=>({...item,code:`${companyCode}_D${String(item.codeIndex).padStart(2,"0")}`}));
    const deptRows=await client.query(`SELECT id,code,name,company_id,archived_at FROM core_departments WHERE tenant_id=$1 ORDER BY id`,[tenant]);
    const deptResults:Entry[]=[];
    for(const item of deptItems){
      const claim=await client.query(`SELECT c.record_id,d.code FROM core_master_seed_claims c
        JOIN core_departments d ON d.tenant_id=c.tenant_id AND d.id=c.record_id
        WHERE c.tenant_id=$1 AND c.company_id=$2 AND c.master_key='departments' AND c.seed_code=$3`,
        [tenant,companyId,item.seed_code]);
      if(claim.rowCount===1){
        const existing=deptRows.rows.find(r=>r.id===claim.rows[0].record_id);
        if(existing&&existing.company_id===companyId){
          const archived=Boolean(existing.archived_at);
          deptResults.push({...item,code:existing.code,action:archived?"blocked":"match",record_id:existing.id,
            ...(archived?{reason:"The matching department is archived; it will not be restored automatically."}:{})});
          continue;
        }
        if(existing){deptResults.push({...item,action:"blocked",reason:"A saved catalogue record is no longer assigned to its original company."});continue;}
        deptResults.push({...item,action:"blocked",reason:"The saved catalogue record was deleted. Review its history before replacing it."});continue;
      }
      const byCode=deptRows.rows.filter(r=>r.code===item.code);
      const byName=deptRows.rows.filter(r=>normalize(r.name)===normalize(item.name));
      const exact=[...new Map([...byCode,...byName].map(row=>[row.id,row])).values()];
      const scoped=exact.filter(r=>r.company_id===companyId);
      const unassigned=exact.filter(r=>r.company_id==null);
      const elsewhere=exact.filter(r=>r.company_id!==companyId&&r.company_id!=null);
      const matched=scoped.length===1&&exact.length===1?scoped[0]:undefined;
      const wrongCode=byCode.some(row=>normalize(row.name)!==normalize(item.name));
      const blocked=wrongCode?"The proposed department code is already used by a different name.":
        exact.length>1?"More than one existing department matches; resolve it manually.":
        unassigned.length?"A matching unassigned department will not be mapped automatically.":
        elsewhere.length?"A matching code or name belongs to a different company.":undefined;
      const blockedState=matched?.archived_at?"The matching department is archived; it will not be restored automatically.":blocked;
      deptResults.push({...item,code:matched?.code??item.code,action:blockedState?"blocked":matched?"match":"create",...(matched?{record_id:matched.id}:{}),...(blockedState?{reason:blockedState}:{})});
    }
    const centers:Entry[]=[];
    for(const dept of deptResults){
      const names=[`${dept.name} Cost Center`,...(extraCenters[dept.name]??[])];
      if(dept.action==="blocked") {
        for(const name of names){
          const seedCode=`CC_${key(name)}`;
          centers.push({seed_code:seedCode,code:`${companyCode}_C${String(costCenterCodeIndexes.get(seedCode)).padStart(2,"0")}`,name,
            department_code:dept.code,department_name:dept.name,action:"blocked",reason:"The mapped department is blocked.",selected:!excludedCenters.has(seedCode)});
        }
        continue;
      }
      const departmentId=dept.record_id??deptRows.rows.find(r=>r.code===dept.code&&r.company_id===companyId)?.id;
      for(const name of names){
        const seedCode=`CC_${key(name)}`;
        const code=`${companyCode}_C${String(costCenterCodeIndexes.get(seedCode)).padStart(2,"0")}`;
        const claimed=await client.query(`SELECT record_id FROM core_master_seed_claims
          WHERE tenant_id=$1 AND company_id=$2 AND master_key='cost-centers' AND seed_code=$3`,
          [tenant,companyId,seedCode]);
        if(claimed.rowCount===1){
          const existing=await client.query("SELECT id,department_id FROM core_cost_centers WHERE tenant_id=$1 AND company_id=$2 AND id=$3",
            [tenant,companyId,claimed.rows[0].record_id]);
          if(existing.rowCount){centers.push({seed_code:seedCode,code,name,department_code:dept.code,department_name:dept.name,
            department_id:existing.rows[0].department_id,action:"match",record_id:existing.rows[0].id,selected:!excludedCenters.has(seedCode)});continue;}
          centers.push({seed_code:seedCode,code,name,department_code:dept.code,department_name:dept.name,
            action:"blocked",reason:"The saved catalogue record was deleted. Review its history before replacing it.",selected:!excludedCenters.has(seedCode)});continue;
        }
        const found=await client.query(`SELECT id,code,name,department_id FROM core_cost_centers WHERE tenant_id=$1 AND company_id=$2
          AND (code=$3 OR lower(regexp_replace(btrim(name),'\\s+',' ','g'))=lower($4)) ORDER BY (code=$3) DESC,id LIMIT 2`,
          [tenant,companyId,code,name]);
        const matched=found.rows.length===1&&found.rows[0].department_id===departmentId&&normalize(found.rows[0].name)===normalize(name)?found.rows[0]:undefined;
        const blocked=found.rows.length>1?"More than one cost center matches this code or name.":
          found.rows.length===1?(found.rows[0].code===code&&normalize(found.rows[0].name)!==normalize(name)
            ?"The proposed cost-center code is already used by a different name."
            :"An existing cost center uses this code or name but has a different department mapping."):undefined;
        centers.push({seed_code:seedCode,code,name,department_code:dept.code,department_name:dept.name,department_id:departmentId,
          action:blocked?"blocked":matched?"match":"create",...(matched?{record_id:matched.id}:{}),...(blocked?{reason:blocked}:{}),selected:!excludedCenters.has(seedCode)});
      }
    }
    // Any name or code collision in an unassigned/other-company department prevents guessing.
    const tally=(items:Entry[])=>({create:items.filter(i=>i.action==="create").length,match:items.filter(i=>i.action==="match").length,blocked:items.filter(i=>i.action==="blocked").length});
    const d=tally(deptResults),c=tally(centers.filter(item=>item.selected!==false));
    return {departments:deptResults,cost_centers:centers,
      totals:{departments_to_create:d.create,cost_centers_to_create:c.create,matched:d.match+c.match,blocked:d.blocked+c.blocked},
      can_commit:d.blocked===0&&c.blocked===0};
  }
  async preview(user:CoreUser,companyId:string,selectedCodes?:string[],excludedCenterCodes?:string[]){
    const tenant=this.tenant(user);
    return this.db.withTenantTransaction(async client=>{
      const state=await schemaReady(client);if(!state.ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"The catalogue preview requires the approved database migration."});
      await this.permission(client,user,"create");await this.company(client,tenant,companyId);
        const manifest=await this.manifest(client,tenant,companyId,selectedCodes,excludedCenterCodes);
      return {company_id:companyId,...manifest,digest:createHash("sha256").update(JSON.stringify({company_id:companyId,...manifest})).digest("hex")};
    });
  }
  async commit(user:CoreUser,companyId:string,digest:string,selectedCodes?:string[],excludedCenterCodes?:string[]){
    const tenant=this.tenant(user);
    if(!/^[a-f0-9]{64}$/.test(digest))throw new BadRequestException("Create a fresh catalogue preview before confirming.");
    return this.db.withTenantTransaction(async client=>{
      const state=await schemaReady(client);if(!state.ready)throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"The catalogue requires the approved database migration."});
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenant}:department-tree`]);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenant}:masters:cost-centers`]);
      await this.permission(client,user,"create");const code=await this.company(client,tenant,companyId);
        const manifest=await this.manifest(client,tenant,companyId,selectedCodes,excludedCenterCodes);
      const current=createHash("sha256").update(JSON.stringify({company_id:companyId,...manifest})).digest("hex");
      if(current!==digest)throw new ConflictException({code:"STALE_CATALOGUE_PREVIEW",message:"The catalogue changed since preview. Review a fresh preview before committing."});
      if(!manifest.can_commit)throw new ConflictException("Resolve blocked catalogue rows before committing.");
      let departmentsCreated=0,costCentersCreated=0,matched=0;
      for(const item of manifest.departments){
        let id=item.record_id;
        if(!id){
          id=(await client.query(`INSERT INTO core_departments(tenant_id,company_id,code,name)
            VALUES($1,$2,$3,$4) RETURNING id`,[tenant,companyId,item.code,item.name])).rows[0].id;
          departmentsCreated++;
          await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,after_value)
            VALUES($1,'departments',$2,$3,'catalogue_seeded',ARRAY['company_id','code','name'],jsonb_build_object('company_id',$4::uuid,'code',$5::text,'name',$6::text))`,
          [tenant,id,user.id,companyId,item.code,item.name]);
        }else matched++;
        await client.query(`INSERT INTO core_master_seed_claims(tenant_id,company_id,master_key,seed_code,record_id)
          VALUES($1,$2,'departments',$3,$4) ON CONFLICT DO NOTHING`,[tenant,companyId,item.seed_code,id]);
      }
      for(const item of manifest.cost_centers){
        if(item.selected===false)continue;
        let id=item.record_id;
        if(!id){
          const department=await client.query(`SELECT id FROM core_departments WHERE tenant_id=$1 AND company_id=$2
            AND (($3::uuid IS NOT NULL AND id=$3::uuid) OR ($3::uuid IS NULL AND code=$4))`,
            [tenant,companyId,item.department_id??null,item.department_code]);
          if(!department.rowCount)throw new ConflictException("A mapped department changed after preview. Review the catalogue again.");
          id=(await client.query(`INSERT INTO core_cost_centers(tenant_id,company_id,department_id,code,name,status)
            VALUES($1,$2,$3,$4,$5,'active') RETURNING id`,[tenant,companyId,department.rows[0].id,item.code,item.name])).rows[0].id;
          costCentersCreated++;
          await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,after_value)
            VALUES($1,'cost-centers',$2,$3,'catalogue_seeded',ARRAY['company_id','department_id','code','name','status'],
              jsonb_build_object('company_id',$4::uuid,'department_id',$5::uuid,'code',$6::text,'name',$7::text,'status','active'))`,
          [tenant,id,user.id,companyId,department.rows[0].id,item.code,item.name]);
        }else matched++;
        await client.query(`INSERT INTO core_master_seed_claims(tenant_id,company_id,master_key,seed_code,record_id)
          VALUES($1,$2,'cost-centers',$3,$4) ON CONFLICT DO NOTHING`,[tenant,companyId,item.seed_code,id]);
      }
      return {departments_created:departmentsCreated,cost_centers_created:costCentersCreated,matched};
    });
  }
}
