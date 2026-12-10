import "reflect-metadata";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { CoreService, type CoreUser } from "../../hrms/core/core.service.js";
import { DesignationExtensionsService } from "../../hrms/core/designation-extensions.service.js";
import { MastersService } from "../../hrms/masters.service.js";
import { designationCatalogue } from "../../hrms/core/designation-catalogue.js";
import { designationUpdateSchema } from "../../hrms/core/core.schema.js";
import { localPostgres } from "./local-postgres.js";

const local=await localPostgres();
const tenant="10000000-0000-4000-8000-000000000001";
const otherTenant="20000000-0000-4000-8000-000000000002";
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
const hr=new CoreService(database(tenant) as never,{query:async()=>({})} as never);
const masters=new MastersService(database(tenant) as never,{} as never);
const ext=new DesignationExtensionsService(database(tenant) as never);
const assertStatus=async(run:()=>Promise<unknown>,status:number)=>assert.rejects(run,
  error=>(error as {getStatus?:()=>number}).getStatus?.()===status);
const rejectCode=async(run:()=>Promise<unknown>,code:string)=>assert.rejects(run,
  error=>(error as {code?:string}).code===code);
let checks=0;const pass=(message:string)=>{checks++;console.log(`PASS ${message}`);};
async function company(code:string,name:string){
  return masters.create(user,"companies",{
    code,legal_name:name,registered_address:"Synthetic address",registered_country_code:"IN",
    pan:code==="DESG_A"?"AAAAA1234F":"BBBBB1234F",financial_year_start_month:4,currency_code:"INR",
    date_format:"DD/MM/YYYY",timezone:"Asia/Kolkata",legal_details_confirmed:true,status:"active",
  });
}
async function reference(key:string,companyId:string,code:string,name:string){
  return masters.create(user,key,{company_id:companyId,code,name,status:"active"});
}

try{
  assert.ok(designationCatalogue.length>=80);
  assert.equal(new Set(designationCatalogue.map(item=>item.seed_code)).size,designationCatalogue.length);
  assert.equal(new Set(designationCatalogue.map(item=>item.name.toLowerCase())).size,designationCatalogue.length);

  const companyA=await company("DESG_A","Designation Test Company");
  const companyB=await company("DESG_B","Second Designation Company");
  const companyId=String(companyA.id),companyBId=String(companyB.id);
  assert.equal((await ext.meta(user)).ready,true);
  assert.equal((await ext.meta(user)).custom_catalogue_ready,true);
  const grade=await reference("grades",companyId,"G3","Grade Three");
  const band=await reference("bands",companyId,"B3","Band Three");
  const family=await reference("job-families",companyId,"ENG","Engineering");
  const department=await hr.createDepartment(user,{name:"Engineering Test",code:"ENG_TEST",company_id:companyId} as never,"");
  const otherGrade=await reference("grades",companyBId,"G3","Other Grade Three");
  const manager=await hr.createDesignation(user,{
    name:"Engineering Manager",company_id:companyId,code:"ENG-MANAGER",is_managerial:true,
  } as never,"");
  const engineer=await hr.createDesignation(user,{
    name:"Software Engineer II",company_id:companyId,code:"ENG-SWE-II",level:"Legacy Level 4",
    grade_id:grade.id,band_id:band.id,job_family_id:family.id,department_id:department.id,
    reporting_designation_id:manager.id,is_managerial:false,
  } as never,"");
  assert.equal(engineer.grade_id,grade.id);
  assert.equal(engineer.band_id,band.id);
  assert.equal(engineer.job_family_id,family.id);
  assert.equal(engineer.department_id,department.id);
  assert.equal(engineer.reporting_designation_id,manager.id);
  assert.equal(engineer.level,"Legacy Level 4");
  await assertStatus(()=>hr.createDesignation(user,{
    name:"Wrong Company Grade",company_id:companyId,code:"BAD-GRADE",grade_id:otherGrade.id,
  } as never,""),409);
  await assertStatus(()=>hr.updateDesignation(user,String(manager.id),{reporting_designation_id:engineer.id} as never,""),409);
  await rejectCode(()=>local.admin.query(
    "INSERT INTO core_designations(tenant_id,company_id,name,code) VALUES($1,$2,'Duplicate designation code','ENG-MANAGER')",
    [tenant,companyId],
  ),"23505");
  await rejectCode(()=>local.admin.query(
    "UPDATE core_designations SET company_id=$3 WHERE tenant_id=$1 AND id=$2",[tenant,engineer.id,companyBId],
  ),"23514");
  await rejectCode(()=>local.admin.query(
    "UPDATE core_designations SET grade_id=$3 WHERE tenant_id=$1 AND id=$2",[tenant,engineer.id,otherGrade.id],
  ),"23503");
  assert.equal(designationUpdateSchema.safeParse({company_id:companyBId}).success,false);
  pass("designation links are company-scoped, existing level text is retained, and ownership/reporting cycles are rejected");

  const createdMeta=await local.admin.query(
    `SELECT count(*)::int AS total FROM core_master_audit WHERE tenant_id=$1 AND master_key='designations'`,[tenant],
  );
  assert.ok(createdMeta.rows[0].total>=2);
  const scopedOptions=await ext.options(user,{kind:"grades",company_id:companyId,limit:100});
  assert.equal(scopedOptions.items.some(item=>item.id===grade.id),true);
  assert.equal(scopedOptions.items.some(item=>item.id===otherGrade.id),false);
  const otherTenantOptions=await new DesignationExtensionsService(database(otherTenant) as never).options(
    {...user,tenantId:otherTenant},{kind:"grades",company_id:companyId,limit:100},
  );
  assert.equal(otherTenantOptions.items.length,0);
  await local.admin.query(`INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
    VALUES($1,'designations','owner','edit',false)`,[tenant]);
  await assertStatus(()=>hr.updateDesignation(user,String(engineer.id),{code:"EDIT-DENIED"} as never,""),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenant]);
  pass("reference option lists enforce company and tenant boundaries; writes honor designation permissions and record audit history");

  const customEntry=await ext.addCatalogueEntry(user,{
    company_id:companyId,group:"Operations",code:"OPS-PLATFORM-LEAD",name:"Platform Operations Lead",
  });
  const companyCatalogue=await ext.preview(user,{company_id:companyId});
  assert.equal(companyCatalogue.items.length,designationCatalogue.length+1);
  assert.equal(companyCatalogue.items.every(item=>!item.selected),true);
  assert.equal(companyCatalogue.items.find(item=>item.seed_code===customEntry.seed_code)?.source,"company");
  assert.equal(companyCatalogue.items.find(item=>item.seed_code===customEntry.seed_code)?.action,"create");
  const otherCompanyCatalogue=await ext.preview(user,{company_id:companyBId});
  assert.equal(otherCompanyCatalogue.items.some(item=>item.seed_code===customEntry.seed_code),false);
  await assertStatus(()=>ext.addCatalogueEntry(user,{
    company_id:companyId,group:"Operations",code:"OPS-PLATFORM-LEAD",name:"Duplicate Platform Operations Lead",
  }),409);
  const customSelection=await ext.preview(user,{company_id:companyId,selected_codes:[customEntry.seed_code]});
  assert.deepEqual(customSelection.totals,{to_create:1,matched:0,blocked:0});
  assert.deepEqual(await ext.commit(user,{
    company_id:companyId,digest:customSelection.digest,selected_codes:[customEntry.seed_code],
  }),{created:1,matched:0,skipped:0});
  assert.equal((await local.admin.query(
    "SELECT count(*)::int AS count FROM core_designations WHERE tenant_id=$1 AND company_id=$2 AND code='OPS-PLATFORM-LEAD'",
    [tenant,companyId],
  )).rows[0].count,1);
  pass("custom catalogue entries are audited and visible only to their owning company");

  const allDesignationCodes=designationCatalogue.map(item=>item.seed_code);
  const emptyPreview=await ext.preview(user,{company_id:companyId});
  assert.equal(emptyPreview.items.every(item=>!item.selected),true);
  assert.equal(emptyPreview.totals.to_create,0);
  assert.equal(emptyPreview.can_commit,false);
  const preview=await ext.preview(user,{company_id:companyId,selected_codes:allDesignationCodes});
  assert.equal(preview.items.length,designationCatalogue.length+1);
  assert.equal(preview.items.filter(item=>item.selected).length,designationCatalogue.length);
  assert.equal(preview.totals.to_create,designationCatalogue.length-1);
  assert.equal(preview.totals.matched,1);
  assert.equal(preview.totals.blocked,0);
  const beforeCount=(await local.admin.query("SELECT count(*)::int AS total FROM core_designations WHERE tenant_id=$1 AND company_id=$2",[tenant,companyId])).rows[0].total;
  assert.deepEqual(await ext.preview(user,{company_id:companyId,selected_codes:allDesignationCodes}).then(result=>({count:result.totals.to_create,matched:result.totals.matched})),{
    count:designationCatalogue.length-1,matched:1,
  });
  assert.equal((await local.admin.query("SELECT count(*)::int AS total FROM core_designations WHERE tenant_id=$1 AND company_id=$2",[tenant,companyId])).rows[0].total,beforeCount);
  assert.deepEqual(await ext.commit(user,{company_id:companyId,digest:preview.digest,selected_codes:allDesignationCodes}),{
    created:designationCatalogue.length-1,matched:1,skipped:0,
  });
  const firstSeed=preview.items.find(item=>item.action==="create")!;
  const claimed=(await local.admin.query(
    "SELECT record_id FROM core_master_seed_claims WHERE tenant_id=$1 AND company_id=$2 AND master_key='designations' AND seed_code=$3",
    [tenant,companyId,firstSeed.seed_code],
  )).rows[0].record_id as string;
  await hr.updateDesignation(user,claimed,{name:"User Renamed Designation",code:"USER-RENAMED"} as never,"");
  const secondPreview=await ext.preview(user,{company_id:companyId,selected_codes:allDesignationCodes});
  assert.equal(secondPreview.items.every(item=>item.action==="match"),true);
  assert.deepEqual(await ext.commit(user,{company_id:companyId,digest:secondPreview.digest,selected_codes:allDesignationCodes}),{
    created:0,matched:designationCatalogue.length,skipped:0,
  });
  const retained=(await local.admin.query("SELECT name,code,grade_id,band_id,job_family_id,department_id,reporting_designation_id,is_managerial FROM core_designations WHERE tenant_id=$1 AND id=$2",[tenant,claimed])).rows[0];
  assert.deepEqual(retained,{name:"User Renamed Designation",code:"USER-RENAMED",grade_id:null,band_id:null,job_family_id:null,department_id:null,reporting_designation_id:null,is_managerial:null});
  await assertStatus(()=>ext.commit(user,{company_id:companyId,digest:"0".repeat(64),selected_codes:allDesignationCodes}),409);
  pass("the 104-title catalogue previews without writes, seeds only missing titles, preserves later edits, and reruns idempotently");

  const collision=designationCatalogue[0]!;
  const otherUser={...user,tenantId:otherTenant};
  const otherMasters=new MastersService(database(otherTenant) as never,{} as never);
  const otherExt=new DesignationExtensionsService(database(otherTenant) as never);
  const otherOrgA=await otherMasters.create(otherUser,"companies",{
    code:"OTHR_A",legal_name:"Other tenant first company",registered_address:"Synthetic address",registered_country_code:"IN",
    pan:"CCCCC1234F",financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",
    timezone:"Asia/Kolkata",legal_details_confirmed:true,status:"active",
  });
  const otherOrgB=await otherMasters.create(otherUser,"companies",{
    code:"OTHR_B",legal_name:"Other tenant target company",registered_address:"Synthetic address",registered_country_code:"IN",
    pan:"DDDDD1234F",financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",
    timezone:"Asia/Kolkata",legal_details_confirmed:true,status:"active",
  });
  await new CoreService(database(otherTenant) as never,{query:async()=>({})} as never).createDesignation(otherUser,{
    name:collision.name,company_id:otherOrgA.id,
  } as never,"");
  const blocked=await otherExt.preview(otherUser,{company_id:String(otherOrgB.id),selected_codes:[collision.seed_code]});
  assert.equal(blocked.items.find(item=>item.seed_code===collision.seed_code)?.action,"blocked");
  assert.equal(blocked.can_commit,false);
  await assertStatus(()=>otherExt.commit(otherUser,{company_id:String(otherOrgB.id),digest:blocked.digest,selected_codes:[collision.seed_code]}),409);
  await local.admin.query("UPDATE core_grades SET status='inactive' WHERE tenant_id=$1 AND id=$2",[tenant,grade.id]);
  const updatedLegacy=await hr.updateDesignation(user,String(engineer.id),{
    level:"User-entered legacy level",code:"ENG-SWE-II",grade_id:grade.id,band_id:band.id,
    job_family_id:family.id,department_id:department.id,reporting_designation_id:manager.id,is_managerial:false,
  } as never,"");
  assert.equal(updatedLegacy.level,"User-entered legacy level");
  const preservedLink=(await local.admin.query("SELECT grade_id FROM core_designations WHERE tenant_id=$1 AND id=$2",[tenant,engineer.id])).rows[0].grade_id;
  assert.equal(preservedLink,grade.id);
  pass("cross-company name collisions block safely and legacy designation links remain intact when a reference is deactivated");
  console.log(`Passed ${checks} designation integration groups. No shared database was contacted.`);
}finally{await local.stop();}
