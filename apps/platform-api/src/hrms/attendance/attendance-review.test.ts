import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import {
  attendanceCorrectionDecisionSchema,
  attendanceCorrectionSchema,
  attendanceMyHolidaysSchema,
  attendancePunchSchema,
  attendanceSubmissionDecisionSchema,
} from "./attendance.schema.js";
import { AttendanceReviewService } from "./attendance-review.service.js";
import {
  deriveAttendanceStatusFromMinutes,
  formatWorkedHours,
  summarizePunchEvents,
} from "./punch-session-utils.js";
import { processMissedPunchOutsForTenant } from "./missed-punch-job.js";

const tenantId = "10000000-0000-4000-8000-000000000001";
const employeeId = "20000000-0000-4000-8000-000000000001";
const managerId = "20000000-0000-4000-8000-000000000002";
const correctionId = "30000000-0000-4000-8000-000000000001";
const employee = {
  id:"employee-user",tenantId,role:"employee",email:"employee@example.test",fullName:"Employee",
};
const manager = {
  id:"manager-user",tenantId,role:"manager",email:"manager@example.test",fullName:"Manager",
  permissionCodes:["hrms.attendance.view"],
};
const hrAdmin = {
  id:"hr-admin-user",tenantId,role:"hr_admin",email:"hr-admin@example.test",fullName:"HR Admin",
  permissionCodes:["hrms.attendance.view","hrms.attendance.manage"],
};

function makeService(query: (sql:string,params:unknown[])=>Promise<{rows:Record<string,unknown>[];rowCount?:number}>) {
  const tenantDb = {
    withTenantTransaction: async (work:(client:unknown)=>Promise<unknown>) =>
      work({query: (sql:string,params:unknown[] = [])=>query(sql,params)}),
  } as unknown as TenantDbService;
  const parentDb = {query: async () => ({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  return new AttendanceReviewService(tenantDb,parentDb);
}

test("attendance correction contracts reject inconsistent punches and client-supplied employee IDs",()=>{
  assert.equal(attendanceCorrectionSchema.safeParse({
    work_date:"2026-11-17",status:"absent",check_in_at:"2026-11-17T09:00:00Z",reason:"Forgot to punch",
  }).success,false);
  assert.equal(attendanceCorrectionSchema.safeParse({
    work_date:"2026-11-17",status:"present",check_out_at:"2026-11-17T18:00:00Z",reason:"Missing check-in",
  }).success,false);
  assert.equal(attendanceCorrectionSchema.safeParse({
    work_date:"2026-11-17",status:"present",reason:"Missed punch",employee_id:employeeId,
  }).success,false);
  assert.equal(attendanceCorrectionDecisionSchema.safeParse({status:"pending"}).success,false);
});

test("employee holiday and punch contracts accept only bounded dates and in/out actions",()=>{
  assert.equal(attendanceMyHolidaysSchema.safeParse({from:"2026-11-01",to:"2027-01-01"}).success,true);
  assert.equal(attendanceMyHolidaysSchema.safeParse({from:"2026-11-01",to:"2027-06-01"}).success,false);
  assert.equal(attendancePunchSchema.safeParse({action:"in"}).success,true);
  assert.equal(attendancePunchSchema.safeParse({action:"out",employee_id:employeeId}).success,false);
});

test("employee attendance history is linked by login email and tenant-scoped",async()=>{
  const queries:Array<{sql:string;params:unknown[]}> = [];
  const service = makeService(async(sql,params)=>{
    queries.push({sql,params});
    if (sql.includes("SELECT id,full_name,employee_code FROM core_employees")) {
      return {rows:[{id:employeeId,full_name:"Employee",employee_code:"E-1"}],rowCount:1};
    }
    if (sql.includes("SELECT timezone FROM core_work_settings")) return {rows:[{timezone:"Asia/Kolkata"}],rowCount:1};
    if (sql.includes("to_regclass('public.attendance_punch_events')")) return {rows:[{ready:true}],rowCount:1};
    return {rows:[],rowCount:0};
  });
  const result = await service.myAttendance(employee,25);
  assert.equal(result.employee.id,employeeId);
  assert.equal(result.timezone,"Asia/Kolkata");
  const tenantScoped = queries.filter((entry) => !entry.sql.includes("to_regclass"));
  assert.equal(tenantScoped.length,5);
  for (const {sql,params} of tenantScoped) {
    assert.ok(sql.includes("tenant_id=$1"));
    assert.equal(params[0],tenantId);
  }
});

test("employee holiday list uses only the linked employee's location and tenant",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const service=makeService(async(sql,params)=>{
    queries.push({sql,params});
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {
      rows:[{id:employeeId,full_name:"Employee",employee_code:"E-1"}],rowCount:1,
    };
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"Asia/Kolkata"}],rowCount:1};
    return {rows:[{id:"holiday-1",holiday_date:"2026-12-25",name:"Christmas Day"}],rowCount:1};
  });
  const result=await service.myHolidays(employee,{from:"2026-12-01",to:"2026-12-31"});
  assert.equal(result.items[0].name,"Christmas Day");
  const list=queries.at(-1)!;
  assert.ok(list.sql.includes("h.tenant_id=$1"));
  assert.ok(list.sql.includes("h.location_id=e.location_id"));
  assert.ok(list.sql.includes("core_holiday_calendar_locations"));
  assert.equal(list.params[1],employeeId);
});

test("self-service punch creates an employee_punch event and blocks double punch-in",async()=>{
  const statements:string[]=[];
  const events:Array<{id:string;punch_type:"in"|"out";punched_at:string;source:string}>=[];
  const service=makeService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {
      rows:[{id:employeeId,full_name:"Employee",employee_code:"E-1"}],rowCount:1,
    };
    if(sql.includes("SELECT timezone,full_day_hours,half_day_hours FROM core_work_settings"))return {
      rows:[{timezone:"Asia/Kolkata",full_day_hours:8,half_day_hours:4}],rowCount:1,
    };
    if(sql.includes("SELECT now() AS now"))return {rows:[{now:"2026-11-17T09:00:00.000Z"}],rowCount:1};
    if(sql.includes("SELECT 1 FROM leave_requests"))return {rows:[],rowCount:0};
    if(sql.includes("to_regclass('public.attendance_punch_events')"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("FROM attendance_records"))return {rows:[],rowCount:0};
    if(sql.includes("FROM attendance_punch_events"))return {rows:events,rowCount:events.length};
    if(sql.includes("INSERT INTO attendance_punch_events")){
      const row={id:"event-1",punch_type:"in" as const,punched_at:"2026-11-17T09:00:00.000Z",source:"employee_punch"};
      events.push(row);
      return {rows:[row],rowCount:1};
    }
    if(sql.includes("INSERT INTO attendance_records"))return {rows:[{
      id:"attendance-one",work_date:"2026-11-17",status:"present",
      check_in_at:"2026-11-17T09:00:00.000Z",check_out_at:null,capture_method:"employee_punch",
      worked_minutes:0,approval_status:"working",approval_comment:null,missed_punch_out:false,
    }],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await service.punch(employee,{action:"in",location:{label:"Noida Office"}},"");
  assert.equal(result.punch_state,"working");
  assert.equal(result.approval_status,"working");
  assert.equal(result.work_date,"2026-11-17");
  assert.ok(statements.some((sql)=>sql.includes("ensure_attendance_month_open")));
  assert.ok(statements.some((sql)=>sql.includes("INSERT INTO attendance_punch_events")));
  await assert.rejects(()=>service.punch(employee,{action:"in"},""),ConflictException);
});

test("self-service punch-out sums multiple sessions, derives status, auto-submits, and notifies manager",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const events:Array<{id:string;punch_type:"in"|"out";punched_at:string;source:string}>=[
    {id:"e-1",punch_type:"in",punched_at:"2026-11-17T03:30:00.000Z",source:"employee_punch"},
    {id:"e-2",punch_type:"out",punched_at:"2026-11-17T07:30:00.000Z",source:"employee_punch"},
    {id:"e-3",punch_type:"in",punched_at:"2026-11-17T08:00:00.000Z",source:"employee_punch"},
  ];
  const service=makeService(async(sql,params)=>{
    statements.push({sql,params});
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {
      rows:[{id:employeeId,full_name:"Manan",employee_code:"Emp001"}],rowCount:1,
    };
    if(sql.includes("SELECT timezone,full_day_hours,half_day_hours FROM core_work_settings"))return {
      rows:[{timezone:"Asia/Kolkata",full_day_hours:8,half_day_hours:4}],rowCount:1,
    };
    if(sql.includes("SELECT now() AS now"))return {rows:[{now:"2026-11-17T12:15:00.000Z"}],rowCount:1};
    if(sql.includes("to_regclass('public.attendance_punch_events')"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("to_regclass('public.core_hrms_notifications')"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("FROM attendance_records"))return {rows:[{
      id:"attendance-one",work_date:"2026-11-17",status:"half_day",
      check_in_at:"2026-11-17T03:30:00.000Z",check_out_at:null,capture_method:"employee_punch",
      approval_status:"working",
    }],rowCount:1};
    if(sql.includes("FROM attendance_punch_events"))return {rows:events,rowCount:events.length};
    if(sql.includes("INSERT INTO attendance_punch_events")){
      const row={id:"e-4",punch_type:"out" as const,punched_at:"2026-11-17T12:15:00.000Z",source:"employee_punch"};
      return {rows:[row],rowCount:1};
    }
    if(sql.includes("INSERT INTO attendance_records"))return {rows:[{
      id:"attendance-one",work_date:"2026-11-17",status:"present",
      check_in_at:"2026-11-17T03:30:00.000Z",check_out_at:"2026-11-17T12:15:00.000Z",
      capture_method:"employee_punch",worked_minutes:495,approval_status:"submitted",
      approval_comment:null,submitted_at:"2026-11-17T12:15:00.000Z",missed_punch_out:false,
    }],rowCount:1};
    if(sql.includes("SELECT manager_id FROM core_employees"))return {rows:[{manager_id:managerId}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await service.punch(employee,{action:"out"},"");
  assert.equal(result.worked_minutes,495);
  assert.equal(result.worked_label,"8h 15m");
  assert.equal(result.record.status,"present");
  assert.equal(result.approval_status,"submitted");
  const notify=statements.find((item)=>item.sql.includes("INSERT INTO core_hrms_notifications"));
  assert.ok(notify);
  assert.equal(notify.params[1],managerId);
});

test("punch session helpers format hours and apply configurable thresholds",()=>{
  const summary=summarizePunchEvents([
    {id:"1",punch_type:"in",punched_at:"2026-11-17T04:00:00.000Z"},
    {id:"2",punch_type:"out",punched_at:"2026-11-17T07:30:00.000Z"},
    {id:"3",punch_type:"in",punched_at:"2026-11-17T08:00:00.000Z"},
    {id:"4",punch_type:"out",punched_at:"2026-11-17T09:05:00.000Z"},
  ]);
  assert.equal(summary.completedMinutes,275);
  assert.equal(formatWorkedHours(summary.completedMinutes),"4h 35m");
  assert.equal(deriveAttendanceStatusFromMinutes(480,8,4),"present");
  assert.equal(deriveAttendanceStatusFromMinutes(240,8,4),"half_day");
  assert.equal(deriveAttendanceStatusFromMinutes(239,8,4),"absent");
  assert.equal(deriveAttendanceStatusFromMinutes(360,6,3),"present");
  assert.equal(attendanceSubmissionDecisionSchema.safeParse({status:"approved",comment:"Looks good"}).success,true);
});

test("manager approves submitted attendance, locks it, and notifies employee",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const service=makeService(async(sql,params)=>{
    statements.push({sql,params});
    if(sql.includes("FROM attendance_records"))return {rows:[{
      id:"attendance-one",employee_id:employeeId,work_date:"2026-11-17",
      status:"present",worked_minutes:495,approval_status:"submitted",created_by:"employee-user",
    }],rowCount:1};
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {
      rows:[{id:managerId,full_name:"Manager",employee_code:"M-1"}],rowCount:1,
    };
    if(sql.includes("WITH RECURSIVE team"))return {rows:[{allowed:true}],rowCount:1};
    if(sql.includes("UPDATE attendance_records"))return {rows:[{
      id:"attendance-one",employee_id:employeeId,work_date:"2026-11-17",
      status:"present",worked_minutes:495,approval_status:"approved",approval_comment:"Confirmed",
    }],rowCount:1};
    if(sql.includes("to_regclass('public.core_hrms_notifications')"))return {rows:[{ready:true}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await service.decideSubmission(
    {...manager,permissionCodes:["hrms.attendance.view","hrms.attendance.approve"]},
    "attendance-one",
    {status:"approved",comment:"Confirmed"},
    "",
  );
  assert.equal(result.approval_status,"approved");
  const notify=statements.find((item)=>item.sql.includes("INSERT INTO core_hrms_notifications"));
  assert.ok(notify);
  assert.equal(notify.params[1],employeeId);
});

test("nightly missed punch-out sweep closes open sessions at shift end and notifies employee",async()=>{
  const statements:Array<{sql:string;params:unknown[]}>=[];
  const fakeClient={
    query:async(sql:string,params:unknown[]=[])=>{
      statements.push({sql,params});
      if(sql.includes("to_regclass('public.attendance_punch_events')"))return {rows:[{ready:true}],rowCount:1};
      if(sql.includes("to_regclass('public.core_hrms_notifications')"))return {rows:[{ready:true}],rowCount:1};
      if(sql.includes("SELECT timezone,ends_at::text"))return {
        rows:[{timezone:"Asia/Kolkata",ends_at:"18:00:00",full_day_hours:8,half_day_hours:4}],rowCount:1,
      };
      if(sql.includes("DISTINCT ON (employee_id,work_date)"))return {
        rows:[{employee_id:employeeId,work_date:"2026-11-17",latest_type:"in",latest_punched_at:"2026-11-17T04:00:00.000Z"}],
        rowCount:1,
      };
      if(sql.includes("FROM attendance_records"))return {rows:[],rowCount:0};
      if(sql.includes("FROM attendance_punch_events"))return {
        rows:[
          {id:"e-1",punch_type:"in",punched_at:"2026-11-17T04:00:00.000Z",source:"employee_punch"},
          {id:"e-2",punch_type:"out",punched_at:"2026-11-17T12:30:00.000Z",source:"auto_shift_end"},
        ],
        rowCount:2,
      };
      return {rows:[],rowCount:1};
    },
  };
  const { closedCount } = await processMissedPunchOutsForTenant(
    fakeClient as never,
    tenantId,
    new Date("2026-11-17T18:00:00.000Z"),
  );
  assert.equal(closedCount,1);
  assert.ok(statements.some((item)=>item.sql.includes("'auto_shift_end'")));
  assert.ok(statements.some((item)=>item.sql.includes("'missing_punch_out'")));
  const notify=statements.find((item)=>item.sql.includes("INSERT INTO core_hrms_notifications"));
  assert.ok(notify);
  assert.equal(notify.params[1],employeeId);
});

test("self-service punch refuses to replace a manual attendance entry",async()=>{
  const statements:string[]=[];
  const service=makeService(async(sql)=>{
    statements.push(sql);
    if(sql.includes("SELECT id,full_name,employee_code FROM core_employees"))return {
      rows:[{id:employeeId,full_name:"Employee",employee_code:"E-1"}],rowCount:1,
    };
    if(sql.includes("SELECT timezone,full_day_hours,half_day_hours FROM core_work_settings"))return {
      rows:[{timezone:"Asia/Kolkata",full_day_hours:8,half_day_hours:4}],rowCount:1,
    };
    if(sql.includes("SELECT now() AS now"))return {rows:[{now:"2026-11-17T09:00:00.000Z"}],rowCount:1};
    if(sql.includes("SELECT 1 FROM leave_requests"))return {rows:[],rowCount:0};
    if(sql.includes("to_regclass('public.attendance_punch_events')"))return {rows:[{ready:true}],rowCount:1};
    if(sql.includes("FROM attendance_records"))return {rows:[{
      id:"attendance-one",work_date:"2026-11-17",status:"present",
      check_in_at:null,check_out_at:null,capture_method:"manual",
    }],rowCount:1};
    return {rows:[],rowCount:1};
  });
  await assert.rejects(()=>service.punch(employee,"in",""),ConflictException);
  assert.equal(statements.some((sql)=>sql.includes("INSERT INTO attendance_records")),false);
  assert.equal(statements.some((sql)=>sql.includes("UPDATE attendance_records")),false);
});

test("manager daily summary is limited to the linked reporting tree",async()=>{
  const queries:Array<{sql:string;params:unknown[]}> = [];
  const service = makeService(async(sql,params)=>{
    queries.push({sql,params});
    if (sql.includes("SELECT id,full_name,employee_code FROM core_employees")) {
      return {rows:[{id:managerId,full_name:"Manager",employee_code:"M-1"}],rowCount:1};
    }
    if (sql.includes("SELECT timezone FROM core_work_settings")) return {rows:[{timezone:"Asia/Kolkata"}],rowCount:1};
    return {rows:[{
      employee_id:employeeId,full_name:"Direct report",status:"present",attendance_id:"record-1",
      team_total:1,marked_total:1,present_total:1,absent_total:0,half_day_total:0,on_leave_total:0,
    }],rowCount:1};
  });
  const result = await service.teamAttendance(manager,{work_date:"2026-11-17"});
  assert.equal(result.summary.active_employees,1);
  assert.equal(result.summary.present,1);
  const query = queries.at(-1)!;
  assert.match(query.sql,/WITH RECURSIVE team/);
  assert.match(query.sql,/e\.tenant_id=\$1/);
  assert.doesNotMatch(query.sql,/e\.archived_at/);
  assert.equal(query.params[0],tenantId);
  assert.equal(query.params[1],managerId);
});

test("HR Admin with effective attendance manage permission sees organization-wide attendance",async()=>{
  const queries:Array<{sql:string;params:unknown[]}> = [];
  const service = makeService(async(sql,params)=>{
    queries.push({sql,params});
    if (sql.includes("SELECT timezone FROM core_work_settings")) return {rows:[{timezone:"Asia/Kolkata"}],rowCount:1};
    return {rows:[{
      employee_id:employeeId,full_name:"Employee",status:"present",attendance_id:"record-1",
      team_total:12,marked_total:10,present_total:9,absent_total:1,half_day_total:0,on_leave_total:0,
    }],rowCount:1};
  });

  const result = await service.teamAttendance(hrAdmin,{work_date:"2026-11-17"});
  assert.equal(result.manager.full_name,"All employees");
  assert.equal(result.summary.active_employees,12);
  const query = queries.at(-1)!;
  assert.equal(query.params[0],tenantId);
  assert.equal(query.params[1],null);
  assert.equal(query.params[3],true);
});

test("HR Admin without effective attendance manage permission cannot view organization-wide attendance",async()=>{
  let queried = false;
  const service = makeService(async()=>{
    queried = true;
    return {rows:[],rowCount:0};
  });
  await assert.rejects(
    service.teamAttendance({...hrAdmin,permissionCodes:["hrms.attendance.view"],accessProfileAssigned:true},{work_date:"2026-11-17"}),
    ForbiddenException,
  );
  assert.equal(queried,false);
});

test("attendance correction review queues exclude requests submitted by the reviewer",async()=>{
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const service=makeService(async(sql,params)=>{
    queries.push({sql,params});
    if(sql.includes("SELECT timezone FROM core_work_settings"))return {rows:[{timezone:"Asia/Kolkata"}],rowCount:1};
    return {rows:[],rowCount:0};
  });

  await service.corrections(hrAdmin,{status:"pending",limit:100});

  const listQuery=queries.find(query=>query.sql.includes("FROM attendance_correction_requests r"))!;
  assert.match(listQuery.sql,/r\.submitted_by IS NULL OR r\.submitted_by<>\$4/);
  assert.equal(listQuery.params[3],hrAdmin.id);
});

test("manager cannot approve a correction outside their reporting tree",async()=>{
  const statements:string[] = [];
  const service = makeService(async(sql)=>{
    statements.push(sql);
    if (sql.includes("SELECT employee_id,work_date,requested_status,status")) {
      return {rows:[{
        employee_id:employeeId,work_date:"2026-11-17",requested_status:"present",status:"pending",
        check_in_at:null,check_out_at:null,reason:"Forgot to punch",submitted_by:"employee-user",
      }],rowCount:1};
    }
    if (sql.includes("SELECT id,full_name,employee_code FROM core_employees")) {
      return {rows:[{id:managerId,full_name:"Manager",employee_code:"M-1"}],rowCount:1};
    }
    if (sql.includes("SELECT EXISTS(SELECT 1 FROM team")) return {rows:[{allowed:false}],rowCount:1};
    return {rows:[],rowCount:0};
  });
  await assert.rejects(
    () => service.decideCorrection(manager,correctionId,{status:"approved"},""),
    ForbiddenException,
  );
  assert.ok(statements.some((sql)=>sql.includes("manager_id=$2")));
  assert.equal(statements.some((sql)=>sql.includes("INSERT INTO attendance_records")),false);
  assert.equal(statements.some((sql)=>sql.includes("UPDATE attendance_correction_requests")),false);
});

