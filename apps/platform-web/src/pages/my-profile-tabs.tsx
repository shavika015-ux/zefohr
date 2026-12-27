import { useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { checkInState, initials, messageOf } from "../modules/core/pages/employee-wall-parts";
import { useWorkedSeconds, type MyProfileData } from "./my-profile-data";

export type ProfileEmployee = {
  employee_code: string | null; job_title: string | null; department_name: string | null;
  location_name: string | null; manager_name: string | null; hire_date: string | null;
};

export const orMissing = (value?: string | null) => value?.trim() || "Not recorded";

export function TabHeading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="employee-tab-heading"><h2>{title}</h2>{children}</div>;
}

/** Name, today's status, live timer and the check-in button. */
export function MyIdentityCard({ name, role, code, avatarSrc, data }: {
  name: string; role: string; code: string | null | undefined; avatarSrc: string; data: MyProfileData;
}) {
  const { attendance, canPunch } = data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = attendance.value?.today_punch;
  const record = attendance.value?.records.find((item) => item.work_date.slice(0, 10) === attendance.value?.today);
  const seconds = useWorkedSeconds(today);
  const working = Boolean(today?.open_session_started_at);
  const state = working ? { text: "Checked in", tone: "in" } : checkInState(record);
  const blocked = attendance.off || (data.requestsOff ? data.requestsOff : !canPunch ? "Check-in is not available with your current access."
    : !attendance.value ? ""
      : record?.capture_method && record.capture_method !== "employee_punch" ? "Today's attendance was recorded by HR."
        : today?.approval_status === "approved" ? "Today's attendance is approved and locked." : "");

  const punch = async () => {
    setBusy(true); setError("");
    try {
      await api("/hrms/attendance/my/punch", { method: "POST", body: JSON.stringify({ action: working ? "out" : "in" }) });
      await attendance.reload();
    } catch (problem) { setError(messageOf(problem, "Could not update your attendance.")); }
    finally { setBusy(false); }
  };

  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, "0"));
  return <div className="employee-wall-card employee-wall-identity">
    <span className="employee-wall-avatar">{avatarSrc ? <img src={avatarSrc} alt="" /> : <span aria-hidden="true">{initials(name) || "U"}</span>}</span>
    <h1>{code && <span>{code} · </span>}{name}</h1>
    <p>{role}</p>
    {!attendance.off && <p className={`employee-wall-state is-${state.tone}`} role="status">{attendance.value ? state.text : attendance.error ? "" : "Loading status…"}</p>}
    <div className="employee-wall-clock" role="timer" aria-live="off" aria-label={`Time worked today ${clock.join(":")}`}>
      <span>{clock[0]}</span><i>:</i><span>{clock[1]}</span><i>:</i><span>{clock[2]}</span>
    </div>
    <button type="button" className={`employee-wall-punch${working ? " is-out" : ""}`} disabled={busy || !attendance.value || Boolean(blocked)} onClick={() => void punch()}>
      {busy ? "Saving…" : working ? "Check-out" : "Check-in"}
    </button>
    {blocked && <p className="employee-wall-muted">{blocked}</p>}
    {(error || attendance.error) && <p className="employee-wall-error" role="alert">{error || attendance.error}{!error && <> <button type="button" className="employee-wall-more-link" onClick={() => void attendance.reload()}>Retry</button></>}</p>}
  </div>;
}
