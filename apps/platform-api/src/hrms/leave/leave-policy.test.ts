import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { LeavePolicyService, calculateAccruedLeaveDays } from "./leave-policy.service.js";
import { leaveTypeCreateSchema, leaveTypeUpdateSchema } from "./leave.schema.js";

const tenantId = "10000000-0000-4000-8000-000000000001";
const leaveTypeId = "50000000-0000-4000-8000-000000000001";
const hrUser = {id:"hr-one",tenantId,role:"hr_admin",fullName:"HR User"};

function makeService(query:(sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>) {
  const tenantDb = {
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>
      work({query:(sql:string,params:unknown[] = [])=>query(sql,params)}),
  } as unknown as TenantDbService;
  const parentDb = {query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  return new LeavePolicyService(tenantDb,parentDb);
}

test("accrual math supports completed and prorated monthly and annual intervals",()=>{
  assert.equal(calculateAccruedLeaveDays("2026-01-15","2026-03-15","monthly",2,false),4);
  assert.equal(calculateAccruedLeaveDays("2026-01-15","2026-01-15","monthly",2,true),0);
  assert.equal(calculateAccruedLeaveDays("2025-03-01","2026-03-01","annual",12,false),12);
  assert.equal(calculateAccruedLeaveDays("2026-03-01","2026-09-01","annual",12,true),6.05);
  assert.equal(calculateAccruedLeaveDays("2024-01-01","2025-01-01","manual",0,false),0);
  assert.equal(calculateAccruedLeaveDays("2024-01-01","2025-01-01","none",0,false),0);
});

test("leave types support manual and non-accruing policies without invented rates",()=>{
  const base={
    code:"lop",name:"Loss of Pay",description:null,accrual_mode:"none",
    accrual_amount:0,prorate_partial_periods:false,carry_forward_limit:null,
    carry_forward_expiry_months:null,encashment_timing:"never",encashment_limit:null,
    encashment_basis:null,
  };
  assert.equal(leaveTypeCreateSchema.safeParse(base).success,true);
  assert.equal(leaveTypeCreateSchema.safeParse({...base,accrual_mode:"manual"}).success,true);
  assert.equal(leaveTypeCreateSchema.safeParse({...base,accrual_mode:"monthly"}).success,false);
  assert.equal(leaveTypeUpdateSchema.safeParse({accrual_mode:"annual"}).success,false);
  assert.equal(leaveTypeUpdateSchema.safeParse({accrual_mode:"none"}).success,true);
});

test("employee-specific leave type lists enforce employment, grade, and location assignments",async()=>{
  const employeeId="60000000-0000-4000-8000-000000000001";
  const gradeId="70000000-0000-4000-8000-000000000001";
  const locationId="80000000-0000-4000-8000-000000000001";
  const service=makeService(async(sql)=>{
    if(sql.includes("to_regclass('public.core_leave_type_scopes')"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("FROM core_leave_type_scopes")||sql.includes("FROM core_leave_types t")){
      return {rows:[
        {id:"leave-a",code:"cl",name:"Casual Leave",employee_types:["full_time"],grade_ids:[gradeId],location_ids:[locationId]},
        {id:"leave-b",code:"ml",name:"Maternity Leave",employee_types:["intern"],grade_ids:[],location_ids:[]},
      ],rowCount:2};
    }
    if(sql.includes("FROM core_employees e"))return {rows:[{
      employment_type:"full_time",grade_id:gradeId,location_id:locationId,
    }],rowCount:1};
    return {rows:[],rowCount:0};
  });
  const result=await service.listTypes(hrUser,employeeId);
  assert.deepEqual(result.items.map(item=>item.code),["cl"]);
  assert.equal(result.scope_schema_ready,true);
});

test("leave balance views stay tenant-scoped and calculate running balances",async()=>{
  const queries:Array<{sql:string;params:unknown[]}> = [];
  const service = makeService(async(sql,params)=>{
    queries.push({sql,params});
    if (sql.includes("FROM core_leave_types WHERE tenant_id=$1 AND id=$2")) {
      return {rows:[{
        id:leaveTypeId,code:"annual_leave",name:"Annual leave",accrual_mode:"monthly",
        accrual_amount:"1.00",prorate_partial_periods:false,archived_at:null,
      }],rowCount:1};
    }
    if (sql.includes("SELECT timezone FROM core_work_settings")) return {rows:[{timezone:"UTC"}],rowCount:1};
    return {rows:[{
      employee_id:"20000000-0000-4000-8000-000000000001",
      employee_code:"E-1",full_name:"Jordan Lee",department_name:"People",
      accrual_start_on:"2099-01-01",opening_balance:"10.00",adjustments:"2.00",used_days:"3.00",
    }],rowCount:1};
  });
  const result = await service.balances(hrUser,{leave_type_id:leaveTypeId});
  assert.equal(result.items[0].available_days,9);
  assert.equal(result.items[0].accrued_days,0);
  assert.equal(queries.length,4);
  assert.ok(queries.filter(({sql})=>/FROM core_|JOIN core_/.test(sql))
    .every(({sql,params}) => sql.includes("tenant_id=$1") && params[0]===tenantId));
  assert.match(queries[3].sql,/generate_series/);
  assert.match(queries[3].sql,/status='approved'/);
  assert.match(queries[3].sql,/core_holidays/);
});

test("leave policy updates explicitly type the optional accrual amount",async()=>{
  let updateSql = "";
  const service = makeService(async(sql)=>{
    if(sql.includes("to_regclass('public.core_leave_type_scopes')")) {
      return {rows:[{ready:false}],rowCount:1};
    }
    if(sql.startsWith("SELECT * FROM core_leave_types")) {
      return {rows:[{
        id:leaveTypeId,code:"cl",name:"Casual Leave",accrual_mode:"annual",accrual_amount:"12.00",
        prorate_partial_periods:false,carry_forward_limit:null,carry_forward_expiry_months:null,
        encashment_timing:"year_end",encashment_limit:"6.00",encashment_basis:null,archived_at:null,
      }],rowCount:1};
    }
    if(sql.startsWith("UPDATE core_leave_types SET name=COALESCE")) {
      updateSql = sql;
      return {rows:[{id:leaveTypeId,code:"cl",name:"Casual Leave"}],rowCount:1};
    }
    return {rows:[],rowCount:1};
  });
  await service.updateType(hrUser,leaveTypeId,{accrual_mode:"annual",accrual_amount:12},"127.0.0.1");
  assert.match(updateSql,/\$7::numeric IS NULL/);
  assert.match(updateSql,/COALESCE\(\$7::numeric,accrual_amount\)/);
});

test("only HR administrators and workspace owners can configure leave policies",()=>{
  const service = makeService(async()=>{ throw new Error("DB should not be reached"); });
  assert.throws(
    () => service.listTypes({...hrUser,role:"manager"}),
    ForbiddenException,
  );
});

