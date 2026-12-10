export type PunchEventRow = {
  id: string;
  punch_type: "in" | "out";
  punched_at: Date | string;
  source?: string;
  location_meta?: Record<string, unknown> | null;
  selfie_meta?: Record<string, unknown> | null;
};

export type AttendanceApprovalStatus =
  | "not_submitted"
  | "working"
  | "submitted"
  | "approved"
  | "rejected"
  | "missing_punch_out";

export type SessionSummary = {
  completedMinutes: number;
  completedSessionCount: number;
  openSessionStartedAt: string | null;
  firstInAt: string | null;
  lastOutAt: string | null;
};

export function summarizePunchEvents(events: PunchEventRow[]): SessionSummary {
  const ordered = [...events].sort((a, b) => {
    const diff = new Date(a.punched_at).getTime() - new Date(b.punched_at).getTime();
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
  let openInMs: number | null = null;
  let openInIso: string | null = null;
  let totalMs = 0;
  let completedSessionCount = 0;
  let firstInAt: string | null = null;
  let lastOutAt: string | null = null;

  for (const event of ordered) {
    const at = new Date(event.punched_at);
    const ms = at.getTime();
    if (!Number.isFinite(ms)) continue;
    const iso = at.toISOString();
    if (event.punch_type === "in") {
      if (!firstInAt) firstInAt = iso;
      if (openInMs === null) {
        openInMs = ms;
        openInIso = iso;
      }
    } else if (event.punch_type === "out" && openInMs !== null) {
      totalMs += Math.max(0, ms - openInMs);
      completedSessionCount += 1;
      lastOutAt = iso;
      openInMs = null;
      openInIso = null;
    }
  }

  return {
    completedMinutes: Math.floor(totalMs / 60_000),
    completedSessionCount,
    openSessionStartedAt: openInIso,
    firstInAt,
    lastOutAt,
  };
}

export function deriveAttendanceStatusFromMinutes(
  workedMinutes: number,
  fullDayHours = 8,
  halfDayHours = 4,
): "present" | "half_day" | "absent" {
  const safeFull = Number.isFinite(fullDayHours) && fullDayHours > 0 ? fullDayHours : 8;
  const safeHalf = Number.isFinite(halfDayHours) && halfDayHours > 0 && halfDayHours <= safeFull
    ? halfDayHours
    : Math.min(4, safeFull);
  const fullMinutes = Math.round(safeFull * 60);
  const halfMinutes = Math.round(safeHalf * 60);
  if (workedMinutes >= fullMinutes) return "present";
  if (workedMinutes >= halfMinutes) return "half_day";
  return "absent";
}

export function formatWorkedHours(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hours}h ${String(mins).padStart(2, "0")}m`;
}

export function shiftEndInTimeZone(workDate: string, endsAt: string, timeZone: string): Date {
  const [hourStr = "18", minuteStr = "00"] = endsAt.slice(0, 5).split(":");
  const targetHour = Number(hourStr);
  const targetMinute = Number(minuteStr);
  const [year, month, day] = workDate.slice(0, 10).split("-").map(Number);
  // Start with a UTC guess and adjust once using Intl offset for the target time zone.
  const guessUtc = Date.UTC(year, month - 1, day, targetHour, targetMinute, 0, 0);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(guessUtc));
  const num = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const zonedHour = num("hour") === 24 ? 0 : num("hour");
  const asUtc = Date.UTC(num("year"), num("month") - 1, num("day"), zonedHour, num("minute"), num("second"), 0);
  const offsetMs = asUtc - guessUtc;
  return new Date(guessUtc - offsetMs);
}
