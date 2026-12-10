import "reflect-metadata";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { MastersService } from "../../hrms/masters.service.js";
import type { CoreUser } from "../../hrms/core/core.service.js";
import { masterWorkbook } from "../../hrms/master-files.js";
import { organisationCatalogues } from "../../hrms/core/organisation-reference.catalogue.js";
import { localPostgres } from "./local-postgres.js";

const local=await localPostgres();
const tenantA="10000000-0000-4000-8000-000000000001",tenantB="20000000-0000-4000-8000-000000000002";
const owner:CoreUser={id:"30000000-0000-4000-8000-000000000001",tenantId:tenantA,role:"owner",fullName:"Synthetic owner"};
const other={...owner,tenantId:tenantB};
function service(user:CoreUser){
  return new MastersService({withTenantTransaction:async<T>(run:(client:PoolClient)=>Promise<T>)=>{
    const client=await local.pool.connect();
    try{
      await client.query("BEGIN");await client.query("SET LOCAL ROLE zefohr_trial_app");
      await client.query("SELECT set_config('app.tenant_id',$1,true)",[user.tenantId]);
      const result=await run(client);await client.query("COMMIT");return result;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }} as never,{} as never);
}
const rejected=async(run:()=>Promise<unknown>,status:number)=>assert.rejects(run,
  error=>(error as {getStatus?:()=>number}).getStatus?.()===status);
let checks=0;const pass=(message:string)=>{checks++;console.log(`PASS ${message}`);};
try{
  const api=service(owner),foreign=service(other);
  const company=async(svc:MastersService,user:CoreUser,code:string)=>svc.create(user,"companies",{
    code,legal_name:"Synthetic legal employer",registered_address:"Synthetic office",registered_country_code:"IN",
    pan:"ABCDE1234F",financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",
    timezone:"Asia/Kolkata",legal_details_confirmed:true,status:"active",
  });
  const companyA=(await company(api,owner,"COMPANY_A")).id as string;
  const companyB=(await company(api,owner,"COMPANY_B")).id as string;
  const foreignCompany=(await company(foreign,other,"COMPANY_A")).id as string;
  const draftCompany=(await api.create(owner,"companies",{code:"DRAFT_COMPANY"})).id as string;
  const keys=Object.keys(organisationCatalogues) as (keyof typeof organisationCatalogues)[];
  for(const key of keys){
    const meta=await api.meta(owner,key);
    assert.equal(meta.ready,true);assert.match(meta.validation_date,/^\d{4}-\d{2}-\d{2}$/);
    await rejected(()=>api.create(owner,key,{company_id:foreignCompany,code:"BAD",name:"Bad"}),400);
    await rejected(()=>api.create(owner,key,{company_id:draftCompany,code:"BAD",name:"Bad"}),400);
    await rejected(()=>api.create(owner,key,{code:"BAD",name:"No company"}),400);
    await rejected(()=>service({...owner,role:"manager"}).list({...owner,role:"manager"},key,{}),403);
  }
  pass("all five masters require an active, valid same-tenant company and preserve role boundaries");

  for(const key of keys){
    const expected=organisationCatalogues[key].length;
    assert.deepEqual(await api.seedCatalogue(owner,key,{company_id:companyA}),{created:expected,matched:0,skipped:0});
    assert.deepEqual(await api.seedCatalogue(owner,key,{company_id:companyA}),{created:0,matched:0,skipped:expected});
    assert.equal((await api.list(owner,key,{company_id:companyA})).total,expected);
    assert.equal((await api.list(owner,key,{company_id:companyB})).total,0);
    assert.equal((await foreign.list(other,key,{})).total,0);
    const first=(await api.list(owner,key,{company_id:companyA,page_size:1})).items[0]!;
    await api.update(owner,key,first.id as string,{code:`EDITED_${key.replace("-","_").toUpperCase()}`,name:`User edited ${key}`});
    await api.seedCatalogue(owner,key,{company_id:companyA});
    assert.equal((await api.get(owner,key,first.id as string)).name,`User edited ${key}`);
    assert.equal((await api.list(owner,key,{company_id:companyA})).total,expected);
  }
  pass("catalogues seed twice and preserve edits to both code and name through append-only provenance");

  const manual=await api.create(owner,"business-units",{company_id:companyB,code:"CUSTOM_TECH",name:"  technology  ",description:"Preserve this"});
  const before=(await local.admin.query("SELECT to_jsonb(r) AS record FROM core_business_units r WHERE id=$1",[manual.id])).rows[0].record;
  assert.deepEqual(await api.seedCatalogue(owner,"business-units",{company_id:companyB}),{created:4,matched:1,skipped:0});
  const after=(await local.admin.query("SELECT to_jsonb(r) AS record FROM core_business_units r WHERE id=$1",[manual.id])).rows[0].record;
  assert.deepEqual(after,before);
  await api.update(owner,"business-units",manual.id as string,{code:"RENAMED",name:"Renamed manual record"});
  assert.deepEqual(await api.seedCatalogue(owner,"business-units",{company_id:companyB}),{created:0,matched:0,skipped:5});
  pass("first seeds match manual names case-insensitively without updating records; later renames remain protected");

  const grade=(await api.list(owner,"grades",{company_id:companyA,page_size:1})).items[0]!;
  const policies=["level","min_ctc","max_ctc","notice_period_days","probation_months","leave_entitlement_group","travel_class","laptop_eligible","mediclaim_sum_insured"];
  for(const field of policies)assert.equal(grade[field],null);
  await api.update(owner,"grades",grade.id as string,{min_ctc:1000.01,max_ctc:2000.02,laptop_eligible:false,
    leave_entitlement_group:"UNRESOLVED_REFERENCE",notice_period_days:90});
  await rejected(()=>api.update(owner,"grades",grade.id as string,{max_ctc:999}),400);
  const configured=await api.get(owner,"grades",grade.id as string);
  assert.equal(configured.laptop_eligible,false);assert.equal(configured.min_ctc,"1000.01");
  await api.update(owner,"grades",grade.id as string,{min_ctc:null,max_ctc:null,laptop_eligible:null});
  assert.equal((await api.get(owner,"grades",grade.id as string)).laptop_eligible,null);
  await rejected(()=>api.update(owner,"grades",grade.id as string,{company_id:companyB}),400);
  const clone=await api.clone(owner,"grades",grade.id as string,{code:"CLONED",name:"Reviewed clone"});
  assert.equal(clone.company_id,companyA);assert.equal(clone.status,"draft");assert.equal(clone.notice_period_days,90);
  await rejected(()=>api.clone(owner,"grades",grade.id as string,{code:"NO_NAME"}),400);
  await rejected(()=>api.create(owner,"grades",{company_id:companyA,code:"UNIQUE",name:"Reviewed clone"}),409);
  pass("grades/bands leave policies NULL, validate merged monetary ranges and clone without inventing a mapping");

  await rejected(()=>api.deactivate(owner,"companies",companyA),409);
  const dependencies=await api.dependencies(owner,"companies",companyA);assert.ok(dependencies.total>=43);
  await api.deactivate(owner,"grades",clone.id as string);
  assert.equal((await api.get(owner,"grades",clone.id as string)).status,"inactive");
  await api.update(owner,"grades",clone.id as string,{status:"active"});
  await rejected(()=>api.update(owner,"grades",clone.id as string,{status:"inactive"}),400);
  await rejected(()=>foreign.get(other,"grades",grade.id as string),404);
  await assert.rejects(()=>local.admin.query("UPDATE core_grades SET company_id=$1 WHERE id=$2",[companyB,grade.id]));
  await assert.rejects(()=>local.admin.query("DELETE FROM core_grades WHERE id=$1",[clone.id]));
  pass("company deactivation reports new reference usage; reference ownership and soft-only deletion are enforced");

  const csv=Buffer.from("code,name,min_ctc,laptop_eligible\nIMPORTED,Imported grade,1234.56,false");
  const preview=await api.importFile(owner,"grades",csv,"grades.csv",false,companyB);
  assert.ok("valid" in preview);assert.equal(preview.valid,true);
  assert.deepEqual(await api.importFile(owner,"grades",csv,"grades.csv",true,companyB),{imported:1});
  const imported=(await api.list(owner,"grades",{company_id:companyB,search:"IMPORTED"})).items[0]!;
  assert.equal(imported.company_id,companyB);assert.equal(imported.min_ctc,"1234.56");assert.equal(imported.laptop_eligible,false);
  await rejected(()=>api.importFile(owner,"grades",csv,"grades.csv",false),400);
  const mismatch=Buffer.from(`company_id,code,name\n${companyA},OTHER,Other grade`);
  const mismatchPreview=await api.importFile(owner,"grades",mismatch,"grades.csv",false,companyB);
  assert.ok("valid" in mismatchPreview);assert.equal(mismatchPreview.valid,false);
  await rejected(()=>api.importFile(owner,"grades",mismatch,"grades.csv",true,companyB),400);
  const duplicateName=Buffer.from("code,name\nNEW_A,Same name\nNEW_B, SAME NAME ");
  const duplicatePreview=await api.importFile(owner,"grades",duplicateName,"grades.csv",false,companyB);
  assert.ok("valid" in duplicatePreview);assert.equal(duplicatePreview.valid,false);
  const workbook=await masterWorkbook(["code","name","laptop_eligible"],[["FROM_XLSX","XLSX grade",true]],"xlsx");
  assert.deepEqual(await api.importFile(owner,"grades",workbook,"grades.xlsx",true,companyB),{imported:1});
  const file=await api.file(owner,"grades","export","csv",{company_id:companyB});
  assert.ok(file.bytes.toString().includes("IMPORTED"));assert.ok(!file.bytes.toString().includes("Reviewed clone"));
  pass("scoped CSV/XLSX imports fill only the selected company, reject row collisions/mismatches and scope exports");

  for(const action of ["view","create","edit","deactivate","import","export"]){
    await local.admin.query(`INSERT INTO core_master_action_permissions VALUES($1,'grades','owner',$2,false)`,[tenantA,action]);
    const run=action==="view"?()=>api.list(owner,"grades",{}):action==="create"?()=>api.seedCatalogue(owner,"grades",{company_id:companyB}):
      action==="edit"?()=>api.update(owner,"grades",grade.id as string,{name:"Denied"}):
      action==="deactivate"?()=>api.deactivate(owner,"grades",grade.id as string):
      action==="import"?()=>api.importFile(owner,"grades",csv,"grades.csv",false,companyB):
      ()=>api.file(owner,"grades","export","csv",{});
    await rejected(run,403);
    await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1 AND master_key='grades'",[tenantA]);
  }
  const history=await api.auditHistory(owner,"grades",grade.id as string);
  assert.ok(history.items.some(item=>item.action==="catalogue_seeded"));
  assert.ok(history.items.some(item=>item.changed_fields.includes("laptop_eligible")));
  await local.admin.query("REVOKE INSERT ON core_master_audit FROM zefohr_trial_app");
  await rejected(()=>api.create(owner,"bands",{company_id:companyB,code:"ROLLBACK",name:"Must not persist"}),409);
  await local.admin.query("GRANT INSERT ON core_master_audit TO zefohr_trial_app");
  assert.equal((await api.list(owner,"bands",{company_id:companyB,search:"ROLLBACK"})).total,0);
  pass("each action is enforced; seeded and edited records have atomic useful audit history");

  const results=await Promise.all([
    api.seedCatalogue(owner,"job-families",{company_id:companyB}),
    api.seedCatalogue(owner,"job-families",{company_id:companyB}),
  ]);
  assert.equal(results.reduce((sum,result)=>sum+result.created,0),13);
  const rls=await local.admin.query(`SELECT count(*)::int AS count FROM pg_class WHERE
    relname IN ('core_business_units','core_job_families','core_grades','core_bands','core_master_seed_claims',
      'core_reporting_types','core_employee_reporting_relationships')
    AND relrowsecurity AND relforcerowsecurity`);assert.equal(rls.rows[0].count,7);
  // Existing company operations must remain available while only later tables are pending.
  await local.admin.query("ALTER TABLE core_business_units RENAME TO unavailable_business_units");
  assert.equal((await api.meta(owner,"business-units")).ready,false);
  assert.equal((await api.meta(owner,"companies")).ready,true);
  await rejected(()=>api.list(owner,"business-units",{}),503);
  await api.dependencies(owner,"companies",companyA);
  await local.admin.query("ALTER TABLE unavailable_business_units RENAME TO core_business_units");
  pass("concurrent seeds create one catalogue, all seven master tables force RLS and pending masters do not disable Companies");
  console.log(`Passed ${checks} isolated organisation-reference groups. No shared database was contacted.`);
}finally{await local.stop();}
