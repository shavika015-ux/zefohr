import assert from "node:assert/strict";
import {StatutoryContributionsService} from "../../hrms/payroll/statutory-contributions.service.js";
import type {CoreUser} from "../../hrms/core/core.service.js";
import {statutoryContributionRuleSchema} from "../../hrms/payroll/payroll.schema.js";
import {localPostgres} from "./local-postgres.js";
import type {PoolClient} from "pg";

const local=await localPostgres();
const tenantA="10000000-0000-4000-8000-000000000001";
const tenantB="20000000-0000-4000-8000-000000000002";
const owner:CoreUser={id:"30000000-0000-4000-8000-000000000003",tenantId:tenantA,role:"owner",email:"owner@example.test",fullName:"Test owner"};
const other:CoreUser={...owner,tenantId:tenantB};
const input=statutoryContributionRuleSchema.parse({
  contribution_type:"pf",wage_ceiling:null,employee_rate:"8.25",employer_rate:"9.5",
  effective_from:"2026-01-01",effective_to:"2026-12-31",
});

function serviceFor(user:CoreUser){
  const tenantDb={withTenantTransaction:async<T>(work:(client:PoolClient)=>Promise<T>)=>{
    const client=await local.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE zefohr_trial_app");
      await client.query("SELECT set_config('app.tenant_id',$1,true)",[user.tenantId]);
      const result=await work(client);
      await client.query("COMMIT");
      return result;
    }catch(error){await client.query("ROLLBACK");throw error;}
    finally{client.release();}
  }};
  return new StatutoryContributionsService(tenantDb as never);
}

const rejected=async(run:()=>Promise<unknown>,status:number)=>{
  await assert.rejects(run,(error:unknown)=>(error as {getStatus?:()=>number}).getStatus?.()===status);
};
let checks=0;
const pass=(message:string)=>{checks++;console.log(`PASS ${message}`);};

try{
  const api=serviceFor(owner);
  const foreign=serviceFor(other);

  await local.admin.query(
    `INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
     VALUES($1,'statutory-contributions','owner','view',false)`,[tenantA],
  );
  await rejected(()=>api.list(owner),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenantA]);
  const unauthorized={...owner,role:"manager"};
  assert.throws(()=>serviceFor(unauthorized).list(unauthorized),(error:unknown)=>
    (error as {getStatus?:()=>number}).getStatus?.()===403);
  pass("workspace roles and explicit view permissions are enforced by the service");

  const created=await api.create(owner,input) as Record<string,unknown>;
  const id=String(created.id);
  assert.equal(created.status,"active");
  assert.equal(created.wage_ceiling,null);
  await rejected(()=>api.create(owner,input),409);

  const updated=await api.update(owner,id,{
    ...input,employee_rate:"10.125",effective_to:"2026-10-31",
  }) as Record<string,unknown>;
  assert.equal(updated.employee_rate,"10.1250");
  await local.admin.query(
    `INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
     VALUES($1,'statutory-contributions','owner','edit',false)`,[tenantA],
  );
  await rejected(()=>api.update(owner,id,input),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenantA]);
  pass("rules can be created and edited with non-overlapping, effective-dated periods");

  await local.admin.query(
    `INSERT INTO core_master_action_permissions(tenant_id,master_key,role_code,action,allowed)
     VALUES($1,'statutory-contributions','owner','deactivate',false)`,[tenantA],
  );
  await rejected(()=>api.deactivate(owner,id),403);
  await local.admin.query("DELETE FROM core_master_action_permissions WHERE tenant_id=$1",[tenantA]);
  const deactivated=await api.deactivate(owner,id) as Record<string,unknown>;
  assert.equal(deactivated.status,"inactive");
  const history=await api.audit(owner,id) as {items:Array<Record<string,unknown>>};
  assert.deepEqual(history.items.map(event=>event.action),["deactivated","updated","created"]);
  assert.ok((history.items[1]!.changed_fields as string[]).includes("employee_rate"));
  await api.create(owner,input);
  pass("deactivation is audited, ends active-period conflicts, and records before/after changes");

  assert.equal((await foreign.list(other) as {items:unknown[]}).items.length,0);
  await rejected(()=>foreign.audit(other,id),404);
  await rejected(()=>foreign.update(other,id,input),404);
  const secondTenantRule=await foreign.create(other,input) as Record<string,unknown>;
  assert.equal(secondTenantRule.status,"active");
  assert.equal((await api.list(owner,"pf") as {items:unknown[]}).items.length,2);
  assert.equal((await api.list(owner,"esi") as {items:unknown[]}).items.length,0);
  pass("tenant isolation prevents cross-workspace reads and edits while allowing separate rules");

  const raw=await local.admin.query(
    "SELECT count(*)::int AS count FROM core_statutory_contribution_rules WHERE tenant_id=$1",[tenantB],
  );
  assert.equal(raw.rows[0]!.count,1);
  await local.admin.query("DELETE FROM core_statutory_contribution_rules WHERE tenant_id=ANY($1::uuid[])",[[tenantA,tenantB]]);
  console.log(`Passed ${checks} local PostgreSQL contribution-rule checks. Shared databases were not contacted.`);
}finally{
  await local.stop();
}
