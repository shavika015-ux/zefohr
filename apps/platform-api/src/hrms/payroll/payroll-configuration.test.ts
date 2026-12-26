import assert from "node:assert/strict";
import { test } from "node:test";
import { PayrollConfigurationService } from "./payroll-configuration.service.js";
import type { PlatformDatabase } from "../../database/platform-database.js";
import {
  payrollConfigurationMasterSchema, payrollPeriodSchema,
} from "./payroll-configuration.schema.js";

const tenantId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user={id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",tenantId,role:"payroll_admin"} as never;

function configurationMaster(overrides:Record<string,unknown>={}) {
  return {
    master_type:"professional_tax",code:"pt-example",name:"Employer-defined PT rule",description:null,
    state_code:null,regime:null,effective_from:null,effective_to:null,status:"draft",
    wage_ceiling:null,employee_rate:null,employer_rate:null,epf_rate:null,eps_rate:null,
    standard_deduction:null,minimum_service_years:null,calculation_months_divisor:null,
    maximum_amount:null,eligibility_wage_ceiling:null,minimum_bonus_rate:null,maximum_bonus_rate:null,
    annual_limit:null,requires_bank:null,contribution_months:null,slabs:[],...overrides,
  };
}

test("Payroll masters allow draft rules without invented statutory values",()=>{
  const parsed=payrollConfigurationMasterSchema.parse(configurationMaster());
  assert.equal(parsed.status,"draft");
  assert.equal(parsed.employee_rate,null);
  assert.equal(parsed.slabs.length,0);
});

test("active income-tax slabs require a regime, effective date, and non-overlapping ranges",()=>{
  const base=configurationMaster({
    master_type:"income_tax",regime:"old",effective_from:"2026-04-01",status:"active",
    slabs:[
      {range_from:"0",range_to:"300000",fixed_amount:null,rate_percent:"0"},
      {range_from:"300000.01",range_to:null,fixed_amount:null,rate_percent:"5"},
    ],
  });
  assert.equal(payrollConfigurationMasterSchema.safeParse(base).success,true);
  const overlaps={...base,slabs:[
    {range_from:"0",range_to:"300000",fixed_amount:null,rate_percent:"0"},
    {range_from:"300000",range_to:null,fixed_amount:null,rate_percent:"5"},
  ]};
  assert.equal(payrollConfigurationMasterSchema.safeParse(overlaps).success,false);
});

test("pay period dates reject impossible dates and reversed ranges",()=>{
  const base={
    pay_group_id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",period_code:"fy26-04",
    name:"April 2026",period_start:"2026-04-01",period_end:"2026-04-30",
    cutoff_date:"2026-04-25",status:"active",
  };
  assert.equal(payrollPeriodSchema.safeParse(base).success,true);
  assert.equal(payrollPeriodSchema.safeParse({...base,period_start:"2026-02-30"}).success,false);
  assert.equal(payrollPeriodSchema.safeParse({...base,period_start:"2026-05-01"}).success,false);
});

test("pay period creation writes the record and tenant audit in one transaction",async()=>{
  const calls:Array<{sql:string;params:unknown[]}>=[];
  const client={query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
    calls.push({sql,params});
    if(sql.includes("AS ready"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("pg_advisory_xact_lock"))return {rows:[],rowCount:0};
    if(sql.includes("core_master_action_permissions"))return {rows:[],rowCount:0};
    if(sql.includes("FROM core_pay_groups"))return {rows:[{id:"pay-group"}],rowCount:1};
    if(sql.includes("FROM core_payroll_periods"))return {rows:[],rowCount:0};
    if(sql.includes("INSERT INTO core_payroll_periods"))return {
      rows:[{id:"period-1",pay_group_id:"pay-group",period_code:"apr-26",name:"April payroll"}],rowCount:1,
    };
    if(sql.includes("INSERT INTO core_master_audit"))return {rows:[],rowCount:1};
    throw new Error(`Unexpected query in configuration test: ${sql}`);
  }};
  const db={withTenantTransaction:<T>(work:(connection:typeof client)=>Promise<T>)=>work(client)} as never;
  const service=new PayrollConfigurationService(db);
  const result=await service.createPeriod(user,{
    pay_group_id:"pay-group",period_code:"apr-26",name:"April payroll",
    period_start:"2026-04-01",period_end:"2026-04-30",cutoff_date:"2026-04-25",status:"active",
  });
  assert.equal(result.id,"period-1");
  const insert=calls.find(call=>call.sql.includes("INSERT INTO core_payroll_periods"));
  const audit=calls.find(call=>call.sql.includes("INSERT INTO core_master_audit"));
  assert.ok(insert);
  assert.ok(audit);
  assert.equal(insert.params[0],tenantId);
  assert.equal(audit.params[0],tenantId);
});

test("salary labels fall back safely until shared platform options are ready",async()=>{
  const tenantClient={query:async()=>({rows:[{ready:true}],rowCount:1})};
  const db={withTenantTransaction:<T>(work:(connection:typeof tenantClient)=>Promise<T>)=>work(tenantClient)} as never;
  const service=new PayrollConfigurationService(db);
  const result=await service.salaryMasterOptions(user);
  assert.equal(result.systemSettingsReady,false);
  assert.equal(result.items.find(item=>item.code==="earning")?.name,"Earning");
  assert.equal(result.items.some(item=>item.name.includes("₹")),false);
});

test("salary labels use active shared values without dropping supported codes",async()=>{
  const tenantClient={query:async()=>({rows:[{ready:true}],rowCount:1})};
  const db={withTenantTransaction:<T>(work:(connection:typeof tenantClient)=>Promise<T>)=>work(tenantClient)} as never;
  const platform={
    isConfigured:true,
    query:async(sql:string)=>sql.includes("to_regclass")
      ? {rows:[{ready:true}],rowCount:1}
      : {rows:[
        {master_key:"company-setup:payroll:component_type",code:"earning",name:"Pay item",is_active:true},
        {master_key:"company-setup:payroll:component_type",code:"deduction",name:"Inactive label",is_active:false},
      ],rowCount:2},
  } as unknown as PlatformDatabase;
  const result=await new PayrollConfigurationService(db,platform).salaryMasterOptions(user);
  assert.equal(result.systemSettingsReady,true);
  assert.equal(result.items.find(item=>item.code==="earning")?.name,"Pay item");
  assert.equal(result.items.find(item=>item.code==="deduction")?.name,"Deduction");
  assert.equal(result.items.length,11);
});

test("published statutory references are date- and state-filtered and read-only",async()=>{
  const tenantClient={query:async()=>({rows:[{ready:true}],rowCount:1})};
  const db={withTenantTransaction:<T>(work:(connection:typeof tenantClient)=>Promise<T>)=>work(tenantClient)} as never;
  const calls:Array<{sql:string;params:unknown[]}>=[];
  const platform={
    isConfigured:true,
    query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
      calls.push({sql,params});
      return sql.includes("to_regclass")
        ? {rows:[{ready:true}],rowCount:1}
        : {rows:[{id:"published-1",rule_code:"pf",status:"published"}],rowCount:1};
    },
  } as unknown as PlatformDatabase;
  const result=await new PayrollConfigurationService(db,platform)
    .publishedStatutoryRuleSets(user,"2026-04-01","MH");
  assert.equal(result.ready,true);
  assert.equal(result.items[0]?.rule_code,"pf");
  assert.deepEqual(calls[1]?.params,["2026-04-01","MH"]);
  assert.match(calls[1]?.sql??"",/status='published'/);
  assert.match(calls[1]?.sql??"",/effective_from<=\$1::date/);
});
