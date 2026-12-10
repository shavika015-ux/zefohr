import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import {
  payComponentCreateSchema,payGroupCreateSchema,
} from "./payroll.schema.js";
import { PayrollSetupService } from "./payroll-setup.service.js";

const tenantId="10000000-0000-4000-8000-000000000001";
const owner={id:"owner-one",tenantId,role:"owner",email:"owner@example.com",fullName:"Workspace Owner"};

function makeService(query:(sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>){
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:(sql:string,params:unknown[]=[])=>query(sql,params)}),
  } as unknown as TenantDbService;
  const audit:Array<unknown[]>=[];
  const parentDb={query:async(sql:string,params:unknown[]=[])=>{audit.push([sql,...params]);return {rows:[],rowCount:1};}} as unknown as PlatformDatabase;
  return {service:new PayrollSetupService(tenantDb,parentDb),audit};
}

test("payroll setup contracts accept employer-defined groups and components only",()=>{
  assert.equal(payGroupCreateSchema.safeParse({
    code:"operations",name:"Operations",description:null,currency_code:"inr",pay_frequency:"monthly",
  }).success,true);
  assert.equal(payGroupCreateSchema.safeParse({
    code:"invalid code",name:"Operations",currency_code:"INR",pay_frequency:"monthly",
  }).success,false);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"travel_allowance",name:"Travel allowance",component_type:"earning",calculation_basis:"manual",
  }).success,true);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"hra",name:"House rent allowance",component_type:"earning",calculation_basis:"formula",
    taxable:true,pf_wage:false,esi_wage:false,
  }).success,true);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"tax",name:"Tax",component_type:"statutory_tax",calculation_basis:"manual",
  }).success,false);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"earning",name:"Earning",component_type:"earning",calculation_basis:"manual",tax_rate:"12",
  }).success,false);
});

test("pay group configuration is tenant-scoped and audited",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const {service,audit}=makeService(async(sql,params)=>{
    queries.push({sql,params});
    if(sql.includes("INSERT INTO core_pay_groups"))return {rows:[{id:"group-one",code:"operations",name:"Operations"}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await service.createGroup(owner,{
    code:"operations",name:"Operations",description:null,currency_code:"INR",pay_frequency:"monthly",
  },"");
  assert.equal(result.id,"group-one");
  assert.equal(queries[0].params[0],tenantId);
  assert.ok(queries[0].sql.includes("tenant_id,code,name"));
  assert.equal(audit.length,1);
});

test("payroll setup rejects managers before querying tenant data",()=>{
  const {service}=makeService(async()=>{throw new Error("No database access expected");});
  assert.throws(()=>service.groups({...owner,role:"manager"}),ForbiddenException);
});
