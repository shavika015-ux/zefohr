export type AttendanceStatus = "present" | "absent" | "half_day" | "work_from_home" | "on_leave";
export const attendanceStatusName: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  half_day: "Half day",
  work_from_home: "Work from home",
  on_leave: "On leave",
};
export const attendanceStatuses: AttendanceStatus[] = [
  "present", "absent", "half_day", "work_from_home", "on_leave",
];

const dateParts = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day") };
};

export const todayInTimeZone = (timeZone: string) => {
  const { year, month, day } = dateParts(new Date(), timeZone);
  return `${year}-${month}-${day}`;
};

export const dateInTimeZone = (value: string, timeZone: string) => {
  const { year, month, day } = dateParts(new Date(value), timeZone);
  return `${year}-${month}-${day}`;
};

export const dateTimeInputInTimeZone = (value: string | null, timeZone: string) => {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
};

export const toIsoInTimeZone = (value: string, timeZone: string) => {
  if (!value) return null;
  const [date, time] = value.split("T");
  const [year, month, day] = (date ?? "").split("-").map(Number);
  const [hour, minute] = (time ?? "").split(":").map(Number);
  const guessedUtc = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(guessedUtc));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const representedUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return new Date(guessedUtc - (representedUtc - guessedUtc)).toISOString();
};

export const formatDate = (value: string) => new Intl.DateTimeFormat("en-IN", {
  year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
}).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));

export const formatTime = (value: string | null, timeZone: string) => value
  ? new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(value))
  : "—";
