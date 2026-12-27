import { effectiveRole, REQUESTS_OFF, requestsOff } from "../lib/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { apiWithDays } from "../lib/dates";
import { loadApprovals } from "./my-approvals";
import { useSession } from "../lib/session";
import { fetchActiveManagers } from "../modules/core/pages/employees";
import { checkInState, messageOf, type WallAttendance, type WallDocument, type WallLeave, type WallPerson } from "../modules/core/pages/employee-wall-parts";

export type MyAttendanceRecord = WallAttendance & {
  note: string | null; capture_method?: string; worked_minutes?: number;
  approval_status?: string; approval_comment?: string | null; approved_at?: string | null;
};
export type MyCorrection = {
  id: string; work_date: string; requested_status: string; reason: string | null; request_status: string;
  decision_note: string | null; decided_at: string | null; created_at: string;
};
type MyAttendance = {
  timezone: string; today: string; records: MyAttendanceRecord[]; corrections: MyCorrection[];
  today_punch: { sessions: Array<{ punch_type: "in" | "out"; punched_at: string }>; completed_minutes: number; open_session_started_at: string | null; approval_status: string };
};
export type MyScheduleDay = {
  date: string; type: "working" | "weekly_off" | "holiday" | "leave";
  shift_name: string | null; starts_at: string | null; ends_at: string | null; break_minutes?: number | null; grace_minutes?: number; holiday_name: string | null;
};
type MySchedule = { timezone: string; today: string; days: MyScheduleDay[] };
export type MyLeave = WallLeave & { reason: string | null; decision_note: string | null };
export type MyBalance = { id: string; code?: string; name: string; available_days: number | null; used_days: number; configured: boolean };
export type MyDocument = WallDocument & { media_type: string; byte_size: number };
/** The person's own employee record. Fields after `manager_name` are missing until the API is updated. */
export type MyEmployee = {
  id?: string; employee_code: string; full_name: string; phone: string | null; employment_type: string; status: string; hire_date: string | null;
  job_title: string | null; department_name: string | null; designation_name: string | null; location_name: string | null; manager_name: string | null;
} & Partial<Record<"company_name" | "confirmation_date" | "date_of_birth" | "gender" | "marital_status" | "blood_group" | "nationality" | "personal_email"
  | "current_address" | "current_city" | "current_state" | "current_postal_code" | "current_country_code"
  | "permanent_address" | "permanent_city" | "permanent_state" | "permanent_postal_code" | "permanent_country_code"
  | "emergency_contact_name" | "emergency_contact_phone" | "emergency_contact_relationship", string | null>> & { permanent_same_as_current?: boolean | null };
export type MyPayslip = { run_id: string; period_start: string; period_end: string; locked_at: string };
type TeamMember = {
  employee_id: string; employee_code: string; full_name: string; status: string | null;
  check_in_at: string | null; check_out_at: string | null;
};
/** `off` explains why there is nothing to load; it is empty when the section is available. */
export type Loaded<T> = { value: T | null; error: string; off: string; busy: boolean; reload: () => Promise<void> };

export function useLoaded<T>(source: string | (() => Promise<T>), off: string): Loaded<T> {
  const [state, setState] = useState<{ value: T | null; error: string }>({ value: null, error: "" });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    if (off) return;
    try { const value = typeof source === "string" ? await apiWithDays<T>(source) : await source(); if (request === latest.current) setState({ value, error: "" }); }
    catch (problem) { if (request === latest.current) setState((current) => ({ ...current, error: messageOf(problem, "Could not load this information.") })); }
  }, [source, off]);
  useEffect(() => { void reload(); }, [reload]);
  return { ...state, off, busy: !off && !state.value && !state.error, reload };
}

/** Everything the signed-in person may see about their own work record. */
export function useMyProfileData(employeeCode: string | null | undefined) {
  const { user } = useSession();
  const can = (code: string) => user?.permissionCodes?.includes(code) ?? false;
  const available = (moduleCode: string, permission: string, feature: string) => !employeeCode
    ? "No employee record is linked to this login."
    : user?.enabledModules?.includes(moduleCode) && can(permission) ? "" : `${feature} is not available with your current access.`;

  const attendanceOff = available("attendance", "hrms.attendance.view", "Attendance");
  const attendance = useLoaded<MyAttendance>("/hrms/attendance/my?limit=100", attendanceOff);
  const schedule = useLoaded<MySchedule>("/hrms/attendance/my/schedule", attendanceOff);
  const leaveOff = available("leave", "hrms.leave.view", "Leave");
  const leave = useLoaded<{ items: MyLeave[] }>("/hrms/leave/my?limit=100", leaveOff);
  const balances = useLoaded<{ items: MyBalance[] }>("/hrms/leave/my/balances", leaveOff);
  const documents = useLoaded<{ items: MyDocument[] }>("/hrms/core/employees/me/documents", available("hrms_core", "hrms.employee_details.view", "Your files list"));

  const me = useLoaded<{ employee: MyEmployee }>("/hrms/core/employees/me", available("hrms_core", "hrms.employee_details.view", "Your employee record"));
  const payslips = useLoaded<{ items: MyPayslip[]; hidden?: boolean }>("/hrms/payroll/my/periods", available("payroll", "hrms.payroll.self_view", "Payslips"));

  const decides = (moduleCode: string, permission: string) => Boolean(user?.enabledModules?.includes(moduleCode) && can(permission));
  const decidesLeave = decides("leave", "hrms.leave.approve");
  const decidesAttendance = decides("attendance", "hrms.attendance.approve");
  const decidesProfile = decides("hrms_core", "hrms.employees.edit") && (["owner", "admin", "hr_admin"].includes(user?.role ?? "") || user?.accessProfileAssigned === true);
  const userId = user?.id;
  const teamRole = user?.role === "manager";
  const approvalAccess = useMemo(() => ({ leave: decidesLeave, attendance: decidesAttendance, profile: decidesProfile, teamOnly: teamRole, userId, ownCode: employeeCode }),
    [decidesLeave, decidesAttendance, decidesProfile, teamRole, userId, employeeCode]);
  const loadPending = useCallback(() => loadApprovals("pending", approvalAccess), [approvalAccess]);
  const approvals = useLoaded(loadPending, decidesLeave || decidesAttendance || decidesProfile ? "" : "Approving requests is not part of your current access.");

  const activeRole = effectiveRole(user);
  const directory = Boolean(user?.enabledModules?.includes("hrms_core") && can("hrms.employees.view") && activeRole !== "employee");
  const attendanceOn = Boolean(user?.enabledModules?.includes("attendance") && can("hrms.attendance.view"));
  const teamOnly = !directory && user?.role === "manager" && attendanceOn;
  const [people, setPeople] = useState<WallPerson[] | null>(null);
  const [peopleError, setPeopleError] = useState("");
  const [states, setStates] = useState<Map<string, { text: string; tone: string }> | null>(null);
  const peopleOff = !employeeCode ? "No employee record is linked to this login."
    : directory || teamOnly ? "" : "The team list is not available with your current access.";

  useEffect(() => {
    if (peopleOff) return;
    let active = true;
    setPeople(null); setPeopleError(""); setStates(null);
    const load = async () => {
      if (teamOnly) {
        const team = await api<{ items: TeamMember[] }>("/hrms/attendance/team");
        if (!active) return;
        setPeople(team.items.map((person) => ({ ...person, id: person.employee_id })));
        setStates(new Map(team.items.map((person) => [person.employee_id, checkInState(person.status ? { ...person, status: person.status } : undefined)])));
        return;
      }
      const everyone = await fetchActiveManagers();
      const me = everyone.find((person) => person.employee_code === employeeCode);
      const direct = me ? everyone.filter((person) => person.manager_id === me.id) : [];
      if (!active) return;
      setPeople(direct);
      if (!direct.length || !attendanceOn) return;
      // The check-in line is extra: some roles may list people but not their attendance.
      const today = await api<{ items: Array<WallAttendance & { employee_id: string }> }>("/hrms/attendance/records?limit=1000").catch(() => null);
      if (active && today) setStates(new Map(direct.map((person) => [person.id, checkInState(today.items.find((record) => record.employee_id === person.id))])));
    };
    void load().catch((problem) => { if (active) setPeopleError(messageOf(problem, "Could not load reportees.")); });
    return () => { active = false; };
  }, [employeeCode, peopleOff, teamOnly, attendanceOn]);

  return {
    attendance, schedule, leave, balances, documents, me, payslips, approvals, approvalAccess,
    workspaceOff: employeeCode ? "" : "No employee record is linked to this login.",
    canUpload: can("hrms.documents.upload"),
    requestsOff: requestsOff(user) ? REQUESTS_OFF : "",
    canPunch: can("hrms.attendance.punch"), canApplyLeave: !leaveOff && can("hrms.leave.request"),
    team: { people, error: peopleError, off: peopleOff, states, linked: directory, title: teamOnly ? "My team" : "Reportees" },
  };
}
export type MyProfileData = ReturnType<typeof useMyProfileData>;

/** Today's worked time in seconds, including the open session, ticking once a second. */
export function useWorkedSeconds(today: MyAttendance["today_punch"] | undefined) {
  const openSince = today?.open_session_started_at ?? null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!openSince) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [openSince]);
  const completed = useMemo(() => {
    if (!today?.sessions.length) return (today?.completed_minutes ?? 0) * 60;
    let total = 0; let start: number | null = null;
    for (const event of today.sessions) {
      const at = Date.parse(event.punched_at);
      if (event.punch_type === "in") start = at;
      else if (start !== null) { total += (at - start) / 1000; start = null; }
    }
    return total;
  }, [today]);
  return Math.max(0, Math.floor(completed + (openSince ? Math.max(0, (now - Date.parse(openSince)) / 1000) : 0)));
}
