import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import { shiftRosterSchema,weeklyOffPolicySchema,workHolidayCalendarSchema,workSettingsSchema,workShiftSchema } from "./attendance.schema.js";
import { WorkScheduleService } from "./work-schedule.service.js";

const owner = {
  id: "owner-one",
  tenantId: "10000000-0000-4000-8000-000000000001",
  role: "owner",
  fullName: "Workspace Owner",
};
const settings = {
  timezone: "Asia/Kolkata",
  working_days: [true, true, true, true, true, false, false],
  starts_at: "09:00",
  ends_at: "18:00",
  break_minutes: 60,
  grace_minutes: 10,
  half_day_hours: 4,
  full_day_hours: 8,
};

test("work schedule validation requires usable days, times and attendance thresholds", () => {
  assert.equal(workSettingsSchema.safeParse(settings).success, true);
  assert.equal(workSettingsSchema.safeParse({ ...settings, working_days: Array(7).fill(false) }).success, false);
  assert.equal(workSettingsSchema.safeParse({ ...settings, timezone: "Mars/Base" }).success, false);
  assert.equal(workSettingsSchema.safeParse({ ...settings, ends_at: "09:00" }).success, false);
  assert.equal(workSettingsSchema.safeParse({ ...settings, half_day_hours: 8 }).success, false);
  assert.equal(workSettingsSchema.safeParse({ ...settings, overtime_enabled: true }).success, false);
  assert.equal(workSettingsSchema.safeParse({
    ...settings, overtime_enabled: true, overtime_weekday_multiplier: 1.5,
    overtime_weekend_multiplier: 2, overtime_holiday_multiplier: 2,
  }).success, true);
  assert.equal(workSettingsSchema.safeParse({ ...settings, comp_off_enabled: true }).success, false);
  assert.equal(workSettingsSchema.safeParse({
    ...settings, comp_off_enabled: true, comp_off_minimum_hours: 4,
    comp_off_expiry_days: 90,
  }).success, true);
  assert.equal(workShiftSchema.safeParse({
    name: "Day", starts_at: "09:00", ends_at: "18:00",
    working_days: settings.working_days, break_minutes: 60, grace_minutes: 10,
  }).success, true);
  assert.equal(workShiftSchema.safeParse({
    name: "Night", starts_at: "18:00", ends_at: "06:00",
    shift_type: "night",
    working_days: settings.working_days, break_minutes: 30, grace_minutes: 10,
  }).success, true);
  assert.equal(workShiftSchema.safeParse({
    name: "Rotational", starts_at: "22:00", ends_at: "06:00",
    shift_type: "rotational", rotation_cycle_weeks: 4,
    working_days: settings.working_days, break_minutes: 30, grace_minutes: 10,
  }).success, true);
  assert.equal(workShiftSchema.safeParse({
    name: "Rotational", starts_at: "22:00", ends_at: "06:00",
    shift_type: "rotational",
    working_days: settings.working_days, break_minutes: 30, grace_minutes: 10,
  }).success, false);
});

test("work schedule defaults are returned without writing and remain tenant-scoped", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string, params: unknown[] = []) => {
          queries.push({ sql, params });
          return { rows: [], rowCount: 0 };
        },
      }),
  } as unknown as TenantDbService;
  const service = new WorkScheduleService(tenantDb, {} as PlatformDatabase);
  const result = await service.get(owner);
  assert.equal(result.settings_configured, false);
  assert.deepEqual(result.settings.working_days, settings.working_days);
  assert.deepEqual(result.holidays, []);
  assert.deepEqual(result.shifts, []);
  assert.equal(queries.length, 6);
  const tenantQueries=queries.filter(({sql})=>sql.includes("FROM core_"));
  assert.equal(tenantQueries.length,4);
  assert.ok(tenantQueries.every(({ sql, params }) =>
    sql.includes("tenant_id=$1") && params[0] === owner.tenantId,
  ));
});

test("holiday calendar input requires unique assigned locations and bounded optional limits",()=>{
  const input={
    code:"DELHI-2026",name:"Delhi 2026",calendar_year:2026,optional_holiday_limit:3,
    location_ids:["20000000-0000-4000-8000-000000000001"],status:"active",
  };
  assert.equal(workHolidayCalendarSchema.safeParse(input).success,true);
  assert.equal(workHolidayCalendarSchema.safeParse({...input,location_ids:[...input.location_ids,...input.location_ids]}).success,false);
  assert.equal(workHolidayCalendarSchema.safeParse({...input,optional_holiday_limit:31}).success,false);
});

test("holiday calendar changes and their audit event commit in one tenant transaction",async()=>{
  const statements:{sql:string;params:unknown[]}[]=[];
  const calendarId="30000000-0000-4000-8000-000000000001";
  const locationId="20000000-0000-4000-8000-000000000001";
  const tenantDb={withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
    query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
      statements.push({sql,params});
      if(sql.includes("to_regclass('public.core_holiday_calendars')"))return {rows:[{ready:true}],rowCount:1};
      if(sql.includes("FROM core_locations"))return {rows:[{id:locationId}],rowCount:1};
      if(sql.includes("INSERT INTO core_holiday_calendars"))return {rows:[{
        id:calendarId,code:"DELHI-2026",name:"Delhi 2026",calendar_year:2026,
        optional_holiday_limit:3,status:"active",
      }],rowCount:1};
      return {rows:[],rowCount:1};
    },
  })} as unknown as TenantDbService;
  const service=new WorkScheduleService(tenantDb,{} as PlatformDatabase);
  const result=await service.createCalendar(owner,workHolidayCalendarSchema.parse({
    code:"delhi-2026",name:"Delhi 2026",calendar_year:2026,optional_holiday_limit:3,
    location_ids:[locationId],status:"active",
  }));
  assert.equal(result.id,calendarId);
  assert.deepEqual(result.location_ids,[locationId]);
  const auditIndex=statements.findIndex(item=>item.sql.includes("INSERT INTO core_master_audit"));
  const insertIndex=statements.findIndex(item=>item.sql.includes("INSERT INTO core_holiday_calendars"));
  const assignIndex=statements.findIndex(item=>item.sql.includes("INSERT INTO core_holiday_calendar_locations"));
  assert.ok(insertIndex>=0&&assignIndex>insertIndex&&auditIndex>assignIndex);
  assert.ok(statements.filter(item=>!item.sql.includes("to_regclass")).every(item=>item.params[0]===owner.tenantId));
});

test("published holiday templates copy into an independent tenant calendar with an audit event",async()=>{
  const tenantStatements:{sql:string;params:unknown[]}[]=[];
  const platformStatements:string[]=[];
  const calendarId="60000000-0000-4000-8000-000000000006";
  const locationId="20000000-0000-4000-8000-000000000001";
  const templateId="70000000-0000-4000-8000-000000000007";
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
        tenantStatements.push({sql,params});
        if(sql.includes("to_regclass('public.core_holiday_calendars')"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("information_schema.columns"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("FROM core_locations"))return {rows:[{id:locationId,state:"Delhi"}],rowCount:1};
        if(sql.includes("FROM core_holiday_calendars c"))return {rows:[],rowCount:0};
        if(sql.includes("FROM core_holidays"))return {rows:[],rowCount:0};
        if(sql.startsWith("INSERT INTO core_holiday_calendars"))return {rows:[{
          id:calendarId,code:"TPL-2027-12345678",name:"Delhi company calendar",calendar_year:2027,
          optional_holiday_limit:1,status:"active",source_template_id:templateId,source_template_version:2,
          source_template_name:"Delhi official holidays",
        }],rowCount:1};
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const parentDb={
    query:async(sql:string)=>{
      platformStatements.push(sql);
      if(sql.includes("FROM platform_holiday_templates t"))return {rows:[{
        id:templateId,state_id:"80000000-0000-4000-8000-000000000008",state_name:"Delhi",state_code:"DL",
        calendar_year:2027,version:2,name:"Delhi official holidays",optional_holiday_limit:1,
        status:"published",state_status:"active",country_status:"active",
      }],rowCount:1};
      if(sql.includes("FROM platform_holiday_template_dates"))return {rows:[{
        holiday_date:"2027-01-26",name:"Republic Day",kind:"public",
      }],rowCount:1};
      return {rows:[],rowCount:0};
    },
  } as unknown as PlatformDatabase;
  const service=new WorkScheduleService(tenantDb,parentDb);
  const copied=await service.copyPublishedHolidayTemplate(owner,templateId,{
    name:"Delhi company calendar",location_ids:[locationId],
  });
  assert.equal(copied.id,calendarId);
  assert.equal(copied.copied_holidays,1);
  assert.ok(tenantStatements.some(({sql})=>sql.includes("INSERT INTO core_holidays")));
  const auditIndex=tenantStatements.findIndex(({sql})=>sql.includes("INSERT INTO core_master_audit"));
  const holidayIndex=tenantStatements.findIndex(({sql})=>sql.includes("INSERT INTO core_holidays"));
  assert.ok(auditIndex>holidayIndex);
  assert.ok(platformStatements.every((sql)=>!/(INSERT|UPDATE|DELETE)/i.test(sql)));
});

test("company administrators can edit a copied calendar holiday for all assigned locations",async()=>{
  const statements:{sql:string;params:unknown[]}[]=[];
  const holidayId="90000000-0000-4000-8000-000000000009";
  const calendarId="80000000-0000-4000-8000-000000000008";
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[]):Promise<{rows:Record<string,unknown>[];rowCount:number}>=>{
        statements.push({sql,params});
        if(sql.startsWith("SELECT * FROM core_holidays"))return {rows:[{
          id:holidayId,holiday_date:"2027-01-26",name:"Republic Day",kind:"public",location_id:null,
          calendar_id:calendarId,archived_at:null,
        }],rowCount:1};
        if(sql.includes("to_regclass('public.core_holiday_calendars')"))return {rows:[{ready:true}],rowCount:1};
        if(sql.includes("FROM core_holiday_calendars"))return {rows:[{id:calendarId,calendar_year:2027}],rowCount:1};
        if(sql.startsWith("UPDATE core_holidays"))return {rows:[{
          id:holidayId,holiday_date:"2027-01-27",name:"Republic Day observed",kind:"public",
          location_id:null,calendar_id:calendarId,archived_at:null,
        }],rowCount:1};
        return {rows:[],rowCount:1};
      },
    }),
  } as unknown as TenantDbService;
  const service=new WorkScheduleService(tenantDb,{} as PlatformDatabase);
  const result=await service.updateHoliday(owner,holidayId,{
    holiday_date:"2027-01-27",name:"Republic Day observed",kind:"public",
    location_id:null,calendar_id:calendarId,
  });
  assert.equal(result.name,"Republic Day observed");
  const update=statements.find(({sql})=>sql.startsWith("UPDATE core_holidays"));
  assert.equal(update?.params[5],null);
  assert.equal(update?.params[6],calendarId);
  assert.ok(statements.some(({sql})=>sql.includes("INSERT INTO core_master_audit")));
});

test("the first tenant shift becomes default under a tenant-scoped lock", async () => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string, params: unknown[] = []) => {
          statements.push({ sql, params });
          if (sql.includes("SELECT 1 FROM core_shifts")) return { rows: [], rowCount: 0 };
          if (sql.startsWith("INSERT INTO core_shifts")) {
            return { rows: [{ id: "shift-one", is_default: params[9] }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
  } as unknown as TenantDbService;
  const audits: string[] = [];
  const parentDb = {
    query: async (sql: string) => { audits.push(sql); return { rows: [], rowCount: 1 }; },
  } as unknown as PlatformDatabase;
  const service = new WorkScheduleService(tenantDb, parentDb);
  const result = await service.createShift(owner, {
    name: "General", starts_at: "09:00", ends_at: "18:00",
    shift_type: "general", rotation_cycle_weeks: null,
    working_days: settings.working_days, break_minutes: 60, grace_minutes: 10,half_day_hours:4,is_default: false,
  }, "");
  assert.equal(result.is_default, true);
  assert.match(statements[0].sql, /pg_advisory_xact_lock/);
  assert.deepEqual(statements[0].params, [`${owner.tenantId}:core-shifts`]);
  assert.equal(statements[2].params[0], owner.tenantId);
  assert.equal(audits.length, 1);
});

test("weekly-off and roster inputs require valid tenant assignments and date ranges",()=>{
  const locationId="20000000-0000-4000-8000-000000000001";
  const employeeId="30000000-0000-4000-8000-000000000001";
  const shiftId="40000000-0000-4000-8000-000000000001";
  assert.equal(weeklyOffPolicySchema.safeParse({
    code:"DELHI-5DAY",name:"Delhi 5 day",working_days:settings.working_days,location_ids:[locationId],
  }).success,true);
  assert.equal(weeklyOffPolicySchema.safeParse({
    code:"DELHI-5DAY",name:"Delhi 5 day",working_days:settings.working_days,location_ids:[],
  }).success,false);
  assert.equal(shiftRosterSchema.safeParse({
    employee_id:employeeId,shift_ids:[shiftId],starts_on:"2026-01-01",ends_on:"2026-12-31",
  }).success,true);
  assert.equal(shiftRosterSchema.safeParse({
    employee_id:employeeId,shift_ids:[],starts_on:"2026-01-01",ends_on:"2025-12-31",
  }).success,false);
});

test("a default shift cannot be archived unless another can take its place", async () => {
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) =>
      work({
        query: async (sql: string) => {
          if (sql.includes("SELECT is_default FROM core_shifts")) {
            return { rows: [{ is_default: true }], rowCount: 1 };
          }
          if (sql.includes("SELECT id FROM core_shifts")) return { rows: [], rowCount: 0 };
          return { rows: [], rowCount: 0 };
        },
      }),
  } as unknown as TenantDbService;
  const service = new WorkScheduleService(tenantDb, {} as PlatformDatabase);
  await assert.rejects(() => service.archiveShift(owner, "shift-one", ""), ConflictException);
});

test("employees cannot read or modify work schedule settings", async () => {
  const tenantDb = {
    withTenantTransaction: async () => { throw new Error("DB should not be reached"); },
  } as unknown as TenantDbService;
  const service = new WorkScheduleService(tenantDb, {} as PlatformDatabase);
  await assert.rejects(() => service.get({ ...owner, role: "employee" }), ForbiddenException);
});
