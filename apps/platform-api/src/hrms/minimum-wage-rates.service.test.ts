import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { TenantDbService } from "../database/tenant-db.service.js";
import type { CoreUser } from "./core/core.service.js";
import { minimumWageRateSchema, minimumWageRateSetSchema } from "./minimum-wage-rates.schema.js";
import { MinimumWageRatesService } from "./minimum-wage-rates.service.js";

const tenantId = "10000000-0000-4000-8000-000000000001";
const owner: CoreUser = { id:"20000000-0000-4000-8000-000000000002",tenantId,role:"owner",email:"owner@example.com",fullName:"Owner" };
const input = {
  state_id:"30000000-0000-4000-8000-000000000003",
  zone_name:"Zone A",
  skill_option_id:"40000000-0000-4000-8000-000000000004",
  basic_rate:"0",vda_rate:"0",effective_from:"2026-01-01",effective_to:null,
  status:"active" as const,is_verified:true,source_reference:"Official state notification",
};

function service(query:(sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>) {
  const db={withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
    work({query:(sql,params=[])=>query(sql,params)})} as unknown as TenantDbService;
  return new MinimumWageRatesService(db);
}

test("minimum-wage master requires verified source details before activation",()=>{
  assert.equal(minimumWageRateSchema.safeParse(input).success,true);
  assert.equal(minimumWageRateSchema.safeParse({...input,is_verified:false}).success,false);
  assert.equal(minimumWageRateSchema.safeParse({...input,effective_to:"2025-12-31"}).success,false);
});

test("active minimum-wage periods cannot overlap for the same state, zone, and skill",async()=>{
  const calls:string[]=[];
  const rates=service(async(sql)=>{
    calls.push(sql);
    if(sql.includes("core_hr_states"))return {rows:[{id:input.state_id}],rowCount:1};
    if(sql.includes("core_company_setup_option_masters"))return {rows:[{id:input.skill_option_id}],rowCount:1};
    if(sql.includes("pg_advisory_xact_lock"))return {rows:[]};
    if(sql.includes("SELECT id FROM core_minimum_wage_rates"))return {rows:[{id:"existing"}],rowCount:1};
    throw new Error("Insert must not run after an overlap.");
  });
  await assert.rejects(()=>rates.create(owner,input),ConflictException);
  assert.equal(calls.some((sql)=>sql.includes("INSERT INTO core_minimum_wage_rates")),false);
});

test("only company administrators can write minimum-wage rates",async()=>{
  let queried=false;
  const rates=service(async()=>{queried=true;throw new Error("No query expected.");});
  await assert.rejects(()=>rates.create({...owner,role:"manager"},input),ForbiddenException);
  assert.equal(queried,false);
});

test("effective minimum-wage lookup uses the selected date and refuses ambiguous matches",async()=>{
  let queryText="";
  const rates=service(async(sql)=>{queryText=sql;return {rows:[]};});
  const result=await rates.effective(owner,{state_id:input.state_id,zone_name:input.zone_name,skill_option_id:input.skill_option_id,date:"2026-06-01"});
  assert.equal(result.item,null);
  assert.match(queryText,/effective_from<=\$5::date/);
  assert.match(queryText,/effective_to>=\$5::date/);
  assert.equal(minimumWageRateSchema.safeParse({...input,effective_from:"2026-02-30"}).success,false);
});

test("a rate set is checked as a whole before it is saved",()=>{
  const {basic_rate,vda_rate,skill_option_id,status:_status,...shared}=input;
  const set={...shared,rates:[{skill_option_id,basic_rate:"9000",vda_rate:"1500.50"}]};
  assert.equal(minimumWageRateSetSchema.safeParse(set).success,true);
  assert.equal(minimumWageRateSetSchema.safeParse({...set,source_reference:null}).success,false);
  assert.equal(minimumWageRateSetSchema.safeParse({...set,rates:[...set.rates,...set.rates]}).success,false);
  assert.equal(minimumWageRateSetSchema.safeParse({...set,rates:[{skill_option_id,basic_rate,vda_rate}]}).success,false);
});

test("a zone in use keeps its last active rate and names the location",async()=>{
  let params:unknown[]=[];
  const rates=service(async(sql,values)=>{
    if(sql.includes("FROM core_locations l")){params=values;return {rows:[{name:"Pune"}],rowCount:1};}
    if(sql.includes("FOR UPDATE OF r"))return {rows:[{id:"rate",state_id:input.state_id,state_name:"Maharashtra",zone_name:"I",status:"active"}],rowCount:1};
    throw new Error("The rate must not change.");
  });
  await assert.rejects(()=>rates.deactivate(owner,"rate"),/used by Pune/);
  assert.deepEqual(params.slice(1,3),["Maharashtra","I"]);
});
