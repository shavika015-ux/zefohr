import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException, ConflictException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import {
  leaveCalendarSchema,
  leaveSelfRequestSchema,
} from "./leave.schema.js";
import { LeaveWorkflowService } from "./leave-workflow.service.js";

const tenantId="10000000-0000-4000-8000-000000000001";
const employeeId="20000000-0000-4000-8000-000000000001";
const requestId="40000000-0000-4000-8000-000000000001";
const employee={id:employeeId,full_name:"Jordan Lee",employee_code:"E-101"};
const employeeUser={id:"employee-one",tenantId,role:"employee",email:"jordan@example.com",fullName:"Jordan Lee"};
const managerUser={id:"manager-one",tenantId,role:"manager",email:"manager@example.com",fullName:"Manager One"};
const ownerUser={id:"owner-one",tenantId,role:"owner",email:"owner@example.com",fullName:"Workspace Owner"};

function createService(
  handler:(sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>,
) {
  const tenantDb={
    withTenantTransaction:(work:(client:{query:(sql:string,params?:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>})=>Promise<unknown>)=>
      work({query:(sql:string,params:unknown[]=[])=>(handler(sql,params))}),
  } as unknown as TenantDbService;
  const auditCalls:unknown[][]=[];
  const parentDb={query:async(sql:string,params:unknown[]=[])=>{auditCalls.push([sql,...params]);return {rows:[],rowCount:1};}} as unknown as PlatformDatabase;
  return {service:new LeaveWorkflowService(tenantDb,parentDb),auditCalls};
}

test("self-service contracts never accept a client-selected employee",()=>{
  const request=leaveSelfRequestSchema.safeParse({
    employee_id:employeeId,leave_type:"annual",starts_on:"2026-12-01",
    ends_on:"2026-12-02",reason:"Annual leave",
  });
  assert.equal(request.success,false);
  assert.equal(leaveSelfRequestSchema.safeParse({
    leave_type:"annual",starts_on:"2026-12-01",ends_on:"2026-12-02",reason:"Annual leave",
  }).success,true);
  assert.equal(leaveCalendarSchema.safeParse({from:"2026-12-01",to:"2027-01-10"}).success,true);
  assert.equal(leaveCalendarSchema.safeParse({from:"2026-01-01",to:"2026-05-01"}).success,false);
});

test("employee leave requests resolve the profile by login email and write history",async()=>{
  const statements:string[]=[];
  const {service,auditCalls}=createService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[employee],rowCount:1};
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"UTC"}],rowCount:1};
    if(sql.includes("SELECT 1 FROM core_leave_types"))return {rows:[{exists:true}],rowCount:1};
    if(sql.includes("SELECT 1 FROM leave_requests"))return {rows:[],rowCount:0};
    if(sql.includes("INSERT INTO leave_requests"))return {rows:[{id:requestId,employee_id:employeeId,status:"pending"}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await service.createMyRequest(employeeUser,{
    leave_type:"annual",starts_on:"2099-05-01",ends_on:"2099-05-02",reason:"Planned time off",
  },"127.0.0.1");
  assert.equal(result.id,requestId);
  assert.ok(statements.some(sql=>sql.includes("lower(work_email)=lower($2)")));
  assert.ok(statements.some(sql=>sql.includes("pg_advisory_xact_lock")));
  assert.ok(statements.some(sql=>sql.includes("INSERT INTO core_leave_request_events")));
  assert.ok(statements.every(sql=>!sql.includes("employee_id=$2")||sql.includes("tenant_id=$1")));
  assert.equal(auditCalls.length,1);
});

test("employees see only their configured leave balances and own approved usage",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const {service}=createService(async(sql,params=[])=>{
    statements.push({sql,params});
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[employee],rowCount:1};
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"UTC"}],rowCount:1};
    if(sql.includes("to_regclass('public.core_leave_type_scopes')"))return {rows:[{ready:false}],rowCount:1};
    if(sql.includes("FROM core_leave_types t"))return {rows:[{
      id:"leave-type-one",code:"annual",name:"Annual leave",accrual_mode:"monthly",
      accrual_amount:"1.5",prorate_partial_periods:false,accrual_start_on:"2026-01-01",
      opening_balance:"2",adjustments:"1",used_days:"3",
    }],rowCount:1};
    return {rows:[],rowCount:0};
  });
  const result=await service.myBalances(employeeUser);
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].code,"annual");
  assert.equal(result.items[0].configured,true);
  assert.equal(typeof result.items[0].available_days,"number");
  const balanceQuery=statements.find(({sql})=>sql.includes("FROM core_leave_types t"))!;
  assert.equal(balanceQuery.params[0],tenantId);
  assert.equal(balanceQuery.params[1],employeeId);
  assert.ok(balanceQuery.sql.includes("b.employee_id=$2"));
  assert.ok(balanceQuery.sql.includes("l.employee_id=$2"));
});

test("overlapping self-service leave requests are rejected before insertion",async()=>{
  const statements:string[]=[];
  const {service}=createService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[employee],rowCount:1};
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"UTC"}],rowCount:1};
    if(sql.includes("SELECT 1 FROM core_leave_types"))return {rows:[{exists:true}],rowCount:1};
    if(sql.includes("SELECT 1 FROM leave_requests"))return {rows:[{exists:true}],rowCount:1};
    return {rows:[],rowCount:0};
  });
  await assert.rejects(()=>service.createMyRequest(employeeUser,{
    leave_type:"annual",starts_on:"2099-05-01",ends_on:"2099-05-02",reason:"Overlap",
  },""),ConflictException);
  assert.equal(statements.some(sql=>sql.includes("INSERT INTO leave_requests")),false);
});

test("managers can review only pending requests from their reporting tree",async()=>{
  const statements:string[]=[];
  const {service}=createService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT l.id,l.employee_id,l.status"))return {rows:[{
      id:requestId,employee_id:"30000000-0000-4000-8000-000000000001",
      status:"pending",leave_type:"annual",starts_on:"2099-05-01",ends_on:"2099-05-02",
    }],rowCount:1};
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[{...employee,id:"30000000-0000-4000-8000-000000000099"}],rowCount:1};
    if(sql.includes("SELECT 1 FROM team"))return {rows:[{exists:true}],rowCount:1};
    if(sql.includes("UPDATE leave_requests"))return {rows:[{id:requestId,status:"approved",employee_id:"30000000-0000-4000-8000-000000000001"}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  await service.reviewRequest(managerUser,requestId,{status:"approved"},"");
  assert.ok(statements.some(sql=>sql.includes("WITH RECURSIVE team")));
  assert.ok(statements.some(sql=>sql.includes("INSERT INTO core_leave_request_events")));
});

test("managers cannot approve requests outside their reporting tree",async()=>{
  const statements:string[]=[];
  const {service}=createService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT l.id,l.employee_id,l.status"))return {rows:[{
      id:requestId,employee_id:"30000000-0000-4000-8000-000000000001",status:"pending",
    }],rowCount:1};
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[employee],rowCount:1};
    if(sql.includes("SELECT 1 FROM team"))return {rows:[],rowCount:0};
    return {rows:[],rowCount:0};
  });
  await assert.rejects(()=>service.reviewRequest(managerUser,requestId,{status:"approved"},""),ForbiddenException);
  assert.equal(statements.some(sql=>sql.includes("UPDATE leave_requests")),false);
});

test("employees can cancel their own pending requests but not approved leave",async()=>{
  let requestStatus="pending";
  const statements:string[]=[];
  const {service}=createService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"UTC"}],rowCount:1};
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[employee],rowCount:1};
    if(sql.includes("SELECT id,employee_id,status,starts_on"))return {rows:[{
      id:requestId,employee_id:employeeId,status:requestStatus,starts_on:"2099-05-01",
    }],rowCount:1};
    if(sql.includes("UPDATE leave_requests"))return {rows:[{id:requestId,status:"cancelled",decision_note:"Changed plans"}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  await service.cancelRequest(employeeUser,requestId,{reason:"Changed plans"},"");
  assert.ok(statements.some(sql=>sql.includes("INSERT INTO core_leave_request_events")));
  requestStatus="approved";
  statements.length=0;
  await assert.rejects(()=>service.cancelRequest(employeeUser,requestId,{},""),ForbiddenException);
  assert.equal(statements.some(sql=>sql.includes("UPDATE leave_requests")),false);
});

test("owners cannot approve their own leave request",async()=>{
  const {service}=createService(async(sql)=>{
    if(sql.includes("SELECT l.id,l.employee_id,l.status"))return {rows:[{
      id:requestId,employee_id:employeeId,status:"pending",
    }],rowCount:1};
    if(sql.includes("SELECT id FROM core_employees"))return {rows:[{id:employeeId}],rowCount:1};
    return {rows:[],rowCount:0};
  });
  await assert.rejects(()=>service.reviewRequest(ownerUser,requestId,{status:"approved"},""),ForbiddenException);
});

test("manager calendars scope requests to the linked manager and reporting tree",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const {service}=createService(async(sql,params=[])=>{
    statements.push({sql,params});
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"UTC"}],rowCount:1};
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {rows:[{...employee,id:"30000000-0000-4000-8000-000000000099"}],rowCount:1};
    return {rows:[],rowCount:0};
  });
  const result=await service.calendar(managerUser,{from:"2099-05-01",to:"2099-05-31"});
  assert.deepEqual(result.items,[]);
  const query=statements.find(({sql})=>sql.includes("WITH RECURSIVE team"));
  assert.ok(query);
  assert.equal(query.params[0],tenantId);
  assert.ok(query.sql.includes("l.tenant_id=$1"));
  assert.match(query.sql,/l\.created_at/);
});

test("HR may cancel upcoming approved leave, but not leave that has started",async()=>{
  let startsOn="2099-05-01";
  let status="approved";
  const statements:string[]=[];
  const {service}=createService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"UTC"}],rowCount:1};
    if(sql.includes("SELECT id,employee_id,status,starts_on"))return {rows:[{
      id:requestId,employee_id:employeeId,status,starts_on:startsOn,
    }],rowCount:1};
    if(sql.includes("UPDATE leave_requests"))return {rows:[{id:requestId,status:"cancelled",decision_note:"Business change"}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  await service.cancelRequest(ownerUser,requestId,{reason:"Business change"},"");
  assert.ok(statements.some(sql=>sql.includes("INSERT INTO core_leave_request_events")));
  startsOn="2000-01-01";status="approved";statements.length=0;
  await assert.rejects(()=>service.cancelRequest(ownerUser,requestId,{},""),ConflictException);
  assert.equal(statements.some(sql=>sql.includes("UPDATE leave_requests")),false);
});

