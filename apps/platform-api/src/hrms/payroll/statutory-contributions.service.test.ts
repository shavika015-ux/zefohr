import assert from "node:assert/strict";
import test from "node:test";
import {ConflictException,ForbiddenException} from "@nestjs/common";
import type {TenantDbService} from "../../database/tenant-db.service.js";
import type {CoreUser} from "../core/core.service.js";
import {statutoryContributionRuleEffectiveSchema,statutoryContributionRuleSchema} from "./payroll.schema.js";
import {StatutoryContributionsService} from "./statutory-contributions.service.js";

const tenantId="10000000-0000-4000-8000-000000000001";
const owner:CoreUser={id:"20000000-0000-4000-8000-000000000002",tenantId,role:"owner",email:"owner@example.com",fullName:"Workspace Owner"};
const validRule={
  contribution_type:"pf" as const,wage_ceiling:null,employee_rate:"0",employer_rate:"100.0000",
  effective_from:"2026-01-01",effective_to:null,
};

function makeService(query:(sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>){
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:(sql,params=[])=>query(sql,params)}),
  } as unknown as TenantDbService;
  return new StatutoryContributionsService(tenantDb);
}

test("PF and ESI configuration accepts editable values without seeded statutory assumptions",()=>{
  assert.equal(statutoryContributionRuleSchema.safeParse(validRule).success,true);
  assert.equal(statutoryContributionRuleSchema.safeParse({
    ...validRule,contribution_type:"esi",wage_ceiling:"0.00",employee_rate:"0.0001",employer_rate:"100",
    effective_from:"2024-02-29",effective_to:"2024-03-01",
  }).success,true);
  assert.equal(statutoryContributionRuleSchema.safeParse({...validRule,employee_rate:"100.0001"}).success,false);
  assert.equal(statutoryContributionRuleSchema.safeParse({...validRule,effective_from:"2025-02-29"}).success,false);
  assert.equal(statutoryContributionRuleSchema.safeParse({...validRule,effective_to:"2025-12-31"}).success,false);
  assert.equal(statutoryContributionRuleSchema.safeParse({...validRule,legal_rate:"12"}).success,false);
});

test("only payroll administrators can access tenant contribution settings",()=>{
  let queried=false;
  const service=makeService(async()=>{queried=true;throw new Error("No database access expected");});
  assert.throws(()=>service.list({...owner,role:"manager"}),ForbiddenException);
  assert.throws(()=>service.list({...owner,tenantId:null}),ForbiddenException);
  assert.equal(queried,false);
});

test("effective statutory lookup requires a valid date and filters overlapping records on the server",async()=>{
  assert.equal(statutoryContributionRuleEffectiveSchema.safeParse({contribution_type:"pf",date:"2026-02-28"}).success,true);
  assert.equal(statutoryContributionRuleEffectiveSchema.safeParse({contribution_type:"pf",date:"2026-02-30"}).success,false);
  let sql="";
  const service=makeService(async(query)=>{
    sql=query;
    return {rows:query.includes("core_master_action_permissions")?[]:[{id:"rule"}],rowCount:1};
  });
  const result=await service.effective(owner,"pf","2026-02-28") as {item:{id:string}|null};
  assert.equal(result.item?.id,"rule");
  assert.match(sql,/effective_from<=[^ ]+::date/);
  assert.match(sql,/effective_to>=[^ ]+::date/);
});

test("action-specific workspace permissions are checked before creating a contribution rule",async()=>{
  const calls:Array<{sql:string;params:unknown[]}>=[];
  const service=makeService(async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes("core_master_action_permissions"))return {rows:[{allowed:false}],rowCount:1};
    throw new Error("No query should follow a denied permission.");
  });
  await assert.rejects(()=>service.create(owner,validRule),ForbiddenException);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0]!.params,[tenantId,"statutory-contributions","owner","create"]);
});

test("overlapping active statutory periods are rejected before insert",async()=>{
  const calls:string[]=[];
  const service=makeService(async(sql)=>{
    calls.push(sql);
    if(sql.includes("core_master_action_permissions"))return {rows:[]};
    if(sql.includes("pg_advisory_xact_lock"))return {rows:[]};
    if(sql.includes("SELECT id FROM core_statutory_contribution_rules"))return {rows:[{id:"existing-rule"}],rowCount:1};
    throw new Error("An overlapping rule must stop before insert.");
  });
  await assert.rejects(()=>service.create(owner,validRule),ConflictException);
  assert.equal(calls.some((sql)=>sql.includes("INSERT INTO core_statutory_contribution_rules")),false);
});
