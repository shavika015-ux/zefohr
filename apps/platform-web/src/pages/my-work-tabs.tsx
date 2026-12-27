import { useState } from "react";
import { Link } from "wouter";
import { EmptyState } from "../components/ui";
import { dayLabel, leaveLabel, localDate } from "../modules/core/pages/employee-wall-parts";
import { MyApprovals } from "./my-approvals";
import { FeedsTab } from "./my-feeds";
import { MyFiles } from "./my-files";
import { JobsTab } from "./my-jobs";
import { Section } from "./my-section";
import { TimeLogsTab, TimesheetsTab } from "./my-time-tabs";
import { minutesOf } from "./my-activity";
import type { MyAttendanceRecord, MyProfileData, MyScheduleDay } from "./my-profile-data";
import { addDays, daysBetween, hoursLabel, shortDay, Stats, Status, Table, weekday } from "./my-profile-ui";

export type MyWorkTab = "feeds" | "approvals" | "leave" | "attendance" | "time_logs" | "timesheets" | "jobs" | "files";

const monthLabel = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const plural = (count: number, word: string) => count === 1 ? word : `${word}s`;
const dateOf = (record: MyAttendanceRecord) => record.work_date.slice(0, 10);
const workedMinutes = (record: MyAttendanceRecord | undefined) => record?.worked_minutes
  || (record?.check_in_at && record.check_out_at ? Math.max(0, (Date.parse(record.check_out_at) - Date.parse(record.check_in_at)) / 60_000) : 0);

function LeaveTab({ data }: { data: MyProfileData }) {
  const { leave, balances } = data;
  const thisYear = String(new Date().getFullYear());
  const [year, setYear] = useState(thisYear);
  const requests = leave.value?.items ?? [];
  const years = [...new Set([thisYear, ...requests.map((item) => item.starts_on.slice(0, 4))])].sort().reverse();
  const configured = balances.value?.items.filter((item) => item.configured) ?? [];
  const tones = ["green", "blue", "violet", "amber"];
  return <>
    {configured.length > 0 && <Stats items={configured.map((item, index) => {
      const available = item.available_days ?? 0;
      const total = available + item.used_days;
      return { label: item.name, value: available, tone: tones[index % tones.length], note: item.used_days ? `of ${total} days` : `${plural(available, "day")} available` };
    })} />}
    {balances.error && <p className="employee-wall-error" role="alert">Leave balances: {balances.error}</p>}
    {!balances.off && balances.value && !configured.length && <p className="employee-wall-card my-card my-blank">Leave balances have not been set up for you yet.</p>}
    <section className="employee-wall-card my-card">
      <div className="my-card-head"><h2>Leave history</h2><div>
        <select aria-label="Year" value={year} onChange={(event) => setYear(event.target.value)}>{years.map((value) => <option key={value}>{value}</option>)}</select>
        {data.canApplyLeave && <Link className="my-button is-primary" href="/my-leave">Apply leave</Link>}</div></div>
      <Section source={leave}><Table head={["Dates", "Leave type", "Days", "Status"]} empty={<EmptyState title={`No leave in ${year}`}>Your leave requests will appear here.</EmptyState>}
        rows={requests.filter((item) => item.starts_on.startsWith(year)).map((item) => ({ key: item.id, cells: [
          item.starts_on.slice(0, 10) === item.ends_on.slice(0, 10) ? dayLabel(item.starts_on) : `${shortDay(item.starts_on)} – ${dayLabel(item.ends_on)}`,
          <>{balances.value?.items.find((type) => type.code === item.leave_type)?.name ?? leaveLabel(item.leave_type)}{item.decision_note && <small>{item.decision_note}</small>}</>, daysBetween(item.starts_on, item.ends_on), <Status value={item.status} />] }))} /></Section>
    </section>
  </>;
}

function AttendanceTab({ data }: { data: MyProfileData }) {
  const { attendance, schedule, leave } = data;
  const [period, setPeriod] = useState("week");
  const value = attendance.value;
  const today = value?.today ?? localDate(new Date());
  const records = value?.records ?? [];
  const byDate = new Map(records.map((record) => [dateOf(record), record]));
  const week = new Map((schedule.value?.days ?? []).map((day) => [day.date, day]));
  const months = [...new Set([today.slice(0, 7), ...records.map((record) => record.work_date.slice(0, 7))])].sort().reverse();
  const month = period === "week" ? today.slice(0, 7) : period;
  const timeOf = (at: string | null | undefined) => at ? new Date(at).toLocaleTimeString("en-GB", { timeZone: value?.timezone, hour: "2-digit", minute: "2-digit" }) : "—";

  const statusOf = (date: string, record: MyAttendanceRecord | undefined, day: MyScheduleDay | undefined) => {
    if (record) {
      const late = record.status === "present" && record.check_in_at && day?.type === "working" && day.starts_at
        && minutesOf(timeOf(record.check_in_at)) > minutesOf(day.starts_at) + (day.grace_minutes ?? 0);
      return late ? <Status value="pending" label="Late" /> : <Status value={record.status} label={record.status === "on_leave" ? "Leave" : undefined} />;
    }
    if (day?.type === "leave") return <Status value="on_leave" label="Leave" />;
    if (day?.type === "holiday") return <Status value="off" label={day.holiday_name ? `Holiday · ${day.holiday_name}` : "Holiday"} />;
    if (day?.type === "weekly_off") return <Status value="off" label="Weekly off" />;
    return <Status value="off" label={date === today ? "Yet to check-in" : "No record"} />;
  };
  const inMonth = records.filter((record) => record.work_date.startsWith(month));
  const present = inMonth.reduce((sum, record) => sum + (["present", "work_from_home"].includes(record.status) ? 1 : record.status === "half_day" ? 0.5 : 0), 0);
  const absent = inMonth.filter((record) => record.status === "absent").length;
  // Approved leave has no attendance record of its own until HR processes the day.
  const offDays = new Set([...week.values()].filter((day) => day.type === "weekly_off").map((day) => weekday(day.date)));
  const leaveDates = new Set(inMonth.filter((record) => record.status === "on_leave").map(dateOf));
  for (const item of leave.value?.items ?? []) if (item.status === "approved") for (let date = item.starts_on.slice(0, 10); date <= item.ends_on.slice(0, 10); date = addDays(date, 1)) {
    if (date.startsWith(month) && !offDays.has(weekday(date)) && !byDate.has(date)) leaveDates.add(date);
  }
  const timed = inMonth.map(workedMinutes).filter((minutes) => minutes > 0);
  const dates = period === "week" ? [...week.keys()].filter((date) => date <= today) : inMonth.map(dateOf).sort().reverse();

  return <>
    {value && <Stats items={[
      { label: "Present", value: present, tone: "present", note: period === "week" ? `${plural(present, "day")} this month` : `${plural(present, "day")} in ${monthLabel(month)}` },
      { label: "Absent", value: absent, tone: "red", note: plural(absent, "day") },
      { label: "On leave", value: leaveDates.size, tone: "blue", note: plural(leaveDates.size, "day") },
      { label: "Avg. hours", value: timed.length ? hoursLabel(timed.reduce((sum, minutes) => sum + minutes, 0) / timed.length) : "—", note: "per day" },
    ]} />}
    <section className="employee-wall-card my-card">
      <div className="my-card-head"><h2>{period === "week" ? "This week" : monthLabel(period)}</h2>
        <select aria-label="Period" value={period} onChange={(event) => setPeriod(event.target.value)}><option value="week">This week</option>{months.map((item) => <option key={item} value={item}>{monthLabel(item)}</option>)}</select></div>
      <Section source={attendance}>
        {period === "week" && schedule.error && <p className="employee-wall-error" role="alert">{schedule.error}</p>}
        <Table head={["Date", "Check-in", "Check-out", "Total hours", "Status"]} empty={<EmptyState title="No attendance yet">Your attendance records will appear here.</EmptyState>}
          rows={dates.map((date) => {
            const record = byDate.get(date); const minutes = workedMinutes(record);
            const open = date === today && value?.today_punch?.open_session_started_at;
            return { key: date, cells: [<><strong>{weekday(date)}</strong> · {shortDay(date)}</>, timeOf(record?.check_in_at), open ? "—" : timeOf(record?.check_out_at), open ? "In progress" : minutes ? hoursLabel(minutes) : "—", statusOf(date, record, week.get(date))] };
          })} />
      </Section>
    </section>
  </>;
}

export function MyWorkTabContent({ tab, data }: { tab: MyWorkTab; data: MyProfileData }) {
  switch (tab) {
    case "approvals": return <MyApprovals data={data} />;
    case "leave": return <LeaveTab data={data} />;
    case "attendance": return <AttendanceTab data={data} />;
    case "time_logs": return <TimeLogsTab data={data} off={data.workspaceOff} />;
    case "timesheets": return <TimesheetsTab off={data.workspaceOff} />;
    case "jobs": return <JobsTab off={data.workspaceOff} />;
    case "files": return <MyFiles data={data} />;
    default: return <FeedsTab />;
  }
}
