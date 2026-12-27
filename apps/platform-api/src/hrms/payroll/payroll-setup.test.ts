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
    code:"conveyance",name:"Conveyance allowance",name_on_payslip:"Conveyance",
    component_type:"earning",calculation_basis:"fixed_amount",pay_frequency:"monthly",
    amount_per_month:null,rounding_rule:"nearest_rupee",effective_from:null,
    taxable:null,pf_wage:null,esi_wage:null,prorate_by_paid_days:null,
    bonus_wage:null,gratuity_wage:null,counts_as_wages:null,max_amount_per_month:"1600",
    counts_for_overtime_rate:null,tax_exemption_section:"none",show_on_payslip:true,is_active:true,
  }).success,true);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"bad-max",name:"Bad maximum",component_type:"earning",calculation_basis:"manual",
    max_amount_per_month:"-1",
  }).success,false);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"bad-exemption",name:"Bad tax section",component_type:"earning",calculation_basis:"manual",
    tax_exemption_section:"unverified",
  }).success,false);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"negative",name:"Negative amount",component_type:"earning",calculation_basis:"manual",
    amount_per_month:"-1",
  }).success,false);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"tax",name:"Tax",component_type:"statutory_tax",calculation_basis:"manual",
  }).success,false);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"expense-reimbursement",name:"Expense reimbursement",component_type:"reimbursement",calculation_basis:"manual",
  }).success,true);
  assert.equal(payComponentCreateSchema.safeParse({
    code:"earning",name:"Earning",component_type:"earning",calculation_basis:"manual",tax_rate:"12",
  }).success,false);
});

test("pay-component master lazily adds the twelve pictured earnings with blank amounts and proration",async()=>{
  const claims=new Set<string>();
  const components=new Map<string,Record<string,unknown>>();
  let inserts=0;
  let seedAudits=0;
  const {service}=makeService(async(sql,params)=>{
    if(sql.includes("information_schema.columns"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("pg_advisory_xact_lock"))return {rows:[],rowCount:1};
    if(sql.includes("SELECT record_id FROM core_tenant_master_seed_claims")){
      return {rows:claims.has(String(params[2]))?[{record_id:`component-${params[2]}`}]:[],rowCount:claims.has(String(params[2]))?1:0};
    }
    if(sql.includes("SELECT id FROM core_pay_components")){
      return {rows:[],rowCount:0};
    }
    if(sql.includes("SELECT * FROM core_pay_components WHERE tenant_id=$1 AND id=$2")){
      const row=[...components.values()].find((item)=>item.id===params[1]);
      return {rows:row?[row]:[],rowCount:row?1:0};
    }
    if(sql.includes("INSERT INTO core_pay_components")){
      inserts++;
      const [tenant,code,name,description,wages,pf,esi,bonus,gratuity,taxable,userId]=params;
      const row={
        id:`component-${code}`,tenant_id:tenant,code,name,description,component_type:"earning",calculation_basis:"manual",
        pay_frequency:"monthly",rounding_rule:"nearest_rupee",amount_per_month:null,
        taxable,pf_wage:pf,esi_wage:esi,prorate_by_paid_days:null,bonus_wage:bonus,gratuity_wage:gratuity,
        counts_as_wages:wages,created_by:userId,updated_by:userId,
      };
      components.set(String(code),row);
      return {rows:[row],rowCount:1};
    }
    if(sql.includes("INSERT INTO core_tenant_master_seed_claims")){
      claims.add(String(params[2]));
      return {rows:[],rowCount:1};
    }
    if(sql.includes("INSERT INTO core_master_audit")){seedAudits++;return {rows:[],rowCount:1};}
    if(sql.includes("SELECT c.id,c.code,c.name,c.description")){
      return {rows:[...components.values()],rowCount:components.size};
    }
    throw new Error(`Unexpected query: ${sql}`);
  });
  const first=await service.components(owner);
  const second=await service.components(owner);
  assert.equal(first.items.length,12);
  assert.deepEqual(first.items.map((item)=>item.name),[
    "Basic","Dearness Allowance","House Rent Allowance","Special Allowance",
    "Conveyance Allowance","Shift/Night Allowance","Overtime","Minimum Wage Top-up","Arrears",
    "Commission / Incentive","Statutory Bonus","Leave Encashment",
  ]);
  assert.equal(second.items.length,12);
  assert.equal(inserts,12);
  assert.equal(seedAudits,12);
  assert.ok(first.items.every((item)=>item.amount_per_month===null&&item.prorate_by_paid_days===null));
  assert.deepEqual(
    Object.fromEntries(["counts_as_wages","pf_wage","esi_wage","bonus_wage","gratuity_wage","taxable"]
      .map((field)=>[field,first.items.find((item)=>item.code==="basic")?.[field]])),
    {counts_as_wages:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,taxable:true},
  );
  const special=first.items.find((item)=>item.code==="special_allowance");
  assert.equal(special?.pf_wage,null);
  assert.equal(special?.esi_wage,true);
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

test("pay-component detail edits are tenant-scoped and audited with the saved rule fields",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const localAudit:Array<unknown[]>=[];
  const before={
    id:"component-one",tenant_id:tenantId,code:"basic",name:"Basic",name_on_payslip:null,
    amount_per_month:null,taxable:null,rounding_rule:"nearest_rupee",
  };
  const after={...before,name_on_payslip:"Basic pay",amount_per_month:"1600.00",max_amount_per_month:"1800.00",
    counts_for_overtime_rate:true,tax_exemption_section:"80c",show_on_payslip:false,is_active:false,taxable:null,updated_by:owner.id};
  const {service,audit}=makeService(async(sql,params)=>{
    statements.push({sql,params});
    if(sql.includes("information_schema.columns"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("SELECT * FROM core_pay_components"))return {rows:[before],rowCount:1};
    if(sql.includes("UPDATE core_pay_components SET"))return {rows:[after],rowCount:1};
    if(sql.includes("INSERT INTO core_master_audit")){localAudit.push(params);return {rows:[],rowCount:1};}
    return {rows:[],rowCount:1};
  });
  const result=await service.updateComponent(owner,"component-one",{
    name_on_payslip:"Basic pay",amount_per_month:"1600.00",max_amount_per_month:"1800.00",
    counts_for_overtime_rate:true,tax_exemption_section:"80c",show_on_payslip:false,is_active:false,taxable:null,
  },"");
  assert.equal(result.name_on_payslip,"Basic pay");
  assert.equal(result.amount_per_month,"1600.00");
  assert.equal(result.max_amount_per_month,"1800.00");
  assert.equal(result.counts_for_overtime_rate,true);
  assert.equal(result.tax_exemption_section,"80c");
  assert.equal(result.show_on_payslip,false);
  assert.equal(result.is_active,false);
  const update=statements.find((statement)=>statement.sql.includes("UPDATE core_pay_components SET"))!;
  assert.equal(update.params[0],tenantId);
  assert.equal(update.params[1],"component-one");
  assert.match(update.sql,/name_on_payslip=\$3/);
  assert.match(update.sql,/amount_per_month=\$4/);
  assert.match(update.sql,/max_amount_per_month=\$5/);
  assert.match(update.sql,/counts_for_overtime_rate=\$6/);
  assert.match(update.sql,/tax_exemption_section=\$7/);
  assert.match(update.sql,/show_on_payslip=\$8/);
  assert.match(update.sql,/is_active=\$9/);
  assert.match(update.sql,/taxable=\$10/);
  assert.equal(localAudit.length,1);
  assert.equal(audit.length,1);
});

test("new pay-component controls are inserted with safe default visibility and activity",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>= [];
  const {service}=makeService(async(sql,params)=>{
    statements.push({sql,params});
    if(sql.includes("information_schema.columns"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("INSERT INTO core_pay_components"))return {rows:[{
      id:"component-new",code:"travel_allowance",name:"Travel allowance",
      max_amount_per_month:"1800.00",counts_for_overtime_rate:false,tax_exemption_section:"none",
      show_on_payslip:true,is_active:true,
    }],rowCount:1};
    if(sql.includes("INSERT INTO core_master_audit"))return {rows:[],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await service.createComponent(owner,{
    code:"travel_allowance",name:"Travel allowance",component_type:"earning",calculation_basis:"fixed_amount",
    max_amount_per_month:"1800.00",counts_for_overtime_rate:false,tax_exemption_section:"none",
  },"");
  const insert=statements.find((statement)=>statement.sql.includes("INSERT INTO core_pay_components"))!;
  assert.match(insert.sql,/max_amount_per_month/);
  assert.match(insert.sql,/tax_exemption_section,show_on_payslip,is_active,percentage,created_by,updated_by/);
  assert.equal(insert.params.length,25);
  assert.equal(insert.params[9],"1800.00");
  assert.equal(insert.params[16],false);
  assert.equal(insert.params[20],"none");
  assert.equal(insert.params[21],true);
  assert.equal(insert.params[22],true);
  assert.equal(result.show_on_payslip,true);
  assert.equal(result.is_active,true);
});

test("a percentage is required for percent-of-gross components of every type and refused for others",()=>{
  for(const component_type of ["earning","deduction","employer_contribution","reimbursement"]){
    const base={code:"percent_part",name:"Percent part",component_type,calculation_basis:"percent_of_gross"};
    assert.equal(payComponentCreateSchema.safeParse({...base,percentage:"12.5"}).success,true);
    for(const percentage of [undefined,null,"","0","100.01","-5","1.23456"])
      assert.equal(payComponentCreateSchema.safeParse({...base,percentage}).success,false,String(percentage));
  }
  assert.equal(payComponentCreateSchema.safeParse({
    code:"flat",name:"Flat part",component_type:"earning",calculation_basis:"fixed_amount",percentage:"12",
  }).success,false);
});

test("editing a component keeps its percentage in step with how it is calculated",async()=>{
  let before:Record<string,unknown>={id:"c1",calculation_basis:"percent_of_gross",percentage:"12.0000"};
  let update:{sql:string;params:unknown[]}|undefined;
  const {service}=makeService(async(sql,params)=>{
    if(sql.includes("information_schema.columns"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("SELECT * FROM core_pay_components"))return {rows:[before],rowCount:1};
    if(sql.includes("UPDATE core_pay_components SET")){update={sql,params};return {rows:[before],rowCount:1};}
    return {rows:[],rowCount:1};
  });
  await service.updateComponent(owner,"c1",{calculation_basis:"fixed_amount"},"");
  assert.match(update!.sql,/percentage=\$4/);
  assert.equal(update!.params[3],null);
  await assert.rejects(()=>service.updateComponent(owner,"c1",{percentage:null},""),/Enter the percentage/);
  before={id:"c1",calculation_basis:"fixed_amount",percentage:null};
  await assert.rejects(()=>service.updateComponent(owner,"c1",{calculation_basis:"percent_of_gross"},""),/Enter the percentage/);
  await assert.rejects(()=>service.updateComponent(owner,"c1",{percentage:"5"},""),/applies only/);
  await service.updateComponent(owner,"c1",{name:"Renamed"},"");
  assert.doesNotMatch(update!.sql,/percentage=/);
});

test("payroll setup rejects managers before querying tenant data",()=>{
  const {service}=makeService(async()=>{throw new Error("No database access expected");});
  assert.throws(()=>service.groups({...owner,role:"manager"}),ForbiddenException);
});
