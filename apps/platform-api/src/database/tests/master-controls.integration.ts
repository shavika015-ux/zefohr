import "reflect-metadata";
import assert from "node:assert/strict";
import { MastersService } from "../../hrms/masters.service.js";
import type { CoreUser } from "../../hrms/core/core.service.js";
import { localPostgres } from "./local-postgres.js";
import type { PoolClient } from "pg";
import { masterDefinition, requireUsableCompany } from "../../hrms/master-registry.js";
import { masterWorkbook } from "../../hrms/master-files.js";
import sharp from "sharp";

const local=await localPostgres();
const tenantA="10000000-0000-4000-8000-000000000001",tenantB="20000000-0000-4000-8000-000000000002";
const owner:CoreUser={id:"30000000-0000-4000-8000-000000000001",tenantId:tenantA,role:"owner",fullName:"Test owner"};
const other:CoreUser={...owner,tenantId:tenantB};
const blobs=new Map<string,Buffer>();
const storage={upload:async(key:string,bytes:Buffer)=>{blobs.set(key,bytes);},download:async(key:string)=>blobs.get(key),
  remove:async(key:string)=>{blobs.delete(key);}};
function service(user:CoreUser){
  const db={withTenantTransaction:async<T>(run:(client:PoolClient)=>Promise<T>)=>{
    const client=await local.pool.connect();
    try{
      await client.query("BEGIN");await client.query("SET LOCAL ROLE zefohr_trial_app");
      await client.query("SELECT set_config('app.tenant_id',$1,true)",[user.tenantId]);
      const result=await run(client);await client.query("COMMIT");return result;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }};
  return new MastersService(db as never,storage as never);
}
let checks=0;const pass=(text:string)=>{checks++;console.log(`PASS ${text}`);};
const rejected=async(run:()=>Promise<unknown>,status:number)=>{
  await assert.rejects(run,(error:unknown)=>(error as {getStatus?:()=>number}).getStatus?.()===status);
};
try{
  const api=service(owner),foreign=service(other);
  const meta=await api.meta(owner,"companies");assert.equal(meta.ready,true);assert.ok(Object.values(meta.permissions).every(Boolean));
  for(const role of ["employee","manager","payroll_admin","platform_admin"])
    await rejected(()=>service({...owner,role}).list({...owner,role},"companies",{}),403);
  assert.throws(()=>masterDefinition("__proto__"));
  await rejected(()=>api.list(owner,"core_employees",{}),404);
  await rejected(()=>api.list(owner,"companies",{sort:"code; DROP TABLE core_employees"}),400);
  pass("only allowlisted masters, sorts and default HR management roles can act");

  assert.deepEqual(await api.seedDrafts(owner,"companies"),{created:2});
  assert.deepEqual(await api.seedDrafts(owner,"companies"),{created:0});
  let list=await api.list(owner,"companies",{page_size:1,direction:"desc"});
  assert.equal(list.total,2);assert.equal(list.items.length,1);
  const primary=(await api.list(owner,"companies",{search:"PRIMARY"})).items[0]!;
  await api.update(owner,"companies",primary.id as string,{trade_name:"User-edited draft"});
  await api.seedDrafts(owner,"companies");
  assert.equal((await api.get(owner,"companies",primary.id as string)).trade_name,"User-edited draft");
  assert.equal((await foreign.list(other,"companies",{})).total,0);
  pass("conditional draft seed runs twice without duplicates, fabrications or overwriting user edits; tenant lists stay isolated");

  const active=await api.create(owner,"companies",{code:"real-test",legal_name:"Verified synthetic entity",
    registered_address:"Synthetic office",registered_country_code:"IN",pan:"ABCDE1234F",tan:"ABCD12345E",
    financial_year_start_month:4,currency_code:"INR",date_format:"DD/MM/YYYY",timezone:"Asia/Kolkata",
    legal_details_confirmed:true,status:"active",effective_from:"2026-01-01",effective_to:"2099-12-31"});
  const id=active.id as string;
  assert.equal(active.code,"REAL-TEST");assert.equal(active.pan,undefined);assert.equal(active.logo_object_key,undefined);
  assert.equal(active.effective_from,"2026-01-01");
  assert.deepEqual(active.registration_present,{cin:false,pan:true,tan:true,gstin:false,pf_establishment_code:false,esi_code:false});
  await api.update(owner,"companies",id,{trade_name:"Changed preference"});
  assert.equal((await local.admin.query("SELECT pan FROM core_legal_entities WHERE tenant_id=$1 AND id=$2",[tenantA,id])).rows[0].pan,"ABCDE1234F");
  await rejected(()=>api.update(owner,"companies",id,{pan:null}),400);
  await rejected(()=>api.create(owner,"companies",{code:"REAL-TEST"}),409);
  await rejected(()=>api.create(owner,"companies",{code:"BAD",status:"active"}),400);
  await rejected(()=>api.update(owner,"companies",id,{status:"inactive"}),400);
  await rejected(()=>api.update(owner,"companies",id,{status:"draft"}),400);
  await rejected(()=>api.update(owner,"companies",id,{effective_from:"2026-02-02",effective_to:"2026-01-01"}),400);
  await rejected(()=>api.create(owner,"companies",{code:"BAD",logo_object_key:"other/tenant/logo.png"}),400);
  await rejected(()=>foreign.get(other,"companies",id),404);
  await rejected(()=>foreign.update(other,"companies",id,{trade_name:"Escape"}),404);
  const history=await api.auditHistory(owner,"companies",id);
  assert.ok(history.items.length>=2);
  assert.ok(!JSON.stringify(history).includes("ABCDE1234F"));
  assert.ok(!JSON.stringify(history).includes("ABCD12345E"));
  assert.ok(!JSON.stringify(history).includes("Synthetic office"));
  await api.update(owner,"companies",id,{tan:"WXYZ12345A"});
  const afterRegistrationUpdate=await api.auditHistory(owner,"companies",id);
  assert.ok(afterRegistrationUpdate.items[0].changed_fields.includes("tan"));
  assert.ok(!JSON.stringify(afterRegistrationUpdate).includes("WXYZ12345A"));
  pass("CRUD validates legal activation and effective dates, masks registrations, preserves omitted identifiers and writes redacted audit");

  // An intentional audit failure must roll back the business mutation.
  await local.admin.query("REVOKE INSERT ON core_master_audit FROM zefohr_trial_app");
  await rejected(()=>api.update(owner,"companies",id,{trade_name:"Must roll back"}),409);
  assert.equal((await api.get(owner,"companies",id)).trade_name,"Changed preference");
  await local.admin.query("GRANT INSERT ON core_master_audit TO zefohr_trial_app");
  pass("audit and record writes commit atomically; failure cannot leave an unaudited update");

  const cloned=await api.clone(owner,"companies",id,{code:"CLONE"});
  assert.equal(cloned.status,"draft");assert.equal(cloned.legal_name,null);assert.equal(cloned.has_logo,false);
  assert.ok(!Object.values(cloned.registration_present as object).some(Boolean));
  await rejected(()=>api.clone(owner,"companies",id,{code:"REAL-TEST"}),409);
  await rejected(()=>api.clone(owner,"companies",id,{code:"CLONE"}),409);
  const departmentId="40000000-0000-4000-8000-000000000001";
  await local.admin.query("INSERT INTO core_departments(tenant_id,id,company_id,code,name) VALUES($1,$2,$3,'TEST','Used team')",[tenantA,departmentId,id]);
  const usage=await api.dependencies(owner,"companies",id);assert.equal(usage.total,1);assert.equal(usage.items[1]!.examples[0]!.label,"Used team");
  await rejected(()=>api.deactivate(owner,"companies",id),409);
  await api.deactivate(owner,"companies",cloned.id as string);
  assert.equal((await api.get(owner,"companies",cloned.id as string)).status,"inactive");
  pass("clone requires a unique code and clears identity; dependency reporting blocks in-use company deactivation");

  for(const action of ["view","create","edit","deactivate","import","export"]){
    await local.admin.query(`INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
      VALUES($1,'companies','owner',$2,false)`,[tenantA,action]);
    const operations:Record<string,()=>Promise<unknown>>={
      view:()=>api.list(owner,"companies",{}),create:()=>api.create(owner,"companies",{code:"DENIED"}),
      edit:()=>api.update(owner,"companies",id,{trade_name:"Denied"}),deactivate:()=>api.deactivate(owner,"companies",id),
      import:()=>api.importFile(owner,"companies",Buffer.from("code\nDENIED"),"test.csv",true),
      export:()=>api.file(owner,"companies","export","csv",{}),
    };
    await rejected(operations[action]!,403);
    if(action==="edit")await rejected(()=>api.uploadLogo(owner,"companies",id,Buffer.from("bad"),"test.png","image/png"),403);
    await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenantA]);
  }
  pass("each action permission is enforced server-side, including uploads and imports");

  const invalid=Buffer.from('code,pan\nIMPORT-X,bad\nIMPORT-X,ABCDE1234F\nREAL-TEST,\n');
  const preview=await api.importFile(owner,"companies",invalid,"test.csv",false);
  assert.equal("valid" in preview&&preview.valid,false);
  await rejected(()=>api.importFile(owner,"companies",invalid,"test.csv",true),400);
  assert.equal((await api.list(owner,"companies",{search:"IMPORT-X"})).total,0);
  const valid=await masterWorkbook(["code","trade_name","legal_details_confirmed"],[["XLSX-1","Plain example",false]],"xlsx");
  const parsed=await api.importFile(owner,"companies",valid,"test.xlsx",false);assert.equal("valid" in parsed&&parsed.valid,true);
  assert.deepEqual(await api.importFile(owner,"companies",valid,"test.xlsx",true),{imported:1});
  await rejected(()=>api.importFile(owner,"companies",valid,"test.xlsx",true),400);
  const exported=await api.file(owner,"companies","export","csv",{search:"XLSX"});
  assert.ok(exported.bytes.toString().includes("XLSX-1"));assert.ok(!exported.bytes.toString().includes("REAL-TEST"));
  assert.ok(!exported.bytes.toString().includes("ABCDE1234F"));
  const countBefore=(await api.list(owner,"companies",{})).total;
  const simultaneous=await Promise.allSettled([api.importFile(owner,"companies",Buffer.from("code\nCONCURRENT"),"one.csv",true),
    api.importFile(owner,"companies",Buffer.from("code\nCONCURRENT"),"two.csv",true)]);
  assert.equal(simultaneous.filter(result=>result.status==="fulfilled").length,1);
  assert.equal((await api.list(owner,"companies",{})).total,countBefore+1);
  pass("CSV/XLSX previews and atomic commits reject row errors and collisions, revalidate concurrency and scope exports");

  const png=await sharp({create:{width:20,height:10,channels:4,background:"#07347b"}}).png().toBuffer();
  const logo=await api.uploadLogo(owner,"companies",id,png,"test.png","image/png");assert.equal(logo.has_logo,true);
  assert.ok(Buffer.isBuffer(await api.logo(owner,"companies",id)));
  await rejected(()=>foreign.logo(other,"companies",id),404);
  await rejected(()=>api.uploadLogo(owner,"companies",id,Buffer.from("<svg><script>alert(1)</script></svg>"),"x.svg","image/svg+xml"),400);
  await api.removeLogo(owner,"companies",id);
  await rejected(()=>api.logo(owner,"companies",id),404);
  assert.ok(!JSON.stringify(await api.auditHistory(owner,"companies",id)).includes("tenants/"));
  pass("logos are validated, rasterized, privately stored, authenticated by company ownership and excluded from audit paths");

  const client=await local.pool.connect();
  try{
    await client.query("BEGIN");await client.query("SET LOCAL ROLE zefohr_trial_app");
    await client.query("SELECT set_config('app.tenant_id',$1,true)",[tenantA]);
    await requireUsableCompany(client,tenantA,id);
    await assert.rejects(()=>requireUsableCompany(client,tenantA,cloned.id as string));
    await assert.rejects(()=>client.query("UPDATE core_master_audit SET action='tamper' WHERE tenant_id=$1",[tenantA]),(e:unknown)=>(e as {code:string}).code==="42501");
    await client.query("ROLLBACK");
    await client.query("BEGIN");await client.query("SET LOCAL ROLE zefohr_trial_app");
    await assert.rejects(()=>client.query("UPDATE core_master_action_permissions SET allowed=true"),(e:unknown)=>(e as {code:string}).code==="42501");
    await client.query("ROLLBACK");
    await client.query("BEGIN");await client.query("SET LOCAL ROLE zefohr_trial_app");
    assert.equal((await client.query("SELECT count(*)::int AS n FROM core_master_audit")).rows[0].n,0);
    await client.query("ROLLBACK");
  }finally{client.release();}
  pass("new master validity helper rejects inactive companies; runtime cannot rewrite audit or permissions and RLS fails closed");
  console.log(`Passed ${checks} real-PostgreSQL company-control groups. Shared databases were not contacted.`);
}finally{await local.stop();}
