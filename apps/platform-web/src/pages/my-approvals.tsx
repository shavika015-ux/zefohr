import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { apiWithDays } from "../lib/dates";
import { useSession } from "../lib/session";
import { EmptyState, LoadingState } from "../components/ui";
import { initials, leaveLabel, localDate, messageOf, words } from "../modules/core/pages/employee-wall-parts";
import type { MyProfileData } from "./my-profile-data";
import { useMyTime, weekNumber } from "./my-time-tabs";
import { daysBetween, hoursLabel, Pills, shortDay, shortRange, Status, whenLabel } from "./my-profile-ui";

export type ApprovalStatus = "pending" | "approved" | "rejected";
export type ApprovalItem = {
  key: string; id: string; kind: "leave" | "submission" | "correction" | "timesheet" | "profile"; name: string; type: string; details: string;
  at: string | null; status: string; decidedAt: string | null;
};
export type Approvals = { items: ApprovalItem[]; failed: string[] };
type Person = { id: string; employee_code: string; full_name: string };
type LeaveRow = Person & { leave_type: string; starts_on: string; ends_on: string; status: string; created_at?: string; decided_at?: string | null; submitted_by?: string | null };
type SubmissionRow = Person & { work_date: string; worked_minutes: number; submitted_at: string | null; approval_status: string };
type TimesheetRow = Person & { week_start: string; total_minutes: number; status: string; submitted_at: string; decided_at: string | null };
type ChangeRow = Person & { kind: "bank" | "pan" | "address"; status: string; summary: string; created_at: string; decided_at: string | null; is_own: boolean; values: Record<string, string | null> | null };
type CorrectionRow = Person & { work_date: string; requested_status: string; status: string; created_at: string; decided_at: string | null; is_own_request?: boolean };

/** HR sees the full values while a request waits, to compare with the cheque or card. */
const changeText = ({ kind, values, summary }: ChangeRow) => !values ? summary
  : kind === "bank" ? `Bank: ${[values.account_holder, values.bank_name, values.branch, `A/c ${values.account_number}`, `IFSC ${values.ifsc}`].filter(Boolean).join(", ")}`
    : kind === "pan" ? `PAN: ${values.pan}`
      : `${values.applies_to === "both" ? "Current and permanent" : values.applies_to === "permanent" ? "Permanent" : "Current"} address: ${[values.address, values.city, values.state, values.postal_code, values.country_code].filter(Boolean).join(", ")}`;

/** Requests from other people that this person may decide on. */
export async function loadApprovals(status: ApprovalStatus, access: { leave: boolean; attendance: boolean; profile?: boolean; teamOnly: boolean; userId?: string; ownCode?: string | null }): Promise<Approvals> {
  const now = new Date();
  const shift = (days: number) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  // Managers can only list their team's leave through the calendar, which covers up to 63 days.
  const leavePath = access.teamOnly ? `/hrms/leave/calendar?from=${shift(-14)}&to=${shift(48)}` : `/hrms/leave/requests?status=${status}&limit=100`;
  const sources: Array<Promise<ApprovalItem[]>> = [];
  if (access.leave) sources.push(apiWithDays<{ items: LeaveRow[] }>(leavePath).then(({ items }) => items
    .filter((item) => item.status === status && item.employee_code !== access.ownCode && (!item.submitted_by || item.submitted_by !== access.userId))
    .map((item) => {
      const days = daysBetween(item.starts_on, item.ends_on);
      return { key: `leave-${item.id}`, id: item.id, kind: "leave", name: item.full_name, type: "Leave", details: `${leaveLabel(item.leave_type)} · ${shortRange(item.starts_on, item.ends_on)} (${days} d)`, at: item.created_at ?? null, status: item.status, decidedAt: item.decided_at ?? null };
    })));
  if (access.attendance) sources.push(
    apiWithDays<{ items: SubmissionRow[] }>(`/hrms/attendance/submissions?status=${status === "pending" ? "submitted" : status}&limit=100`).then(({ items }) => items
      .filter((item) => item.employee_code !== access.ownCode)
      .map((item) => ({ key: `submission-${item.id}`, id: item.id, kind: "submission", name: item.full_name, type: "Attendance", details: `${shortDay(item.work_date)} · ${hoursLabel(item.worked_minutes)}`, at: item.submitted_at, status, decidedAt: null }))),
    apiWithDays<{ items: CorrectionRow[] }>(`/hrms/attendance/corrections?status=${status}&limit=100`).then(({ items }) => items
      .filter((item) => !item.is_own_request && item.employee_code !== access.ownCode)
      .map((item) => ({ key: `correction-${item.id}`, id: item.id, kind: "correction", name: item.full_name, type: "Correction", details: `${words(item.requested_status)} · ${shortDay(item.work_date)}`, at: item.created_at, status: item.status, decidedAt: item.decided_at }))),
  );
  sources.push(apiWithDays<{ items: TimesheetRow[] }>(`/hrms/workspace/timesheets?status=${status === "pending" ? "submitted" : status}`).then(({ items }) => items
    .map((item) => ({ key: `timesheet-${item.id}`, id: item.id, kind: "timesheet", name: item.full_name, type: "Timesheet", details: `Week ${weekNumber(item.week_start)} · ${hoursLabel(item.total_minutes)}`, at: item.submitted_at, status, decidedAt: item.decided_at }))));
  if (access.profile) sources.push(apiWithDays<{ items: ChangeRow[] }>(`/hrms/profile-changes?status=${status}`).then(({ items }) => items.filter((item) => !item.is_own)
    .map((item) => ({ key: `profile-${item.id}`, id: item.id, kind: "profile", name: item.full_name, type: "Profile change", details: changeText(item), at: item.created_at, status: item.status, decidedAt: item.decided_at }))));
  const results = await Promise.allSettled(sources);
  const failed = results.flatMap((result) => result.status === "rejected" ? [messageOf(result.reason, "Could not load some requests.")] : []);
  const items = results.flatMap((result) => result.status === "fulfilled" ? result.value : [])
    .sort((a, b) => Date.parse(b.at ?? "1970-01-01") - Date.parse(a.at ?? "1970-01-01"));
  return { items, failed: [...new Set(failed)] };
}

const paths: Record<ApprovalItem["kind"], string> = {
  leave: "/hrms/leave/requests/:id/review", submission: "/hrms/attendance/submissions/:id", correction: "/hrms/attendance/corrections/:id",
  timesheet: "/hrms/workspace/timesheets/:id", profile: "/hrms/profile-changes/:id",
};

export function MyApprovals({ data }: { data: MyProfileData }) {
  const { user } = useSession();
  const { approvals, approvalAccess, leave, attendance } = data;
  const time = useMyTime(data.workspaceOff);
  const [view, setView] = useState<ApprovalStatus | "mine">(approvals.off ? "mine" : "pending");
  const [decided, setDecided] = useState<Approvals | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [rejecting, setRejecting] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (view !== "approved" && view !== "rejected") return;
    let active = true;
    setDecided(null); setError("");
    void loadApprovals(view, approvalAccess).then((result) => { if (active) setDecided(result); })
      .catch((problem) => { if (active) setError(messageOf(problem, "Could not load requests.")); });
    return () => { active = false; };
    // Access is fixed for a signed-in role.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, user?.id]);

  const decide = async (item: ApprovalItem, status: "approved" | "rejected") => {
    setBusy(item.key); setError(""); setNotice("");
    const text = status === "rejected" ? note.trim() || null : null;
    try {
      await api(paths[item.kind].replace(":id", encodeURIComponent(item.id)), {
        method: "PATCH", body: JSON.stringify(["submission", "timesheet", "profile"].includes(item.kind) ? { status, comment: text } : { status, decision_note: text }),
      });
      setNotice(`${item.name}'s request was ${status}.`); setRejecting(""); setNote("");
      await approvals.reload();
    } catch (problem) { setError(messageOf(problem, "Could not update this request.")); }
    finally { setBusy(""); }
  };

  const mine: ApprovalItem[] = [
    ...(leave.value?.items ?? []).map((item): ApprovalItem => ({ key: `leave-${item.id}`, id: item.id, kind: "leave", name: "You", type: "Leave", details: `${leaveLabel(item.leave_type)} · ${shortRange(item.starts_on, item.ends_on)}`, at: item.created_at, status: item.status, decidedAt: item.decided_at })),
    ...(attendance.value?.corrections ?? []).map((item): ApprovalItem => ({ key: `correction-${item.id}`, id: item.id, kind: "correction", name: "You", type: "Correction", details: `${words(item.requested_status)} · ${shortDay(item.work_date)}`, at: item.created_at, status: item.request_status, decidedAt: item.decided_at })),
    ...(time.value?.timesheets ?? []).map((item): ApprovalItem => ({ key: `timesheet-${item.id}`, id: item.id, kind: "timesheet", name: "You", type: "Timesheet", details: `Week ${weekNumber(item.week_start)} · ${hoursLabel(item.total_minutes)}`, at: item.submitted_at, status: item.status === "submitted" ? "pending" : item.status, decidedAt: item.decided_at })),
  ].sort((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""));
  const source = view === "pending" ? approvals.value : view === "mine" ? { items: mine, failed: [leave.error, attendance.error, time.error].filter(Boolean) } : decided;
  const waiting = view === "pending" ? approvals.busy : view === "mine" ? leave.busy || attendance.busy || time.busy : !decided && !error;
  const count = approvals.value?.items.length ?? 0;
  const problems = [error, view === "pending" ? approvals.error : "", ...(source?.failed ?? [])].filter(Boolean);
  const off = view !== "mine" ? approvals.off : leave.off && attendance.off && time.off ? leave.off : "";

  return <>
    <section className="employee-wall-card my-card my-card-head"><h2>Approvals</h2>
      <Pills label="Show requests" value={view} onChange={(next) => { setView(next); setNotice(""); setError(""); setRejecting(""); }}
        options={[["pending", count ? `Pending ${count}` : "Pending"], ["approved", "Approved"], ["rejected", "Rejected"], ["mine", "My requests"]]} /></section>
    <section className="employee-wall-card my-card">
      {notice && <p className="my-note is-success" role="status">{notice}</p>}
      {problems.map((problem) => <p key={problem} className="employee-wall-error" role="alert">{problem}</p>)}
      {off ? <EmptyState title="Nothing to approve">{off}</EmptyState>
        : waiting ? <LoadingState label="Loading requests…" />
          : !source?.items.length ? !problems.length && <EmptyState title={view === "mine" ? "No requests yet" : view === "pending" ? "No requests are waiting" : `No ${view} requests`}>
            {view === "mine" ? "Your leave, attendance correction and timesheet requests will appear here." : view === "rejected" && approvalAccess.teamOnly ? "Rejected attendance requests appear here. Rejected leave is not listed for managers." : approvalAccess.profile ? "Leave, attendance, timesheet and profile change requests will appear here." : "Leave, attendance and timesheet requests from your team will appear here."}</EmptyState>
            : <div className="my-table-wrap"><table className="my-table my-approvals"><thead><tr><th>Requested by</th><th>Type</th><th>Details</th><th>Raised</th><th>Status</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>{source.items.map((item) => <tr key={item.key}>
                <td><span className="my-person"><span className="employee-wall-initials" aria-hidden="true">{initials(item.name === "You" ? user?.fullName ?? "You" : item.name)}</span><strong>{item.name}</strong></span></td>
                <td data-label="Type">{item.type}</td><td data-label="Details">{item.details}</td><td data-label="Raised">{item.at ? whenLabel(item.at) : "—"}</td><td data-label="Status"><Status value={item.status} /></td>
                <td className="my-actions">{view !== "pending" ? item.decidedAt && <small>Actioned {whenLabel(item.decidedAt)}</small>
                  : rejecting === item.key ? <form onSubmit={(event) => { event.preventDefault(); void decide(item, "rejected"); }}>
                    <input autoFocus aria-label="Reason for rejecting" placeholder="Reason (optional)" maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
                    <button type="submit" className="my-button is-danger" disabled={busy === item.key}>Reject</button>
                    <button type="button" className="my-button" onClick={() => { setRejecting(""); setNote(""); }}>Cancel</button></form>
                    : <><button type="button" className="my-button is-primary" aria-label={`Approve ${item.name}, ${item.details}`} disabled={Boolean(busy)} onClick={() => void decide(item, "approved")}>{busy === item.key ? "Saving…" : "Approve"}</button>
                      <button type="button" className="my-button" aria-label={`Reject ${item.name}, ${item.details}`} disabled={Boolean(busy)} onClick={() => { setRejecting(item.key); setNote(""); }}>Reject</button></>}</td>
              </tr>)}</tbody></table></div>}
    </section>
  </>;
}
