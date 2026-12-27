import assert from "node:assert/strict";
import test from "node:test";
import {
  approvalWorkflowInputSchema,
  referenceMasterRecordSchema,
  referenceMasterQuerySchema,
} from "./reference-masters.schema.js";
import { ReferenceMastersService } from "./reference-masters.service.js";
import { ForbiddenException } from "@nestjs/common";

test("reference master inputs normalize codes and validate their parent identifiers",()=>{
  const country=referenceMasterRecordSchema.parse({
    kind:"countries",code:"in",name:"India",
  });
  assert.equal(country.code,"IN");
  assert.equal(country.status,"active");

  assert.equal(referenceMasterRecordSchema.safeParse({
    kind:"states",code:"MH",name:"Maharashtra",country_id:"not-a-uuid",
  }).success,false);
  assert.equal(referenceMasterRecordSchema.safeParse({
    kind:"cities",code:"PUNE",name:"Pune",state_id:"not-a-uuid",pincode_prefix:"411",
  }).success,false);
  const locationCode=referenceMasterRecordSchema.parse({
    kind:"location_codes",code:"loc-0007",name:"LOC-0007",
  });
  assert.equal(locationCode.code,"LOC-0007");
});

test("reference master list queries are bounded and reject unknown parameters",()=>{
  assert.deepEqual(referenceMasterQuerySchema.parse({page:"2",page_size:"100"}),{
    page:2,page_size:100,search:"",status:"all",
  });
  assert.equal(referenceMasterQuerySchema.safeParse({page_size:"1000"}).success,false);
  assert.equal(referenceMasterQuerySchema.safeParse({unexpected:"value"}).success,false);
});

test("Payroll Admin can use the existing bank catalogue without gaining other HR masters",async()=>{
  const statements:string[]=[];
  const db={
    withTenantTransaction:async(work:(client:{query:(sql:string,values?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql:string)=>{
        statements.push(sql);
        if(sql.includes("AS ready"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("count(*)"))return {rows:[{total:0}],rowCount:1};
        return {rows:[],rowCount:0};
      }}),
  } as never;
  const service=new ReferenceMastersService(db);
  const payrollAdmin={id:"payroll-user",tenantId:"tenant-one",role:"payroll_admin",permissionCodes:["hrms.payroll.setup"]} as never;
  const result=await service.list(payrollAdmin,"banks",{page:"1",page_size:"25",status:"all"});
  assert.equal((result as {total:number}).total,0);
  assert.ok(statements.some(sql=>sql.includes("core_hr_banks")));
  await assert.rejects(()=>service.list(payrollAdmin,"countries",{page:"1",page_size:"25",status:"all"}),ForbiddenException);
});

test("location-code seeding creates 100 audited codes and is idempotent",async()=>{
  const codes=new Map<string,{id:string;code:string;name:string;status:string}>();
  let auditCount=0;
  const db={
    withTenantTransaction:async(work:(client:{query:(sql:string,values?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql:string,values:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount?:number}>=>{
        if(sql.includes("AS ready"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("pg_advisory_xact_lock"))return {rows:[],rowCount:1};
        if(sql.includes("SELECT code,true AS in_master")){
          return {rows:[...codes.values()].map(row=>({code:row.code,in_master:true})),rowCount:codes.size};
        }
        if(sql.includes("INSERT INTO core_hr_location_codes")){
          const code=String(values[1]);const row={id:code,code,name:code,status:"active"};
          codes.set(code,row);return {rows:[row],rowCount:1};
        }
        if(sql.includes("INSERT INTO core_master_audit"))auditCount++;
        return {rows:[],rowCount:1};
      }}),
  } as never;
  const service=new ReferenceMastersService(db);
  const admin={id:"hr-user",tenantId:"tenant-one",role:"hr_admin",permissionCodes:["hrms.masters.create"]} as never;
  assert.deepEqual(await service.seedLocationCodes(admin),{created:100,matched:0,total:100});
  assert.equal(auditCount,100);
  assert.equal(codes.get("LOC-0001")?.code,"LOC-0001");
  assert.equal(codes.get("LOC-0100")?.code,"LOC-0100");
  assert.deepEqual(await service.seedLocationCodes(admin),{created:0,matched:100,total:100});
  assert.equal(auditCount,100);
});

test("India geography seeding adds missing cities and parent records once per tenant",async()=>{
  type GeoRow={id:string;code:string;name:string;status:string;parentId?:string;district?:string|null};
  const records:{countries:GeoRow[];states:GeoRow[];cities:GeoRow[]}={countries:[],states:[],cities:[]};
  let auditCount=0;
  let nextId=1;
  const db={
    withTenantTransaction:async(work:(client:{query:(sql:string,values?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:async(sql:string,values:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount?:number}>=>{
        if(sql.includes("AS ready"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("pg_advisory_xact_lock"))return {rows:[],rowCount:1};
        if(sql.includes("SELECT id,status FROM core_hr_countries")){
          return {rows:records.countries.filter(row=>row.code===values[1]||row.name.toLowerCase()===String(values[2]).toLowerCase()),rowCount:1};
        }
        if(sql.includes("SELECT id,status FROM core_hr_states")){
          return {rows:records.states.filter(row=>row.parentId===values[1]&&(row.code===values[2]||row.name.toLowerCase()===String(values[3]).toLowerCase())),rowCount:1};
        }
        if(sql.includes("SELECT id,status FROM core_hr_cities")){
          return {rows:records.cities.filter(row=>row.parentId===values[1]&&(row.code===values[2]||row.name.toLowerCase()===String(values[3]).toLowerCase())),rowCount:1};
        }
        if(sql.includes("INSERT INTO core_hr_countries")){
          assert.ok(sql.includes("VALUES($1,$2,$3,'active')"));
          const row={id:`geo-${nextId++}`,code:String(values[1]),name:String(values[2]),status:"active"};
          records.countries.push(row);return {rows:[row],rowCount:1};
        }
        if(sql.includes("INSERT INTO core_hr_states")){
          assert.ok(sql.includes("VALUES($1,$2,$3,$4,'active')"));
          const row={id:`geo-${nextId++}`,parentId:String(values[1]),code:String(values[2]),name:String(values[3]),status:"active"};
          records.states.push(row);return {rows:[row],rowCount:1};
        }
        if(sql.includes("INSERT INTO core_hr_cities")){
          assert.ok(sql.includes("VALUES($1,$2,$3,$4,$5,'active')"));
          const row={id:`geo-${nextId++}`,parentId:String(values[1]),code:String(values[2]),name:String(values[3]),district:String(values[4]),status:"active"};
          records.cities.push(row);return {rows:[row],rowCount:1};
        }
        if(sql.includes("INSERT INTO core_master_audit"))auditCount++;
        return {rows:[],rowCount:1};
      }}),
  } as never;
  const service=new ReferenceMastersService(db);
  const admin={id:"hr-user",tenantId:"tenant-one",role:"hr_admin",permissionCodes:["hrms.masters.create"]} as never;
  assert.deepEqual(await service.seedIndiaGeography(admin),{
    created:{countries:1,states:3,cities:4},matched:{countries:0,states:0,cities:0},totalCreated:8,totalMatched:0,
  });
  assert.deepEqual(records.cities.map(city=>city.name),["Delhi","Gurgaon","Noida","Faridabad"]);
  assert.equal(auditCount,8);
  assert.deepEqual(await service.seedIndiaGeography(admin),{
    created:{countries:0,states:0,cities:0},matched:{countries:1,states:3,cities:4},totalCreated:0,totalMatched:8,
  });
  assert.equal(auditCount,8);
});

test("approval workflow definitions require consecutive steps and named role or user approvers",()=>{
  const base={
    code:"LEAVE_DEFAULT",name:"Leave approval",module_code:"leave",status:"draft",
    steps:[{step:1,approver_type:"reporting_manager",condition_field:"always"}],
  };
  const parsed=approvalWorkflowInputSchema.parse(base);
  assert.equal(parsed.allow_delegation,false);
  assert.equal(parsed.steps[0]?.step,1);
  const reply=approvalWorkflowInputSchema.parse({...base,steps:[{...base.steps[0],remind_daily:true,auto_approve_no_reply:false}]}).steps[0];
  assert.equal(reply?.remind_daily,true);
  assert.equal(reply?.auto_approve_no_reply,false);

  assert.equal(approvalWorkflowInputSchema.safeParse({
    ...base,steps:[{step:2,approver_type:"reporting_manager",condition_field:"always"}],
  }).success,false);
  assert.equal(approvalWorkflowInputSchema.safeParse({
    ...base,steps:[{step:1,approver_type:"role",condition_field:"always"}],
  }).success,false);
});
