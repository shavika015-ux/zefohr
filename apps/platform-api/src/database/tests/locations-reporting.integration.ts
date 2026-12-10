import "reflect-metadata";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { CoreService, type CoreUser } from "../../hrms/core/core.service.js";
import { LocationExtensionsService } from "../../hrms/core/location-extensions.service.js";
import { locationCatalogue } from "../../hrms/core/location-catalogue.js";
import { MastersService } from "../../hrms/masters.service.js";
import { ReportingRelationshipsService } from "../../hrms/core/reporting-relationships.service.js";
import { localPostgres } from "./local-postgres.js";

const local=await localPostgres();
const tenant="10000000-0000-4000-8000-000000000001";
const otherTenant="20000000-0000-4000-8000-000000000002";
const owner:CoreUser={id:"30000000-0000-4000-8000-000000000001",tenantId:tenant,role:"owner",fullName:"Synthetic owner"};
const fakeParent={query:async()=>({rows:[],rowCount:1})};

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
function services(scope=tenant){
  const db=database(scope) as never;
  return {
    masters:new MastersService(db,{} as never),
    core:new CoreService(db,fakeParent as never),
    locations:new LocationExtensionsService(db,fakeParent as never),
    reporting:new ReportingRelationshipsService(db),
  };
}
const assertStatus=async(run:()=>Promise<unknown>,status:number)=>assert.rejects(run,
  error=>(error as {getStatus?:()=>number}).getStatus?.()===status);
const rejectCode=async(run:()=>Promise<unknown>,code:string)=>assert.rejects(run,
  error=>(error as {code?:string}).code===code);
let checks=0;const pass=(message:string)=>{checks++;console.log(`PASS ${message}`);};

async function company(api:MastersService,user:CoreUser,code:string){
  return api.create(user,"companies",{
    code,legal_name:`${code} test company`,registered_address:"Synthetic test address",registered_country_code:"IN",
    pan:code==="LOC_A"?"ABCDE1234F":code==="LOC_B"?"BCDEF1234G":"CDEFG1234H",
    financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",timezone:"Asia/Kolkata",
    legal_details_confirmed:true,status:"active",
  });
}
async function employee(core:CoreService,user:CoreUser,code:string,companyId:string,managerId?:string){
  return core.createEmployee(user,{
    company_id:companyId,employee_code:code,full_name:`Person ${code}`,employment_type:"full_time",
    status:"active",manager_id:managerId??null,
  } as never,"");
}

try{
  const api=services();
  assert.equal(locationCatalogue.length,10);
  assert.equal(new Set(locationCatalogue.map(item=>item.seed_code)).size,10);
  assert.ok(locationCatalogue.every(item=>item.source_references.every(ref=>ref.url.startsWith("https://"))));
  const companyA=await company(api.masters,owner,"LOC_A");
  const companyB=await company(api.masters,owner,"LOC_B");
  const companyAId=String(companyA.id),companyBId=String(companyB.id);
  assert.equal((await api.locations.meta(owner)).ready,true);

  const preview=await api.locations.preview(owner,{company_id:companyAId});
  assert.equal(preview.items.length,10);
  assert.equal(preview.totals.to_create,10);
  assert.equal(preview.can_commit,true);
  assert.deepEqual(await api.locations.preview(owner,{company_id:companyAId}).then(value=>value.digest),preview.digest);
  assert.deepEqual(await api.locations.commit(owner,{company_id:companyAId,digest:preview.digest}),{created:10,matched:0,skipped:0});
  const afterSeed=await api.locations.locations(owner,{limit:100,cursor:undefined,search:undefined,include_archived:false,company_id:companyAId});
  assert.equal(afterSeed.items.length,10);
  const headOffice=afterSeed.items.find(item=>item.code==="DEL-HO")!;
  assert.equal(headOffice.is_head_office,true);
  assert.equal(headOffice.address,null);
  assert.equal(headOffice.postal_code,null);
  assert.equal(headOffice.latitude,null);
  assert.equal(headOffice.longitude,null);
  assert.equal(headOffice.weekly_off_pattern_id,null);
  assert.equal(headOffice.holiday_calendar_id,null);
  await api.locations.update(owner,String(headOffice.id),{address:"User-entered office address",contact_name:"User contact"} as never,"");
  const repeat=await api.locations.preview(owner,{company_id:companyAId});
  assert.equal(repeat.totals.to_create,0);
  assert.equal(repeat.totals.matched,10);
  await api.locations.commit(owner,{company_id:companyAId,digest:repeat.digest});
  const retained=(await api.locations.locations(owner,{limit:100,search:"DEL-HO",include_archived:false})).items[0]!;
  assert.equal(retained.address,"User-entered office address");
  assert.equal(retained.contact_name,"User contact");
  const locationAudit=await local.admin.query(
    "SELECT count(*)::int AS count FROM core_master_audit WHERE tenant_id=$1 AND master_key='locations'",[tenant],
  );
  assert.ok(locationAudit.rows[0].count>=12);
  await assertStatus(()=>api.locations.commit(owner,{company_id:companyAId,digest:"0".repeat(64)}),409);
  pass("location catalogue previews ten source-linked city references, leaves unknown office details blank, and preserves user edits on rerun");

  const foreign=services(otherTenant);
  const otherUser={...owner,tenantId:otherTenant};
  const otherCompany=await company(foreign.masters,otherUser,"LOC_X");
  const legacy=await foreign.locations.create(otherUser,{
    name:"Mumbai",city:"Mumbai",state:"Maharashtra",country_code:"IN",timezone:"Asia/Kolkata",
  } as never,"");
  assert.ok(legacy.id);
  const collision=await foreign.locations.preview(otherUser,{company_id:String(otherCompany.id)});
  assert.equal(collision.items.find(item=>item.seed_code==="LOCATION_MUMBAI")?.action,"blocked");
  assert.equal(collision.can_commit,false);
  await assertStatus(()=>foreign.locations.commit(otherUser,{company_id:String(otherCompany.id),digest:collision.digest}),409);
  await assertStatus(()=>foreign.locations.preview(owner,{company_id:String(otherCompany.id)}),400);
  await local.admin.query(
    `INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
     VALUES($1,'locations','owner','create',false)`,[tenant],
  );
  await assertStatus(()=>api.locations.create(owner,{
    name:"Permission test",city:"Noida",state:"Uttar Pradesh",country_code:"IN",timezone:"Asia/Kolkata",
  } as never,""),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1 AND master_key='locations'",[tenant]);
  await assert.rejects(()=>database(otherTenant).withTenantTransaction(client=>
    client.query("DELETE FROM core_locations WHERE tenant_id=$1 AND id=$2",[otherTenant,legacy.id])),
    error=>(error as {code?:string}).code==="42501");
  pass("location name collisions across companies block instead of remapping, role permissions apply, and records remain soft-deletable only");

  const typesSeed=await api.masters.seedCatalogue(owner,"reporting-types",{company_id:companyAId});
  assert.deepEqual(typesSeed,{created:5,matched:0,skipped:0});
  const typeList=await api.masters.list(owner,"reporting-types",{company_id:companyAId});
  const type=(name:string)=>String(typeList.items.find(item=>item.name===name)?.id);
  const functional=type("Functional Manager");
  const primary=type("Primary Manager");
  assert.notEqual(functional,"undefined");
  assert.notEqual(primary,"undefined");
  const otherCompanyLocation=await api.locations.create(owner,{
    company_id:companyBId,code:"LOC-B-01",name:"Company B location",city:"Pune",state:"Maharashtra",
    country_code:"IN",timezone:"Asia/Kolkata",gst_state_code:"27",professional_tax_applicable:true,
  } as never,"");
  await assertStatus(()=>api.core.createEmployee(owner,{
    company_id:companyAId,employee_code:"WRONG_LOC",full_name:"Wrong company location",
    employment_type:"full_time",status:"active",location_id:String(otherCompanyLocation.id),
  } as never,""),409);
  const root=await employee(api.core,owner,"REL_ROOT",companyAId);
  const direct=await employee(api.core,owner,"REL_DIRECT",companyAId,String(root.id));
  const peer=await employee(api.core,owner,"REL_PEER",companyAId);
  const otherRoot=await employee(api.core,owner,"REL_OTHER",companyBId);
  await assertStatus(()=>api.core.updateEmployee(owner,String(direct.id),{company_id:companyBId} as never,""),409);
  const created=await api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(direct.id),manager_employee_id:String(peer.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  });
  assert.equal(created.employee_id,direct.id);
  const primaryLink=(await local.admin.query("SELECT manager_id FROM core_employees WHERE tenant_id=$1 AND id=$2",[tenant,direct.id])).rows[0].manager_id;
  assert.equal(primaryLink,root.id);
  const options=await api.reporting.options(owner,companyAId,"",undefined,100);
  assert.equal(options.employees.some(item=>item.id===otherRoot.id),false);
  assert.equal(options.types.some(item=>item.id===primary),false);
  await rejectCode(()=>api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(peer.id),manager_employee_id:String(direct.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  }),"23514");
  await assertStatus(()=>api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(direct.id),manager_employee_id:String(direct.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  }),400);
  await assertStatus(()=>api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(direct.id),manager_employee_id:String(peer.id),
    reporting_type_id:primary,effective_from:"2026-01-01",effective_to:null,
  }),409);
  await assertStatus(()=>api.reporting.create(owner,{
    company_id:companyBId,employee_id:String(otherRoot.id),manager_employee_id:String(root.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  }),409);
  await api.reporting.update(owner,String(created.id),{archived:true});
  const reverse=await api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(peer.id),manager_employee_id:String(direct.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  });
  assert.ok(reverse.id);
  const list=await api.reporting.list(owner,{company_id:companyAId,include_archived:true});
  assert.equal(list.items.filter(item=>item.archived_at).length,1);
  await assertStatus(()=>services().reporting.create({...owner,role:"manager"},{
    company_id:companyAId,employee_id:String(direct.id),manager_employee_id:String(peer.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  }),403);
  await local.admin.query(
    `INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
     VALUES($1,'reporting-relationships','owner','create',false)`,[tenant],
  );
  await assertStatus(()=>api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(direct.id),manager_employee_id:String(root.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  }),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1 AND master_key='reporting-relationships'",[tenant]);
  const relationshipAudit=await local.admin.query(
    "SELECT count(*)::int AS count FROM core_master_audit WHERE tenant_id=$1 AND master_key='reporting-relationships'",[tenant],
  );
  assert.ok(relationshipAudit.rows[0].count>=3);
  const foreignList=await foreign.reporting.list(otherUser,{company_id:String(otherCompany.id),include_archived:false});
  assert.deepEqual(foreignList.items,[]);
  pass("typed links require same-company people and active types, reject self-links and cycles, archive reversibly, and leave primary managers unchanged");

  const typeRow=typeList.items.find(item=>item.id===functional)!;
  const futureDate=`${new Date(Date.now()+86400000*30).toISOString().slice(0,10)}`;
  await api.masters.update(owner,"reporting-types",functional,{effective_from:futureDate});
  await assertStatus(()=>api.reporting.create(owner,{
    company_id:companyAId,employee_id:String(direct.id),manager_employee_id:String(root.id),
    reporting_type_id:functional,effective_from:"2026-01-01",effective_to:null,
  }),409);
  await api.masters.update(owner,"reporting-types",functional,{effective_from:null});
  assert.equal((await api.masters.get(owner,"reporting-types",functional)).name,typeRow.name);
  pass("reporting types are effective-dated generic masters with same-company validity checks and audit-controlled edits");
  console.log(`Passed ${checks} location/reporting integration groups. No shared database was contacted.`);
}finally{
  await local.stop();
}
