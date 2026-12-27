import assert from "node:assert/strict";
import test from "node:test";
import type { PlatformDatabase } from "../../database/platform-database.js";
import type { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import { AttendanceProcessingService } from "./attendance-processing.service.js";
import {
  attendanceEmployeeRequestSchema,
  attendancePeriodSchema,
  attendanceProcessRangeSchema,
  attendanceProcessedListSchema,
} from "./attendance-processing.schema.js";

test("attendance request contracts require hours only for comp-off and overtime", () => {
  const base = { work_date: "2026-11-30", reason: "For the scheduled workday" };
  assert.equal(attendanceEmployeeRequestSchema.safeParse({
    ...base, request_type: "on_duty",
  }).success, true);
  assert.equal(attendanceEmployeeRequestSchema.safeParse({
    ...base, request_type: "work_from_home", hours: 4,
  }).success, false);
  assert.equal(attendanceEmployeeRequestSchema.safeParse({
    ...base, request_type: "comp_off",
  }).success, false);
  assert.equal(attendanceEmployeeRequestSchema.safeParse({
    ...base, request_type: "overtime", hours: 2.5,
  }).success, true);
  assert.equal(attendanceEmployeeRequestSchema.safeParse({
    ...base, request_type: "overtime", hours: 25,
  }).success, false);
});

test("attendance review queues exclude requests submitted by the reviewing user",async()=>{
  const user={
    id:"owner-user",tenantId:"10000000-0000-4000-8000-000000000001",role:"owner",fullName:"Owner",
  } as CoreUser;
  const queries:Array<{sql:string;params:unknown[]}>=[];
  const tenantDb={
    withTenantTransaction:async(work:(client:unknown)=>Promise<unknown>)=>work({
      query:async(sql:string,params:unknown[]=[])=>{
        queries.push({sql,params});
        if(sql.includes("to_regclass('public.core_attendance_requests')"))return {rows:[{ready:true}],rowCount:1};
        return {rows:[],rowCount:0};
      },
    }),
  } as unknown as TenantDbService;
  const parentDb={query:async()=>({rows:[],rowCount:1})} as unknown as PlatformDatabase;
  const service=new AttendanceProcessingService(tenantDb,parentDb);

  await service.requests(user,{status:"pending",limit:100});

  const listQuery=queries.find(query=>query.sql.includes("FROM core_attendance_requests r"))!;
  assert.match(listQuery.sql,/r\.submitted_by IS NULL OR r\.submitted_by<>\$4/);
  assert.equal(listQuery.params[3],user.id);
});

test("monthly attendance period accepts only a valid YYYY-MM month", () => {
  assert.equal(attendancePeriodSchema.safeParse({ period: "2026-11" }).success, true);
  assert.equal(attendancePeriodSchema.safeParse({ period: "2026-13" }).success, false);
  assert.equal(attendancePeriodSchema.safeParse({ period: "11/2026" }).success, false);
});

test("attendance processing accepts inclusive ranges up to 31 days", () => {
  assert.equal(attendanceProcessRangeSchema.safeParse({
    from_date: "2026-12-01",
    to_date: "2026-12-31",
  }).success, true);
  assert.equal(attendanceProcessRangeSchema.safeParse({
    from_date: "2026-12-31",
    to_date: "2026-12-01",
  }).success, false);
  assert.equal(attendanceProcessRangeSchema.safeParse({
    from_date: "2026-12-01",
    to_date: "2027-01-01",
  }).success, false);
  assert.equal(attendanceProcessedListSchema.safeParse({
    from_date: "2026-12-01",
    to_date: "2026-12-31",
    limit: "5000",
  }).success, true);
});

test("processing a date range recalculates each day in one tenant transaction", async () => {
  const queries: string[] = [];
  let transactions = 0;
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) => {
      transactions += 1;
      return work({
        query: async (sql: string) => {
          queries.push(sql);
          if (sql.includes("to_regclass('public.core_attendance_requests')")) {
            return { rows: [{ ready: true }], rowCount: 1 };
          }
          if (sql.includes("to_regclass('public.core_attendance_policy_masters')")) {
            return { rows: [{ ready: false }], rowCount: 1 };
          }
          if (sql.includes("FROM core_work_settings")) {
            return { rows: [{
              timezone: "Asia/Kolkata",
              working_days: [true, true, true, true, true, false, false],
              starts_at: "09:00",
              ends_at: "18:00",
              break_minutes: 60,
              grace_minutes: 10,
              half_day_hours: 3,
              full_day_hours: 8,
              absent_below_hours: null,
              late_marks_to_half_day: 3,
              late_mark_period_days: 30,
              early_exit_grace_minutes: 0,
              early_exit_marks_to_half_day: 0,
              missed_punch_action: "review",
            }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      });
    },
  } as unknown as TenantDbService;
  const auditQueries: string[] = [];
  const parentDb = {
    query: async (sql: string) => {
      auditQueries.push(sql);
      return { rows: [], rowCount: 1 };
    },
  } as unknown as PlatformDatabase;
  const service = new AttendanceProcessingService(tenantDb, parentDb);
  const owner = {
    id: "owner-one",
    tenantId: "10000000-0000-4000-8000-000000000001",
    role: "owner",
    fullName: "Workspace Owner",
  } as CoreUser;

  const result = await service.processRange(owner, {
    from_date: "2026-12-01",
    to_date: "2026-12-02",
  }, "");

  assert.equal(transactions, 1);
  assert.deepEqual(result.days.map((day) => day.work_date), ["2026-12-01", "2026-12-02"]);
  assert.equal(result.summary.processed, 0);
  assert.equal(auditQueries.length, 1);
  assert.ok(!queries.some((sql) => sql.includes("e.archived_at")));
});

test("employees read only their own week, with rosters, weekly offs, holidays and leave applied", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let week = { start: "", end: "" };
  const offset = (days: number) =>
    new Date(Date.parse(`${week.start}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) => work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        const rows = (items: unknown[]) => ({ rows: items, rowCount: items.length });
        if (sql.includes("FROM core_employees e")) return rows([{ id: "employee-one", location_id: "location-one" }]);
        if (sql.includes("FROM core_work_settings")) return rows([{
          timezone: "Asia/Kolkata", working_days: [true, true, true, true, true, false, false],
          starts_at: "09:00:00", ends_at: "18:00:00",
        }]);
        if (sql.includes("FROM core_shifts")) return rows([
          { id: "general", name: "General", starts_at: "09:00:00", ends_at: "18:00:00", shift_type: "fixed", rotation_cycle_weeks: null, working_days: [true, true, true, true, true, false, false], is_default: true },
          { id: "late", name: "Late", starts_at: "14:00:00", ends_at: "22:00:00", shift_type: "fixed", rotation_cycle_weeks: null, working_days: [true, true, true, true, true, true, false], is_default: false },
        ]);
        if (sql.includes("FROM core_shift_rosters")) {
          week = { start: String(params[2]), end: String(params[3]) };
          return rows([{ employee_id: "employee-one", shift_ids: ["late"], starts_on: offset(5), ends_on: null }]);
        }
        if (sql.includes("FROM core_holidays")) return rows([{ holiday_date: offset(2), name: "Founders Day" }]);
        if (sql.includes("FROM leave_requests")) return rows([{ starts_on: offset(3), ends_on: offset(3) }]);
        return rows([]);
      },
    }),
  } as unknown as TenantDbService;
  const service = new AttendanceProcessingService(tenantDb, {} as PlatformDatabase);
  const user = {
    id: "user-one", tenantId: "10000000-0000-4000-8000-000000000001", role: "employee",
    fullName: "Employee", email: "employee@example.test",
  } as CoreUser;

  const result = await service.mySchedule(user);

  assert.equal(new Date(`${week.start}T00:00:00Z`).getUTCDay(), 0);
  assert.equal(result.days.length, 7);
  assert.ok(result.days.some((day) => day.date === result.today));
  assert.deepEqual(result.days.map((day) => day.type),
    ["weekly_off", "working", "holiday", "leave", "working", "working", "working"]);
  assert.deepEqual(result.days.map((day) => day.shift_name),
    ["General", "General", "General", "General", "General", "Late", "Late"]);
  assert.equal(result.days[2]!.holiday_name, "Founders Day");
  const personal = queries.filter(({ sql }) => /FROM (core_shift_rosters|leave_requests)/.test(sql));
  assert.equal(personal.length, 2);
  assert.ok(personal.every(({ params }) => params[1] === "employee-one"));
  await assert.rejects(service.mySchedule({ ...user, role: "payroll_admin" } as CoreUser), /not available/);
});
