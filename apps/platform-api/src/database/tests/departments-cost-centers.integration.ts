import "reflect-metadata";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { MastersService } from "../../hrms/masters.service.js";
import { CoreService, type CoreUser } from "../../hrms/core/core.service.js";
import { DepartmentExtensionsService } from "../../hrms/core/department-extensions.service.js";
import { localPostgres } from "./local-postgres.js";

const local=await localPostgres();
const tenant="10000000-0000-4000-8000-000000000001",otherTenant="20000000-0000-4000-8000-000000000002";
const user:CoreUser={id:"30000000-0000-4000-8000-000000000001",tenantId:tenant,role:"owner",fullName:"Synthetic owner"};
function database(scope:string){
  return {withTenantTransaction:async<T>(run:(client:PoolClient)=>Promise<T>)=>{
    const client=local.pool.connect();
    return client.then(async connection=>{
      try{
        await connection.query("BEGIN");await connection.query("SET LOCAL ROLE zefohr_trial_app");
        await connection.query("SELECT set_config('app.tenant_id',$1,true)",[scope]);
        const result=await run(connection);await connection.query("COMMIT");return result;
      }catch(error){await connection.query("ROLLBACK");throw error;}finally{connection.release();}
    });
  }};
}
function masters(scope=tenant){return new MastersService(database(scope) as never,{} as never);}
function extensions(scope=tenant){return new DepartmentExtensionsService(database(scope) as never);}
function core(scope=tenant){
  return new CoreService(database(scope) as never,{query:async()=>({})} as never);
}
const assertStatus=async(run:()=>Promise<unknown>,status:number)=>assert.rejects(run,
  error=>(error as {getStatus?:()=>number}).getStatus?.()===status);
let checks=0;const pass=(message:string)=>{checks++;console.log(`PASS ${message}`);};
try{
  const api=masters(), ext=extensions(), hr=core();
  const company=await api.create(user,"companies",{
    code:"ORG_TEST",legal_name:"Synthetic employer",registered_address:"Synthetic office",registered_country_code:"IN",
    pan:"ABCDE1234F",financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",
    timezone:"Asia/Kolkata",legal_details_confirmed:true,status:"active",
  });
  const companyId=String(company.id);
  const otherCompany=await api.create(user,"companies",{
    code:"ORG_OTHER",legal_name:"Other synthetic employer",registered_address:"Other synthetic office",registered_country_code:"IN",
    pan:"BCDEF2345G",financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",
    timezone:"Asia/Kolkata",legal_details_confirmed:true,status:"active",
  });
  assert.equal((await ext.meta(user)).ready,true);
  const preview=await ext.preview(user,companyId);
  assert.equal(preview.departments.length,35);
  assert.equal(preview.cost_centers.length,40);
  assert.equal(preview.totals.departments_to_create,35);
  assert.equal(preview.totals.cost_centers_to_create,40);
  assert.equal(preview.can_commit,true);
  assert.equal((await api.list(user,"cost-centers",{company_id:companyId})).total,0);
  assert.deepEqual(await ext.commit(user,companyId,preview.digest),{
    departments_created:35,cost_centers_created:40,matched:0,
  });
  const secondPreview=await ext.preview(user,companyId);
  assert.equal(secondPreview.totals.matched,75);
  assert.equal(secondPreview.can_commit,true);
  assert.deepEqual(await ext.commit(user,companyId,secondPreview.digest),{
    departments_created:0,cost_centers_created:0,matched:75,
  });
  const claimedDepartment=secondPreview.departments[0]!;
  const claimedCenter=secondPreview.cost_centers[0]!;
  await local.admin.query("UPDATE core_departments SET name='User renamed department' WHERE tenant_id=$1 AND id=$2",[tenant,claimedDepartment.record_id]);
  await local.admin.query("UPDATE core_cost_centers SET name='User renamed cost center' WHERE tenant_id=$1 AND id=$2",[tenant,claimedCenter.record_id]);
  const editedPreview=await ext.preview(user,companyId);
  assert.equal(editedPreview.totals.matched,75);
  assert.deepEqual(await ext.commit(user,companyId,editedPreview.digest),{departments_created:0,cost_centers_created:0,matched:75});
  assert.equal((await local.admin.query("SELECT name FROM core_departments WHERE id=$1",[claimedDepartment.record_id])).rows[0].name,"User renamed department");
  assert.equal((await local.admin.query("SELECT name FROM core_cost_centers WHERE id=$1",[claimedCenter.record_id])).rows[0].name,"User renamed cost center");
  assert.equal((await api.list(user,"cost-centers",{company_id:companyId})).total,40);
  const emptyForOther=await ext.hierarchy({...user,tenantId:otherTenant},true);
  assert.equal(emptyForOther.total,0);
  const seeded=(await local.admin.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE owner_id IS NULL)::int AS no_owner,
    count(*) FILTER(WHERE budget_code IS NULL AND gl_code IS NULL)::int AS no_financial_values
    FROM core_cost_centers WHERE tenant_id=$1 AND company_id=$2`,[tenant,companyId])).rows[0];
  assert.deepEqual(seeded,{total:40,no_owner:40,no_financial_values:40});
  pass("preview is write-free; the reviewed manifest creates 35 departments and 40 mapped centers idempotently without financial or owner assumptions");

  const existingDepartment=(await local.admin.query(`SELECT id,code,name FROM core_departments WHERE tenant_id=$1 AND company_id=$2 ORDER BY code LIMIT 1`,
    [tenant,companyId])).rows[0];
  const newDepartment=await hr.createDepartment(user,{
    name:"Reviewed Custom Team",code:"CUSTOM_TEAM",parent_id:null,company_id:companyId,
    description:"Preserve this user-authored content",effective_from:null,effective_to:null,
  } as never,"");
  assert.equal(newDepartment.description,"Preserve this user-authored content");
  const edited=await hr.updateDepartment(user,String(newDepartment.id),{
    description:"Updated custom content",effective_from:"2026-01-01",effective_to:"2026-12-31",
  } as never,"");
  assert.equal(edited.description,"Updated custom content");
  assert.equal(edited.company_id,companyId);
  await assertStatus(()=>hr.updateDepartment(user,String(newDepartment.id),{company_id:null} as never,""),409);
  await assertStatus(()=>hr.createDepartment(user,{
    name:"Invalid parent scope",code:"BAD_SCOPE",parent_id:existingDepartment.id,company_id:companyId,
    department_head_id:"40000000-0000-4000-8000-000000000001",
  } as never,""),409);
  const unassigned=await hr.createDepartment(user,{name:"Legacy unassigned team",code:"LEGACY_UNASSIGNED"} as never,"");
  const unassignedTree=await ext.hierarchy(user,true,"unassigned");
  assert.ok(unassignedTree.items.some(row=>row.id===unassigned.id));
  assert.equal((await hr.departments(user,{include_archived:false,limit:25,company_id:"unassigned"})).items.some(row=>row.id===unassigned.id),true);
  pass("department extension values save and clear safely while company ownership remains immutable and mismatched references fail");

  const department=await hr.createDepartment(user,{name:"Center Test Team",code:"CENTER_TEST",company_id:companyId} as never,"");
  await assertStatus(()=>api.create(user,"cost-centers",{
    company_id:otherCompany.id,code:"WRONG_SCOPE",name:"Wrong scope",department_id:department.id,status:"active",
  }),400);
  const center=await api.create(user,"cost-centers",{
    company_id:companyId,code:"CENTER_TEST_CC",name:"Center Test Cost Center",department_id:department.id,
    description:"Reviewed accounting reference",budget_code:null,gl_code:null,status:"active",
  });
  assert.equal(center.department_id,department.id);
  assert.equal((await api.get(user,"cost-centers",String(center.id))).code,"CENTER_TEST_CC");
  await api.update(user,"cost-centers",String(center.id),{description:"Reviewed editable reference"});
  const centerAudit=await api.auditHistory(user,"cost-centers",String(center.id));
  assert.ok(centerAudit.items.some(item=>item.action==="updated"&&(item.changed_fields as string[]).includes("description")));
  const importFile=Buffer.from(`code,name,company_id,department_id\nIMPORTED_CC,Imported Center,${companyId},${department.id}\n`);
  assert.equal((await api.importFile(user,"cost-centers",importFile,"cost-centers.csv",false,companyId) as {valid:boolean}).valid,true);
  assert.deepEqual(await api.importFile(user,"cost-centers",importFile,"cost-centers.csv",true,companyId),{imported:1});
  const exportFile=await api.file(user,"cost-centers","export","csv",{company_id:companyId,search:"IMPORTED_CC"});
  assert.ok(exportFile.bytes.toString().includes("IMPORTED_CC"));
  await local.admin.query(`INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
    VALUES($1,'cost-centers','owner','export',false)`,[tenant]);
  await assertStatus(()=>api.file(user,"cost-centers","export","csv",{company_id:companyId}),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenant]);
  await local.admin.query("UPDATE core_departments SET cost_center_id=$3 WHERE tenant_id=$1 AND id=$2",[tenant,department.id,center.id]);
  await assertStatus(()=>api.deactivate(user,"cost-centers",String(center.id)),409);
  const rows=await api.list(user,"cost-centers",{company_id:companyId,search:"CENTER_TEST_CC"});
  assert.equal(rows.items[0]?.department_name,"Center Test Team");
  await assertStatus(()=>hr.deleteDepartment(user,String(department.id),""),409);
  const tree=await ext.hierarchy(user,false,companyId);
  assert.ok(tree.items.some(row=>row.id===department.id&&row.cost_center_name==="Center Test Cost Center"));
  pass("company-scoped create/search, default-center use blocking, hierarchy labels and department delete checks work");

  await local.admin.query(`INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
    VALUES($1,'cost-centers','owner','create',false)`,[tenant]);
  await assertStatus(()=>api.create(user,"cost-centers",{company_id:companyId,code:"DENIED",name:"Denied",department_id:department.id}),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenant]);
  await assertStatus(()=>api.get({...user,tenantId:otherTenant},"cost-centers",String(center.id)),404);
  const stalePreview=await ext.preview(user,String(otherCompany.id));
  const proposed=stalePreview.departments[0]!;
  await hr.createDepartment(user,{name:"Different manual department",code:proposed.code,company_id:otherCompany.id} as never,"");
  await assertStatus(()=>ext.commit(user,String(otherCompany.id),stalePreview.digest),409);
  const blockedPreview=await ext.preview(user,String(otherCompany.id));
  assert.equal(blockedPreview.can_commit,false);
  assert.ok(blockedPreview.departments[0]?.action==="blocked");
  pass("cost-center permissions and tenant isolation are enforced");
  console.log(`Passed ${checks} department and cost-center integration groups. No shared database was contacted.`);
}finally{await local.stop();}
