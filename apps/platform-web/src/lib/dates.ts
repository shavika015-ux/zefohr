import { api } from "./api";

/**
 * The calendar day of an API value, as YYYY-MM-DD. Some endpoints send a date as
 * the moment it starts on the server (18 Dec in India is "2026-12-17T18:30:00Z"),
 * so cutting off the time part would show the day before.
 */
export function dayOf(value: string) {
  if (!value.includes("T")) return value.slice(0, 10);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const dayFields = new Set(["work_date", "starts_on", "ends_on", "hire_date", "period_start", "period_end"]);
export function withDays<T>(data: T): T {
  if (Array.isArray(data)) return data.map(withDays) as T;
  if (!data || typeof data !== "object") return data;
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, dayFields.has(key) && typeof value === "string" ? dayOf(value) : withDays(value)])) as T;
}
/** Reads from the API with every calendar date as YYYY-MM-DD. */
export const apiWithDays = async <T>(path: string) => withDays(await api<T>(path));
