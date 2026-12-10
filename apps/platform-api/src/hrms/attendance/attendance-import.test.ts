import assert from "node:assert/strict";
import test from "node:test";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { AttendanceImportService } from "./attendance-import.service.js";
import { masterWorkbook } from "../master-files.js";

const owner={
  id:"owner-one",
  tenantId:"10000000-0000-4000-8000-000000000001",
  role:"owner",
  fullName:"Workspace Owner",
};
const headers=["employee_code","work_date","status","check_in_time","check_out_time","note"];
const workbook=(rows:string[][])=>masterWorkbook(headers,rows,"xlsx");

function serviceFor(
  existing:Array<{employee_id:string;work_date:string}> = [],
  inserted?:string[],
) {
  const statements:string[]=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string)=>{
        statements.push(sql);
        if(sql.includes("FROM core_employees")){
          return {rows:[{id:"employee-one",employee_code:"EMP-1",full_name:"Manta Singh"}]};
        }
        if(sql.includes("FROM attendance_records")&&!sql.includes("INSERT")){
          return {rows:existing};
        }
        if(sql.includes("SELECT timezone FROM core_work_settings")){
          return {rows:[{timezone:"Asia/Kolkata"}]};
        }
        if(sql.includes("INSERT INTO attendance_records")){
          inserted?.push(sql);
          return {rows:[],rowCount:1};
        }
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const audits:string[]=[];
  const auditParameters:unknown[][]=[];
  const parentDb={
    query:async(sql:string,params:unknown[]=[] )=>{
      audits.push(sql);
      auditParameters.push(params);
      return {rows:[],rowCount:1};
    },
  } as unknown as PlatformDatabase;
  return {service:new AttendanceImportService(tenantDb,parentDb),audits,auditParameters,statements};
}

test("attendance spreadsheet preview accepts a valid single-month file without writing",async()=>{
  const {service,statements}=serviceFor();
  const result=await service.preview(owner,await workbook([
    ["EMP-1","2026-03-26","present","09:00","18:00",""],
  ]),"attendance.xlsx");
  assert.equal(result.valid,true);
  assert.equal(result.month,"2026-03");
  assert.equal(result.rows[0]?.employee_name,"Manta Singh");
  const employeeLookup=statements.find((sql)=>sql.includes("FROM core_employees"));
  assert.ok(employeeLookup);
  assert.doesNotMatch(employeeLookup,/archived_at/);
});

test("attendance spreadsheet preview rejects multiple months and existing records",async()=>{
  const {service}=serviceFor([{employee_id:"employee-one",work_date:"2026-03-26"}]);
  const result=await service.preview(owner,await workbook([
    ["EMP-1","2026-03-26","present","09:00","18:00",""],
    ["EMP-1","2026-04-01","present","09:00","18:00",""],
  ]),"attendance.xlsx");
  assert.equal(result.valid,false);
  assert.ok(result.rows.every((row)=>row.errors.some((error)=>error.includes("one calendar month"))));
  assert.ok(result.rows[0]?.errors.some((error)=>error.includes("already exists")));
});

test("attendance spreadsheet commit writes all validated rows and records an audit event",async()=>{
  const inserted:string[]=[];
  const {service,audits,auditParameters}=serviceFor([],inserted);
  const result=await service.commit(owner,await workbook([
    ["EMP-1","2026-03-26","present","22:00","06:00","Night shift"],
  ]),"attendance.xlsx","");
  assert.deepEqual(result,{imported:1,month:"2026-03",from:"2026-03-26",to:"2026-03-26"});
  assert.equal(inserted.length,1);
  assert.match(inserted[0]!,/interval '1 day'/);
  assert.equal(audits.length,1);
  assert.match(audits[0]!,/VALUES\(\$1,\$2::uuid/);
  assert.match(audits[0]!,/attendance_import',\$3::text,\$4::jsonb/);
  assert.deepEqual(auditParameters[0]?.slice(0,3),[owner.id,owner.tenantId,owner.tenantId]);
});
