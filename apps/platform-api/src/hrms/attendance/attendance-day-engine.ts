export type AttendanceDayStatus =
  | "present"
  | "absent"
  | "half_day"
  | "late"
  | "weekly_off"
  | "holiday"
  | "on_leave"
  | "on_duty"
  | "work_from_home"
  | "unconfigured";

export type AttendanceDayInput = {
  scheduled: boolean;
  shiftConfigured: boolean;
  holiday: boolean;
  weeklyOff: boolean;
  leaveCode?: string | null;
  approvedOnDuty: boolean;
  approvedWorkFromHome: boolean;
  manualStatus?: "present" | "absent" | "half_day" | "work_from_home" | "on_leave" | null;
  workedHours?: number | null;
  halfDayHours: number;
  fullDayHours: number;
  absentBelowHours?: number | null;
  markThresholdHalfDay?: boolean;
  late: boolean;
  overtimeHours: number;
};

export type AttendanceDayResult = {
  day_status: AttendanceDayStatus;
  payable_days: number;
  lop_days: number;
  overtime_hours: number;
};

export type AttendanceMarkEvent = {
  work_date: string;
  late: boolean;
  early_exit: boolean;
};

export type AttendanceMarkThresholds = {
  late_today: boolean;
  early_exit_today: boolean;
  late_marks_in_period: number;
  early_exit_marks_in_period: number;
  late_threshold_triggered: boolean;
  early_exit_threshold_triggered: boolean;
};

export type AttendanceRecordStatus = "present" | "absent" | "half_day" | "work_from_home" | "on_leave";

export function applyMissedPunchPolicy(
  status: AttendanceRecordStatus | null,
  hasCheckIn: boolean,
  hasCheckOut: boolean,
  action: "review" | "absent",
) {
  const missingPunch = status != null &&
    ["present", "half_day", "work_from_home"].includes(status) &&
    (!hasCheckIn || !hasCheckOut);
  const forcedAbsent = action === "absent" && missingPunch;
  return {
    status: forcedAbsent ? "absent" as const : status,
    forced_absent: forcedAbsent,
  };
}

const unpaidLeaveCodes = new Set(["lop", "unpaid"]);

function result(
  day_status: AttendanceDayStatus,
  payable_days: number,
  lop_days: number,
  overtimeHours: number,
): AttendanceDayResult {
  return {
    day_status,
    payable_days,
    lop_days,
    overtime_hours: Math.round(overtimeHours * 100) / 100,
  };
}

export function deriveAttendanceDay(input: AttendanceDayInput): AttendanceDayResult {
  const overtimeHours = Math.max(0, Math.min(24, input.overtimeHours));
  const workedStatus = input.manualStatus === "present" ||
    input.manualStatus === "half_day" ||
    input.manualStatus === "work_from_home";

  if ((input.holiday || input.weeklyOff) && workedStatus) {
    return result(input.holiday ? "holiday" : "weekly_off", 1, 0, overtimeHours);
  }

  if (input.leaveCode && !workedStatus) {
    const normalizedCode = input.leaveCode.toLowerCase();
    if (unpaidLeaveCodes.has(normalizedCode)) return result("on_leave", 0, 1, overtimeHours);
    return result("on_leave", 1, 0, overtimeHours);
  }

  if (input.approvedOnDuty) return result("on_duty", 1, 0, overtimeHours);
  if (input.approvedWorkFromHome) return result("work_from_home", 1, 0, overtimeHours);

  if (input.holiday) return result("holiday", 1, 0, overtimeHours);
  if (input.weeklyOff || !input.scheduled) return result("weekly_off", 1, 0, overtimeHours);

  if (!input.shiftConfigured) return result("unconfigured", 0, 0, overtimeHours);

  if (input.manualStatus === "on_leave") {
    return result("unconfigured", 0, 0, overtimeHours);
  }
  if (input.manualStatus === "absent") return result("absent", 0, 1, overtimeHours);
  if (input.manualStatus === "half_day") return result("half_day", 0.5, 0.5, overtimeHours);

  if (input.manualStatus === "present" || input.manualStatus === "work_from_home") {
    const workedHours = input.workedHours;
    if (workedHours != null && input.absentBelowHours != null &&
        workedHours < input.absentBelowHours) {
      return result("absent", 0, 1, overtimeHours);
    }
    if (workedHours != null && workedHours < input.halfDayHours) {
      return result("absent", 0, 1, overtimeHours);
    }
    if (input.manualStatus === "present" && workedHours != null && input.markThresholdHalfDay) {
      return result("half_day", 0.5, 0.5, overtimeHours);
    }
    if (workedHours != null && workedHours < input.fullDayHours) {
      return result("half_day", 0.5, 0.5, overtimeHours);
    }
    if (input.manualStatus === "work_from_home") {
      return result("work_from_home", 1, 0, overtimeHours);
    }
    return input.late
      ? result("late", 1, 0, overtimeHours)
      : result("present", 1, 0, overtimeHours);
  }

  return result("absent", 0, 1, overtimeHours);
}

export function calculateWorkedHours(
  checkIn: string | Date | null,
  checkOut: string | Date | null,
  breakMinutes: number,
) {
  if (!checkIn || !checkOut) return null;
  const start = new Date(checkIn).getTime();
  const end = new Date(checkOut).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.max(0, (end - start) / 3_600_000 - Math.max(0, breakMinutes) / 60);
}

export function localMinutes(value: string | Date | null, timeZone: string) {
  if (!value) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null;
}

export function clockMinutes(value: string) {
  const [hour, minute] = value.slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

export function isLateArrival(
  checkIn: string | Date | null,
  shiftStart: string,
  graceMinutes: number,
  timeZone: string,
) {
  const actual = localMinutes(checkIn, timeZone);
  if (actual == null) return false;
  const expected = clockMinutes(shiftStart);
  const lateness = actual < expected && expected - actual > 12 * 60
    ? actual + 24 * 60 - expected
    : actual - expected;
  return lateness > graceMinutes;
}

export function isEarlyDeparture(
  checkOut: string | Date | null,
  shiftStart: string,
  shiftEnd: string,
  graceMinutes: number,
  timeZone: string,
) {
  const actualMinutes = localMinutes(checkOut, timeZone);
  if (actualMinutes == null) return false;
  const startMinutes = clockMinutes(shiftStart);
  let expectedEndMinutes = clockMinutes(shiftEnd);
  if (expectedEndMinutes <= startMinutes) expectedEndMinutes += 24 * 60;
  const adjustedActual = actualMinutes < startMinutes ? actualMinutes + 24 * 60 : actualMinutes;
  const earlyMinutes = expectedEndMinutes - adjustedActual;
  return earlyMinutes > Math.max(0, graceMinutes);
}

function dateOffset(value: string, days: number) {
  const timestamp = Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp)) throw new Error("A valid work date is required.");
  return new Date(timestamp + days * 86_400_000).toISOString().slice(0, 10);
}

export function getAttendanceMarkThresholds(
  events: AttendanceMarkEvent[],
  workDate: string,
  periodDays: number,
  lateThreshold: number,
  earlyExitThreshold: number,
): AttendanceMarkThresholds {
  const period = Math.max(1, Math.floor(periodDays));
  const periodStart = dateOffset(workDate, 1 - period);
  const inPeriod = events.filter((event) =>
    event.work_date >= periodStart && event.work_date <= workDate);
  const currentDay = inPeriod.filter((event) => event.work_date === workDate);
  const lateMarks = inPeriod.filter((event) => event.late).length;
  const earlyExitMarks = inPeriod.filter((event) => event.early_exit).length;
  const lateToday = currentDay.some((event) => event.late);
  const earlyExitToday = currentDay.some((event) => event.early_exit);
  return {
    late_today: lateToday,
    early_exit_today: earlyExitToday,
    late_marks_in_period: lateMarks,
    early_exit_marks_in_period: earlyExitMarks,
    late_threshold_triggered: lateThreshold > 0 &&
      lateToday && lateMarks === lateThreshold,
    early_exit_threshold_triggered: earlyExitThreshold > 0 &&
      earlyExitToday && earlyExitMarks === earlyExitThreshold,
  };
}
