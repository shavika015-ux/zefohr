import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarCheck2, UserRound } from "lucide-react";
import { Link } from "wouter";
import { apiResponse } from "../lib/api";
import { useSession } from "../lib/session";
import { useSetupSteps } from "../components/setup-progress";
import { buildActivities, dayLabel, RecentActivity, words, type WallActivity } from "../modules/core/pages/employee-wall-parts";
import type { MyProfileData, MyScheduleDay } from "./my-profile-data";

const ZEFOHR_LOGO = "/platform/brand/zefohr-logo.svg";
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clockLabel = (minutes: number) => `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${minutes % 1440 < 720 ? "AM" : "PM"}`;
export const scheduleHours = (day: MyScheduleDay) => day.starts_at && day.ends_at ? `${clockLabel(minutesOf(day.starts_at))} – ${clockLabel(minutesOf(day.ends_at))}` : "";
const dateParts = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", options);
const longDate = (date: string) => dateParts(date, { day: "2-digit", month: "short", year: "numeric" }).replaceAll(" ", "-");
const shortDate = (date: string) => dateParts(date, { weekday: "short", day: "numeric", month: "short" });

function dayInfo(day: MyScheduleDay) {
  if (day.type === "leave") return { title: "On leave", detail: "Approved leave" };
  if (day.type === "holiday") return { title: "Holiday", detail: day.holiday_name ?? "" };
  if (day.type === "weekly_off") return { title: "Weekly off", detail: "No shift on this day" };
  if (!day.starts_at) return { title: "No shift set", detail: "Your work schedule has not been set up yet." };
  return { title: day.shift_name ?? "Working hours", detail: scheduleHours(day) };
}

/** Current minute of the day in the workspace's time zone, refreshed twice a minute. */
function useMinuteOfDay(timeZone: string | undefined) {
  const read = () => {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
    return part("hour") * 60 + part("minute");
  };
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return read();
}

function SetupBanner() {
  const setup = useSetupSteps();
  const todo = setup?.steps.filter((step) => step.status === "todo") ?? [];
  if (!setup || !todo.length) return null;
  const { snapshot, steps } = setup;
  const missing = [snapshot.locations === 0 && "locations", snapshot.departments === 0 && "departments", snapshot.leaveTypes === 0 && "leave policies"].filter(Boolean) as string[];
  const done = steps.filter((step) => step.status === "done").length;
  return <section className="employee-wall-card my-setup" aria-label="Organization setup">
    <div><h2>Finish setting up your organization</h2>
      <p>{missing.length ? `Add ${new Intl.ListFormat("en-GB").format(missing)} to get started.` : `${done} of ${steps.length} steps done. Next: ${todo[0].title}.`}</p></div>
    <Link href="/getting-started">Get Started</Link>
  </section>;
}

function Greeting({ name, minute }: { name: string; minute: number }) {
  const [logo, setLogo] = useState(ZEFOHR_LOGO);
  useEffect(() => {
    let active = true; let url = "";
    void apiResponse("/hrms/masters/workspace-logo").then((response) => response.blob()).then((blob) => {
      if (!active || !blob.type.startsWith("image/")) return;
      url = URL.createObjectURL(blob); setLogo(url);
    }).catch(() => { /* Keep the ZefoHR logo when the company has none. */ });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, []);
  const part = minute < 720 ? "morning" : minute < 1020 ? "afternoon" : "evening";
  return <section className="employee-wall-card my-greeting" aria-label="Greeting">
    <span className="my-greeting-logo"><img src={logo} alt="" onError={() => setLogo(ZEFOHR_LOGO)} /></span>
    <div><h2>Good {part}, {name.trim().split(/\s+/)[0]}</h2><p>{part === "evening" ? "Hope you had a good day!" : "Have a productive day!"}</p></div>
    <span className={`my-greeting-sky is-${part}`} aria-hidden="true" />
  </section>;
}

function InfoCard({ icon, title, text, aside, children }: { icon: ReactNode; title: string; text: string; aside?: ReactNode; children?: ReactNode }) {
  return <section className="employee-wall-card my-info" aria-label={title}>
    <span className="my-info-icon" aria-hidden="true">{icon}</span>
    <div className="my-info-body"><div className="my-info-head"><div><h2>{title}</h2><p>{text}</p></div>{aside}</div>{children}</div>
  </section>;
}

function reminderText(day: MyScheduleDay, minute: number, attendance: MyProfileData["attendance"]["value"]) {
  const timeZone = attendance?.timezone;
  const at = (value: string) => new Date(value).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  const open = attendance?.today_punch?.open_session_started_at;
  if (open) return `You checked in at ${at(open)}`;
  const record = attendance?.records.find((item) => item.work_date.slice(0, 10) === attendance.today);
  if (record?.check_out_at) return `You checked out at ${at(record.check_out_at)}`;
  if (day.type !== "working") return "You do not need to check in today";
  if (!day.starts_at || !day.ends_at) return "Your shift times have not been set up yet";
  const start = minutesOf(day.starts_at);
  const end = minutesOf(day.ends_at);
  if (minute < start) return `Your shift starts at ${clockLabel(start)}`;
  // A shift that ends at or before its start time runs past midnight.
  return end <= start || minute < end ? "Your shift has already started" : `Your shift ended at ${clockLabel(end)}`;
}

function MyRecentActivity({ data, minute }: { data: MyProfileData; minute: number }) {
  const { attendance, schedule, leave, documents, payslips, approvals } = data;
  const sources = [leave, attendance, documents, payslips, approvals];
  const day = schedule.value?.days.find((item) => item.date === schedule.value?.today);
  const start = day?.type === "working" && day.starts_at ? minutesOf(day.starts_at) : null;
  const checkedIn = attendance.value?.records.some((item) => item.work_date.slice(0, 10) === attendance.value?.today && item.check_in_at) || attendance.value?.today_punch?.open_session_started_at;
  const missedStart = Boolean(attendance.value && start !== null && minute >= start && !checkedIn);
  const activities = useMemo(() => {
    const items: WallActivity[] = buildActivities({
      leave: leave.value?.items ?? [], attendance: attendance.value?.records ?? [], documents: documents.value?.items ?? [],
    });
    for (const item of approvals.value?.items ?? []) if (item.at) items.push({
      id: `request-${item.key}`, at: item.at, mark: item.type[0], tone: item.kind === "leave" ? "leave" : "attendance",
      filters: ["all", "approvals", item.kind === "leave" ? "leave" : "attendance"],
      text: <>{item.kind === "leave" ? "Leave request" : item.kind === "correction" ? "Attendance correction" : item.type} from <strong>{item.name}</strong> is waiting for your approval</>,
    });
    if (missedStart && day && start !== null) {
      const at = new Date(); at.setMinutes(at.getMinutes() - (minute - start), 0, 0);
      items.push({ id: "missed-start", at: at.toISOString(), mark: "A", tone: "attendance", filters: ["all", "attendance"],
        text: <>You have not checked in yet for <strong>{day.shift_name ? `${day.shift_name} shift` : "today"}</strong> ({scheduleHours(day)})</> });
    }
    for (const item of payslips.value?.items ?? []) items.push({
      id: `payroll-${item.run_id}`, at: item.locked_at, mark: "P", tone: "approval", filters: ["all", "files"],
      text: <>Payroll for <strong>{new Date(`${item.period_start.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</strong> was processed</>,
    });
    for (const item of attendance.value?.records ?? []) if (item.approval_status === "approved" && item.approved_at) items.push({
      id: `approved-${item.id}`, at: item.approved_at, mark: "A", tone: "approval", filters: ["all", "attendance", "approvals"],
      text: <><strong>Attendance</strong> for {dayLabel(item.work_date)} was approved</>,
    });
    for (const item of attendance.value?.corrections ?? []) {
      const request = <><strong>Attendance correction</strong> for {dayLabel(item.work_date)}</>;
      const pending = item.request_status === "pending";
      items.push({ id: `correction-${item.id}`, at: item.created_at, mark: "C", tone: "attendance",
        filters: pending ? ["all", "attendance", "approvals"] : ["all", "attendance"], text: <>{request} {pending ? "is waiting for approval" : "was requested"}</> });
      if (item.decided_at && !pending) items.push({ id: `corrected-${item.id}`, at: item.decided_at, mark: "A", tone: "approval",
        filters: ["all", "attendance", "approvals"], text: <>{request} was {words(item.request_status).toLowerCase()}</> });
    }
    return items;
    // The minute only matters through missedStart; the entry itself is stamped with the shift start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leave.value, attendance.value, documents.value, approvals.value, payslips.value, missedStart, day]);
  const failed = sources.some((source) => source.error) || Boolean(approvals.value?.failed.length);
  return <section className="employee-wall-card employee-wall-content my-recent"><RecentActivity activities={activities}
    showLeave={!leave.off || data.approvalAccess.leave} showAttendance={!attendance.off} showFiles={!documents.off || !payslips.off}
    busy={sources.some((source) => source.busy)} error={failed ? "Some recent activity could not be loaded." : ""}
    onRetry={() => sources.forEach((source) => { if (source.error || source === approvals) void source.reload(); })}
    emptyText={attendance.off && leave.off ? attendance.off : "Your leave, attendance, payroll and file changes will appear here."} /></section>;
}

/** The Activities tab of My profile: setup, greeting, today's check-in and this week's shifts. */
export function MyActivity({ name, data }: { name: string; data: MyProfileData }) {
  const { user } = useSession();
  const { schedule, attendance } = data;
  const minute = useMinuteOfDay(schedule.value?.timezone);
  const [picked, setPicked] = useState<string | null>(null);
  const week = schedule.value;
  const today = week?.days.find((day) => day.date === week.today);
  const shown = week?.days.find((day) => day.date === picked) ?? today;
  const canSetUp = user?.role === "owner" && ["owner", "super_admin"].includes(user.activeRoleCode ?? "") && user.permissionCodes?.includes("hrms.masters.view");

  return <>
    {canSetUp && <SetupBanner />}
    <Greeting name={name} minute={minute} />
    {today && !attendance.busy && <InfoCard icon={<CalendarCheck2 size={20} />} title="Check-in reminder" text={reminderText(today, minute, attendance.value)}
      aside={<div className="my-info-shift"><strong>{dayInfo(today).title}</strong><p>{dayInfo(today).detail}</p></div>} />}
    <InfoCard icon={<UserRound size={20} />} title="Work Schedule"
      text={week ? `${longDate(week.days[0].date)} – ${longDate(week.days[6].date)}` : schedule.off || (schedule.busy ? "Loading your schedule…" : "")}>
      {schedule.error && <p className="employee-wall-error" role="alert">{schedule.error} <button type="button" className="employee-wall-more-link" onClick={() => void schedule.reload()}>Retry</button></p>}
      {week && shown && <>
        <div className={`my-shift is-${shown.type}`} aria-live="polite"><strong>{shown !== today && `${shortDate(shown.date)} · `}{dayInfo(shown).title}</strong><p>{dayInfo(shown).detail}</p></div>
        <div className="my-week" role="group" aria-label="Days this week">
          {week.days.map((day) => {
            const label = `${shortDate(day.date)}: ${dayInfo(day).title}${day.type === "working" ? ` ${scheduleHours(day)}` : ""}`;
            return <button key={day.date} type="button" title={label} aria-label={label} aria-pressed={day === shown} aria-current={day === today ? "date" : undefined} onClick={() => setPicked(day.date)}><i /></button>;
          })}
        </div>
      </>}
    </InfoCard>
    <MyRecentActivity data={data} minute={minute} />
  </>;
}
