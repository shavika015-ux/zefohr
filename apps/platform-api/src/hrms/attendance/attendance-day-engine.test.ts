import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMissedPunchPolicy,
  calculateWorkedHours,
  deriveAttendanceDay,
  getAttendanceMarkThresholds,
  isEarlyDeparture,
  isLateArrival,
} from "./attendance-day-engine.js";

const base = {
  scheduled: true,
  shiftConfigured: true,
  holiday: false,
  weeklyOff: false,
  approvedOnDuty: false,
  approvedWorkFromHome: false,
  halfDayHours: 4,
  fullDayHours: 8,
  absentBelowHours: 2,
  late: false,
  overtimeHours: 0,
} as const;

test("attendance day engine derives payable and LOP fractions from hours", () => {
  assert.deepEqual(deriveAttendanceDay({ ...base, manualStatus: "present", workedHours: 8 }), {
    day_status: "present", payable_days: 1, lop_days: 0, overtime_hours: 0,
  });
  assert.deepEqual(deriveAttendanceDay({ ...base, manualStatus: "present", workedHours: 5 }), {
    day_status: "half_day", payable_days: 0.5, lop_days: 0.5, overtime_hours: 0,
  });
  assert.deepEqual(deriveAttendanceDay({ ...base, manualStatus: "present", workedHours: 3 }), {
    day_status: "absent", payable_days: 0, lop_days: 1, overtime_hours: 0,
  });
  assert.deepEqual(deriveAttendanceDay({ ...base, manualStatus: "present", workedHours: 1 }), {
    day_status: "absent", payable_days: 0, lop_days: 1, overtime_hours: 0,
  });
});

test("configured three-hour absence and half-day thresholds classify short days", () => {
  const configured = { ...base, halfDayHours: 3, absentBelowHours: 3 };
  assert.equal(deriveAttendanceDay({
    ...configured, manualStatus: "present", workedHours: 2.99,
  }).day_status, "absent");
  assert.equal(deriveAttendanceDay({
    ...configured, manualStatus: "present", workedHours: 3,
  }).day_status, "half_day");
  assert.equal(deriveAttendanceDay({
    ...configured, manualStatus: "present", workedHours: 7.99,
  }).day_status, "half_day");
  assert.equal(deriveAttendanceDay({
    ...configured, manualStatus: "present", workedHours: 8,
  }).day_status, "present");
  assert.equal(deriveAttendanceDay({
    ...configured, manualStatus: "present", workedHours: 8, markThresholdHalfDay: true,
  }).day_status, "half_day");
});

test("the configured missed-punch action marks incomplete punch records absent", () => {
  assert.deepEqual(applyMissedPunchPolicy("present", true, false, "absent"), {
    status: "absent", forced_absent: true,
  });
  assert.deepEqual(applyMissedPunchPolicy("present", true, false, "review"), {
    status: "present", forced_absent: false,
  });
  assert.deepEqual(applyMissedPunchPolicy("present", true, true, "absent"), {
    status: "present", forced_absent: false,
  });
});

test("the third qualifying late or early-exit mark alone triggers that day's half-day", () => {
  const events = [
    { work_date: "2026-10-31", late: true, early_exit: false },
    { work_date: "2026-11-01", late: true, early_exit: false },
    { work_date: "2026-11-15", late: false, early_exit: true },
    { work_date: "2026-11-30", late: true, early_exit: true },
  ];
  assert.deepEqual(getAttendanceMarkThresholds(events, "2026-11-30", 30, 3, 2), {
    late_today: true,
    early_exit_today: true,
    late_marks_in_period: 2,
    early_exit_marks_in_period: 2,
    late_threshold_triggered: false,
    early_exit_threshold_triggered: true,
  });
  assert.equal(getAttendanceMarkThresholds([
    ...events,
    { work_date: "2026-11-20", late: true, early_exit: false },
  ], "2026-11-30", 30, 3, 0).late_threshold_triggered, true);
  assert.equal(getAttendanceMarkThresholds([
    { work_date: "2026-11-05", late: true, early_exit: false },
    { work_date: "2026-11-10", late: true, early_exit: false },
    { work_date: "2026-11-20", late: true, early_exit: false },
    { work_date: "2026-12-01", late: true, early_exit: false },
  ], "2026-12-01", 30, 3, 0).late_threshold_triggered, false);
  assert.equal(getAttendanceMarkThresholds([
    ...events,
    { work_date: "2026-11-20", late: true, early_exit: false },
  ], "2026-11-30", 30, 3, 0).early_exit_threshold_triggered, false);
});

test("approved leave, on-duty, work-from-home, holidays, and weekly offs are classified", () => {
  assert.equal(deriveAttendanceDay({ ...base, leaveCode: "lop" }).lop_days, 1);
  assert.equal(deriveAttendanceDay({ ...base, leaveCode: "casual_leave" }).payable_days, 1);
  assert.equal(deriveAttendanceDay({ ...base, approvedOnDuty: true }).day_status, "on_duty");
  assert.equal(deriveAttendanceDay({ ...base, approvedWorkFromHome: true }).day_status, "work_from_home");
  assert.equal(deriveAttendanceDay({ ...base, holiday: true }).day_status, "holiday");
  assert.equal(deriveAttendanceDay({ ...base, weeklyOff: true }).day_status, "weekly_off");
});

test("unconfigured workdays are blocked from monthly close; overtime is capped per day", () => {
  assert.equal(deriveAttendanceDay({ ...base, shiftConfigured: false }).day_status, "unconfigured");
  assert.equal(deriveAttendanceDay({
    ...base, manualStatus: "present", workedHours: 8, overtimeHours: 30,
  }).overtime_hours, 24);
});

test("duration and late arrival use elapsed time and the tenant timezone", () => {
  assert.equal(calculateWorkedHours(
    "2026-11-30T03:30:00.000Z", "2026-11-30T12:30:00.000Z", 60,
  ), 8);
  assert.equal(isLateArrival("2026-11-30T03:45:00.000Z", "09:00", 10, "Asia/Kolkata"), true);
  assert.equal(isLateArrival("2026-11-30T03:10:00.000Z", "09:00", 10, "Asia/Kolkata"), false);
  assert.equal(isEarlyDeparture(
    "2026-11-30T12:14:00.000Z", "09:00", "18:00", 15, "Asia/Kolkata",
  ), true);
  assert.equal(isEarlyDeparture(
    "2026-11-30T12:15:00.000Z", "09:00", "18:00", 15, "Asia/Kolkata",
  ), false);
  assert.equal(isEarlyDeparture(
    "2026-11-30T23:10:00.000Z", "21:00", "06:00", 15, "Asia/Kolkata",
  ), true);
});
