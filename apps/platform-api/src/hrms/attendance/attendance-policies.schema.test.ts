import assert from "node:assert/strict";
import test from "node:test";
import {
  attendancePolicyInputSchema,
  overtimePolicyInputSchema,
} from "./attendance-policies.schema.js";

test("attendance policy requires coherent work-hour thresholds and supports group scopes", () => {
  const result = attendancePolicyInputSchema.safeParse({
    code: "OFFICE-STAFF",
    name: "Office staff",
    employee_types: ["full_time"],
    grade_ids: [],
    location_ids: [],
    half_day_hours: 4,
    full_day_hours: 8,
    late_marks_to_half_day: 3,
    late_mark_period_days: 30,
    early_exit_grace_minutes: 15,
    early_exit_marks_to_half_day: 3,
    absent_below_hours: 3,
    missed_punch_action: "absent",
  });
  assert.equal(result.success,true);
  assert.equal(attendancePolicyInputSchema.safeParse({
    code: "INVALID-HOURS",
    name: "Invalid hours",
    half_day_hours: 8,
    full_day_hours: 8,
    late_marks_to_half_day: 3,
    late_mark_period_days: 30,
    early_exit_grace_minutes: 15,
    early_exit_marks_to_half_day: 3,
    absent_below_hours: null,
    missed_punch_action: "review",
  }).success,false);
});

test("overtime policy cannot be enabled without all rate multipliers", () => {
  assert.equal(overtimePolicyInputSchema.safeParse({
    code: "OT-STAFF",
    name: "Staff overtime",
    employee_types: [],
    grade_ids: [],
    location_ids: [],
    enabled: true,
    weekday_multiplier: 1.5,
    weekend_multiplier: null,
    holiday_multiplier: 2,
    maximum_hours_per_month: 40,
    approval_required: true,
  }).success,false);
  assert.equal(overtimePolicyInputSchema.safeParse({
    code: "OT-STAFF",
    name: "Staff overtime",
    employee_types: [],
    grade_ids: [],
    location_ids: [],
    enabled: false,
    weekday_multiplier: null,
    weekend_multiplier: null,
    holiday_multiplier: null,
    maximum_hours_per_month: null,
    approval_required: true,
  }).success,true);
});
