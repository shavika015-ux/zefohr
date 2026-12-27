import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowDownToLine, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, CircleAlert, CircleCheck,
  KeyRound, MoreHorizontal, RefreshCw,
} from "lucide-react";
import { Link } from "wouter";
import { api, apiResponse, downloadBlob } from "../lib/api";
import { useSession } from "../lib/session";
import { LoadingState } from "../components/ui";
import { EmployeeFields } from "../modules/core/pages/employee-profile-tab-content";
import { dayLabel, Reportees, useDismissibleMenu } from "../modules/core/pages/employee-wall-parts";
import { MyActivity } from "./my-activity";
import { useMyProfileData } from "./my-profile-data";
import { MyProfileAbout } from "./my-profile-about";
import { MyWorkTabContent, type MyWorkTab } from "./my-work-tabs";
import { MyIdentityCard, orMissing, TabHeading, type ProfileEmployee as Employee } from "./my-profile-tabs";
import "./profile-page.css";

type Role = { code: string; name: string };
type Profile = {
  id: number | string; full_name: string; email: string; phone: string | null; avatar_url: string | null;
  workspace_name: string | null; account_role: string | null; active_role: string | null;
  active_role_code: string | null; roles: Role[]; permissions: string[]; employee: Employee | null;
  company: { name: string | null; legal_name: string | null; industry: string | null } | null;
  subscription: { plan: string | null; status: string | null; end_date: string | null } | null;
  mfa_enabled: boolean;
};
type SessionRecord = {
  id: number | string; current: boolean; created_at: string; last_seen_at: string;
  ip_address: string | null; device: string | null;
};
type ActivityRecord = { id: number | string; action: string; entity: string | null; created_at: string; ip_address: string | null };
type ActivityResponse = { items: ActivityRecord[]; total: number; offset: number; limit: number };
type SigninRecord = { id: string; created_at: string; ip_address: string | null; device: string | null };
type MoreTab = "access" | "security" | "organization" | "account_log";
type TabId = "activities" | "profile" | MyWorkTab | MoreTab;

const mainTabs: Array<{ id: Exclude<TabId, MoreTab>; label: string }> = [
  { id: "activities", label: "Activities" }, { id: "feeds", label: "Feeds" }, { id: "profile", label: "Profile" },
  { id: "approvals", label: "Approvals" }, { id: "leave", label: "Leave" }, { id: "attendance", label: "Attendance" },
  { id: "time_logs", label: "Time Logs" }, { id: "timesheets", label: "Timesheets" }, { id: "jobs", label: "Jobs" }, { id: "files", label: "Files" },
];

const PAGE_SIZE = 20;
const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
  : "Not provided";
const readable = (value?: string | null) => value?.trim() || "Not provided";
function StateMessage({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  const error = /could not|unavailable|failed/i.test(title);
  return <div className="profile-state" role={error ? "alert" : "status"}><CircleAlert size={19} /><h3>{title}</h3><div className="profile-state-copy">{children}</div>{action}</div>;
}

export function ProfilePage() {
  const session = useSession();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [tab, setTab] = useState<TabId>(() => mainTabs.find((item) => item.id === new URLSearchParams(window.location.search).get("tab"))?.id ?? "activities");
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarSrc, setAvatarSrc] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionBusy, setSessionBusy] = useState<string | null>(null);
  const [signins, setSignins] = useState<SigninRecord[]>([]);
  const [signinsLoading, setSigninsLoading] = useState(false);
  const [signinsError, setSigninsError] = useState("");
  const [activity, setActivity] = useState<ActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [activityPage, setActivityPage] = useState(0);
  const [passwordForm, setPasswordForm] = useState({ current_password: "", new_password: "", confirm: "" });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [mfaPassword, setMfaPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaSecret, setMfaSecret] = useState("");
  const [mfaUri, setMfaUri] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryProof, setRecoveryProof] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const isSuperAdmin = profile?.active_role_code === "super_admin";
  const moreTabs: Array<{ id: MoreTab; label: string }> = [
    { id: "access", label: "Roles & access" },
    ...(isSuperAdmin ? [
      { id: "security" as const, label: "Security" },
      { id: "organization" as const, label: "Organization & plan" },
      { id: "account_log" as const, label: "Account activity log" },
    ] : []),
  ];
  const actionsRef = useDismissibleMenu();
  const moreRef = useDismissibleMenu();
  const photoRef = useRef<HTMLInputElement>(null);
  const data = useMyProfileData(profile?.employee?.employee_code);
  const { team } = data;

  const loadProfile = useCallback(async () => {
    setProfileError("");
    try {
      const result = await api<{ user: Profile }>("/auth/profile");
      setProfile(result.user);
      setFullName(result.user.full_name ?? "");
      setPhone(result.user.phone ?? "");
      setProfileLoading(false);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "Could not load your profile.");
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => { void loadProfile(); }, [loadProfile]);
  useEffect(() => {
    if (["security", "organization", "account_log"].includes(tab) && !isSuperAdmin) setTab("activities");
  }, [isSuperAdmin, tab]);
  useEffect(() => {
    let current = true;
    let objectUrl = "";
    if (!profile?.avatar_url) { setAvatarSrc(""); return; }
    apiResponse("/auth/profile/avatar").then(response => response.blob()).then(blob => {
      if (!current) return;
      objectUrl = URL.createObjectURL(blob);
      setAvatarSrc(objectUrl);
    }).catch(() => { if (current) setAvatarSrc(""); });
    return () => { current = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [profile?.avatar_url]);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true); setSessionsError("");
    try {
      const result = await api<{ items: SessionRecord[] }>("/auth/profile/sessions");
      setSessions(result.items ?? []);
    } catch (error) {
      setSessionsError(error instanceof Error ? error.message : "Could not load active sessions.");
    } finally { setSessionsLoading(false); }
  }, []);

  const loadActivity = useCallback(async (offset = 0, dates = { from: fromDate, to: toDate }) => {
    setActivityLoading(true); setActivityError("");
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (dates.from) query.set("from", dates.from);
    if (dates.to) query.set("to", dates.to);
    try {
      const result = await api<ActivityResponse>(`/auth/profile/activity?${query.toString()}`);
      setActivity(result);
      setActivityPage(Math.floor((result.offset ?? offset) / PAGE_SIZE));
    } catch (error) {
      setActivityError(error instanceof Error ? error.message : "Could not load activity.");
    } finally { setActivityLoading(false); }
  }, [fromDate, toDate]);
  const loadSignins = useCallback(async () => {
    setSigninsLoading(true); setSigninsError("");
    try {
      const result = await api<{ items: SigninRecord[] }>("/auth/profile/signins?limit=20");
      setSignins(result.items ?? []);
    } catch (error) {
      setSigninsError(error instanceof Error ? error.message : "Could not load sign-in history.");
    } finally { setSigninsLoading(false); }
  }, []);

  useEffect(() => {
    if (tab === "security" && isSuperAdmin) {
      void loadSessions();
      void loadActivity(0);
      void loadSignins();
    } else if (tab === "account_log" && isSuperAdmin) void loadActivity(activityPage * PAGE_SIZE);
    // Resource fetches are intentionally triggered only when their tab is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isSuperAdmin]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault(); setSavingProfile(true); setNotice(null);
    try {
      await apiResponse("/auth/profile", {
        method: "PATCH", body: JSON.stringify({ full_name: fullName.trim(), phone: phone.trim() || null }),
      });
      await loadProfile();
      void data.me.reload();
      await session.reload(true);
      setEditing(false); setNotice({ kind: "success", text: "Your profile details have been saved." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not save your profile." });
    } finally { setSavingProfile(false); }
  };

  const uploadAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!["image/png","image/jpeg"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setNotice({ kind: "error", text: "Choose a PNG or JPEG image up to 2 MB." });
      return;
    }
    setAvatarBusy(true); setNotice(null);
    try {
      await apiResponse("/auth/profile/avatar", { method: "POST", body: file, headers: {
        "Content-Type": "application/octet-stream", "X-File-Name": file.name, "X-File-Media-Type": file.type,
      } });
      await loadProfile();
      setNotice({ kind: "success", text: "Your profile photo has been updated." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not upload your photo." });
    } finally { setAvatarBusy(false); }
  };

  const revokeSession = async (id: string | number) => {
    if (!window.confirm("Revoke this session? That device will need to sign in again.")) return;
    setSessionBusy(String(id)); setNotice(null);
    try { await apiResponse(`/auth/profile/sessions/${encodeURIComponent(String(id))}`, { method: "DELETE" }); await loadSessions(); setNotice({ kind: "success", text: "The session has been revoked." }); }
    catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not revoke that session." }); }
    finally { setSessionBusy(null); }
  };

  const revokeOthers = async () => {
    if (!window.confirm("Sign out every other active session?")) return;
    setSessionBusy("others"); setNotice(null);
    try { await apiResponse("/auth/profile/sessions/revoke-others", { method: "POST" }); await loadSessions(); setNotice({ kind: "success", text: "Other sessions have been signed out." }); }
    catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not sign out other sessions." }); }
    finally { setSessionBusy(null); }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault(); setNotice(null);
    if (passwordForm.new_password !== passwordForm.confirm) { setNotice({ kind: "error", text: "The new password and confirmation do not match." }); return; }
    setPasswordBusy(true);
    try {
      await apiResponse("/auth/profile/password", { method: "POST", body: JSON.stringify({
        current_password: passwordForm.current_password, new_password: passwordForm.new_password,
      }) });
      setPasswordForm({ current_password: "", new_password: "", confirm: "" });
      setNotice({ kind: "success", text: "Your password has been changed. Sign in again to continue." });
      window.setTimeout(() => void session.reload(),1200);
    } catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not change your password." }); }
    finally { setPasswordBusy(false); }
  };

  const enrollMfa = async (event: FormEvent) => {
    event.preventDefault(); setMfaError(""); setMfaBusy(true);
    try {
      const result = await api<{ secret: string; otpauth_uri: string }>("/auth/profile/mfa/enroll", {
        method: "POST", body: JSON.stringify({ current_password: mfaPassword }),
      });
      setMfaSecret(result.secret);
      setMfaUri(result.otpauth_uri);
    } catch (error) { setMfaError(error instanceof Error ? error.message : "Could not start authenticator setup."); }
    finally { setMfaBusy(false); }
  };

  const verifyMfa = async (event: FormEvent) => {
    event.preventDefault(); setMfaError(""); setMfaBusy(true);
    try {
      const result = await api<{ recovery_codes: string[] }>("/auth/profile/mfa/verify", {
        method: "POST", body: JSON.stringify({ code: mfaCode }),
      });
      setRecoveryCodes(result.recovery_codes ?? []);
      setMfaSecret(""); setMfaUri(""); setMfaCode(""); setMfaPassword("");
      await loadProfile(); setNotice({ kind: "success", text: "Authenticator verification is enabled for your account." });
    } catch (error) { setMfaError(error instanceof Error ? error.message : "That verification code could not be confirmed."); }
    finally { setMfaBusy(false); }
  };

  const regenerateRecoveryCodes = async (event: FormEvent) => {
    event.preventDefault(); setMfaError(""); setRecoveryBusy(true);
    try {
      const result = await api<{ recovery_codes: string[] }>("/auth/profile/mfa/recovery-codes", {
        method: "POST",
        body: JSON.stringify({ current_password: recoveryPassword, code: recoveryProof }),
      });
      setRecoveryCodes(result.recovery_codes ?? []);
      setRecoveryPassword(""); setRecoveryProof("");
      setNotice({ kind: "success", text: "New recovery codes are ready. Previous unused codes no longer work." });
    } catch (error) { setMfaError(error instanceof Error ? error.message : "Could not generate new recovery codes."); }
    finally { setRecoveryBusy(false); }
  };

  const downloadRecoveryCodes = () => {
    if (!recoveryCodes.length) return;
    const content = `ZefoHR recovery codes\nEach code can be used once.\n\n${recoveryCodes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = "zefohr-recovery-codes.txt"; link.click();
    URL.revokeObjectURL(url);
  };

  const disableMfa = async (event: FormEvent) => {
    event.preventDefault(); setMfaError(""); setMfaBusy(true);
    try {
      await apiResponse("/auth/profile/mfa/disable", { method: "POST", body: JSON.stringify({ current_password: mfaPassword, code: mfaCode }) });
      setMfaPassword(""); setMfaCode(""); setRecoveryCodes([]); await loadProfile();
      setNotice({ kind: "success", text: "Authenticator verification has been disabled." });
    } catch (error) { setMfaError(error instanceof Error ? error.message : "Could not disable authenticator verification."); }
    finally { setMfaBusy(false); }
  };

  const exportActivity = async () => {
    setNotice(null);
    try {
      let offset = 0;
      let total = Infinity;
      const all: ActivityRecord[] = [];
      while (offset < total) {
        const params = new URLSearchParams({ limit: "200", offset: String(offset) });
        if (fromDate) params.set("from", fromDate);
        if (toDate) params.set("to", toDate);
        const result = await api<ActivityResponse>(`/auth/profile/activity?${params.toString()}`);
        all.push(...(result.items ?? []));
        total = result.total ?? all.length;
        if (!result.items?.length) break;
        offset += result.items.length;
      }
      const quote = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
      const rows = [["Timestamp", "Action", "Entity", "IP address"], ...all.map(item => [item.created_at, item.action, item.entity ?? "", item.ip_address ?? ""])];
      downloadBlob(new Blob([rows.map(row => row.map(quote).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }), "zefohr-activity.csv");
      setNotice({ kind: "success", text: `${all.length} activity records exported.` });
    } catch (error) { setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not export activity." }); }
  };

  const runDateFilter = (event: FormEvent) => {
    event.preventDefault(); setActivityPage(0); void loadActivity(0, { from: fromDate, to: toDate });
  };

  if (profileLoading) return <LoadingState label="Loading your profile…" />;
  if (!profile) return <section className="profile-page"><h1>My profile</h1><StateMessage title="Profile could not be loaded">{profileError || "Your profile is not available right now."}</StateMessage><button className="profile-button primary" type="button" onClick={() => { setProfileLoading(true); void loadProfile(); }}><RefreshCw size={14} /> Try again</button></section>;

  const displayName = profile.full_name || session.user?.fullName || "Your profile";
  const employee = profile.employee;
  const roleText = profile.active_role || profile.account_role || "Role not set";
  const openTab = (next: TabId) => { setTab(next); setNotice(null); if (moreRef.current) moreRef.current.open = false;
    document.getElementById(`profile-tab-${next}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const startEditing = () => {
    setFullName(profile.full_name ?? ""); setPhone(profile.phone ?? "");
    openTab("profile"); setEditing(true);
    if (actionsRef.current) actionsRef.current.open = false;
  };
  const choosePhoto = () => { photoRef.current?.click(); if (actionsRef.current) actionsRef.current.open = false; };
  const onTabKey = (event: KeyboardEvent) => {
    const current = mainTabs.findIndex((item) => item.id === tab);
    const next = event.key === "ArrowRight" ? (current + 1) % mainTabs.length
      : event.key === "ArrowLeft" ? (current - 1 + mainTabs.length) % mainTabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? mainTabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    document.getElementById(`profile-tab-${mainTabs[next].id}`)?.focus();
    openTab(mainTabs[next].id);
  };
  const inMore = moreTabs.find((item) => item.id === tab);
  const renderSessions = () => {
    if (sessionsLoading) return <div className="profile-skeleton" aria-label="Loading sessions"><span /><span /></div>;
    if (sessionsError) return <StateMessage title="Sessions could not be loaded">{sessionsError}<button className="profile-button" type="button" onClick={() => void loadSessions()}>Retry sessions</button></StateMessage>;
    if (!sessions.length) return <StateMessage title="No active sessions">There are no session records to display.</StateMessage>;
    return <div className="profile-data-table-wrap"><table className="profile-table"><thead><tr><th>Device</th><th>Last seen</th><th>Started</th><th>Network</th><th>Action</th></tr></thead><tbody>{sessions.map(item => <tr key={item.id}>
      <td><strong>{readable(item.device)}</strong>{item.current && <small><span className="profile-current-tag">This session</span></small>}</td>
      <td>{dateTime(item.last_seen_at)}</td><td>{dateTime(item.created_at)}</td><td>{readable(item.ip_address)}</td>
      <td>{item.current ? <span className="profile-current-tag">Current</span> : <button className="profile-button danger" type="button" disabled={sessionBusy === String(item.id)} onClick={() => void revokeSession(item.id)}>{sessionBusy === String(item.id) ? "Revoking…" : "Revoke"}</button>}</td>
    </tr>)}</tbody></table></div>;
  };
  const renderActivity = (securityPreview = false) => {
    if (activityLoading) return <div className="profile-skeleton" aria-label="Loading activity"><span /><span /></div>;
    if (activityError) return <StateMessage title="Activity could not be loaded">{activityError}<button className="profile-button" type="button" onClick={() => void loadActivity(securityPreview ? 0 : activityPage * PAGE_SIZE)}>Retry activity</button></StateMessage>;
    if (!activity?.items?.length) return <StateMessage title="No activity found">{fromDate || toDate ? "No records match these dates. Adjust the date range and try again." : "There is no account activity to display for this period."}</StateMessage>;
    return <><div className="profile-data-table-wrap"><table className="profile-table"><thead><tr><th>When</th><th>Activity</th><th>Related item</th><th>IP address</th></tr></thead><tbody>{activity.items.map(item => <tr key={item.id}><td>{dateTime(item.created_at)}</td><td><strong>{readable(item.action)}</strong></td><td>{readable(item.entity)}</td><td>{readable(item.ip_address)}</td></tr>)}</tbody></table></div>
      {!securityPreview && <div className="profile-pagination"><span>{activity.total ? `${activity.offset + 1}–${Math.min(activity.offset + activity.items.length, activity.total)} of ${activity.total}` : "No records"}</span><div>
        <button className="profile-button" type="button" disabled={activityPage === 0 || activityLoading} onClick={() => void loadActivity(Math.max(0, activityPage - 1) * PAGE_SIZE)}><ChevronLeft size={13} /> Previous</button>
        <button className="profile-button" type="button" disabled={activity.offset + activity.items.length >= activity.total || activityLoading} onClick={() => void loadActivity((activityPage + 1) * PAGE_SIZE)}>Next <ChevronRight size={13} /></button>
      </div></div>}
    </>;
  };
  const renderSignins = () => {
    if (signinsLoading) return <div className="profile-skeleton" aria-label="Loading sign-in history"><span /><span /></div>;
    if (signinsError) return <StateMessage title="Sign-in history could not be loaded">{signinsError}<button className="profile-button" type="button" onClick={() => void loadSignins()}>Retry sign-in history</button></StateMessage>;
    if (!signins.length) return <StateMessage title="No sign-ins recorded">Successful sign-ins will appear here after account access is recorded.</StateMessage>;
    return <div className="profile-data-table-wrap"><table className="profile-table"><thead><tr><th>When</th><th>Device</th><th>IP address</th></tr></thead><tbody>{signins.map(item => <tr key={item.id}><td>{dateTime(item.created_at)}</td><td>{readable(item.device)}</td><td>{readable(item.ip_address)}</td></tr>)}</tbody></table></div>;
  };

  return <section className="employee-wall profile-page" aria-label="My profile">
    <div className="employee-wall-bar is-end">
      <details className="employee-wall-menu" ref={actionsRef}>
        <summary className="employee-wall-action" aria-label="Profile actions"><MoreHorizontal size={17} /></summary>
        <div>
          <button type="button" onClick={startEditing}>Edit profile</button>
          <button type="button" disabled={avatarBusy} onClick={choosePhoto}>{avatarBusy ? "Uploading…" : avatarSrc ? "Change photo" : "Add photo"}</button>
        </div>
      </details>
      <input ref={photoRef} type="file" accept="image/png,image/jpeg" aria-label="Profile photo" hidden onChange={event => void uploadAvatar(event)} />
    </div>

    <div className="employee-wall-grid">
      <aside className="employee-wall-side">
        <MyIdentityCard name={displayName} code={employee?.employee_code} role={employee?.job_title || roleText} avatarSrc={avatarSrc} data={data} />
        <Reportees title={team.title} people={team.off ? [] : team.people} error={team.error} linked={team.linked}
          emptyText={team.off || "No one reports to you."} stateOf={team.states ? person => team.states!.get(person.id) ?? { text: "", tone: "out" } : undefined} />
      </aside>

      <div className="employee-wall-main">
        <div className="employee-wall-card employee-wall-tabs">
          <div role="tablist" aria-label="My profile sections">
            {mainTabs.map(({ id, label }, index) => <button key={id} type="button" role="tab" id={`profile-tab-${id}`} aria-controls="profile-panel" aria-selected={tab === id}
              tabIndex={tab === id || (inMore && index === 0) ? 0 : -1} onKeyDown={onTabKey} onClick={() => openTab(id)}>{label}</button>)}
          </div>
          <details className="employee-wall-menu" ref={moreRef}>
            <summary className={inMore ? "is-current" : undefined}>More <MoreHorizontal size={15} aria-hidden="true" /></summary>
            <div>{moreTabs.map(({ id, label }) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => openTab(id)}>{label}</button>)}</div>
          </details>
        </div>

        <section className={inMore ? "employee-wall-card employee-wall-content" : "my-activity"} id="profile-panel" role="tabpanel" aria-label={inMore?.label ?? mainTabs.find(item => item.id === tab)?.label}>
          {(notice || profileError) && <div className={`profile-banner ${notice?.kind ?? ""}`} role={notice && notice.kind !== "error" ? "status" : "alert"}>{notice?.kind === "success" ? <CircleCheck size={16} /> : <CircleAlert size={16} />}{notice?.text ?? profileError}</div>}

          {tab === "activities" && <MyActivity name={displayName} data={data} />}

          {tab === "profile" && <MyProfileAbout email={profile.email} phone={profile.phone} workspace={profile.workspace_name} role={roleText} data={data} onEdit={startEditing}
            editor={editing && <form className="profile-edit-form" onSubmit={event => void saveProfile(event)}>
              <div className="profile-form-grid">
                <label className="profile-field">Full name<input autoComplete="name" required maxLength={160} value={fullName} onChange={event => setFullName(event.target.value)} /></label>
                <label className="profile-field">Email address<input type="email" value={profile.email} readOnly aria-describedby="profile-email-note" /><small id="profile-email-note">Email is managed by your sign-in account.</small></label>
                <label className="profile-field">Phone number<input type="tel" autoComplete="tel" maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} placeholder="Add a contact number" /></label>
              </div>
              <div className="profile-form-actions"><button className="profile-button primary" type="submit" disabled={savingProfile}>{savingProfile ? "Saving…" : "Save changes"}</button><button className="profile-button" type="button" disabled={savingProfile} onClick={() => setEditing(false)}>Cancel</button></div>
            </form>} />}

          {mainTabs.some(item => item.id === tab) && tab !== "activities" && tab !== "profile" && <MyWorkTabContent tab={tab as MyWorkTab} data={data} />}

          {tab === "access" && <>
            <TabHeading title="Roles & access" />
            <section className="employee-profile-category"><h3>Roles</h3>
              <EmployeeFields fields={[{ label: "Active role", value: roleText }, ...(profile.roles ?? []).map(role => ({ label: role.code, value: orMissing(role.name) }))]} />
            </section>
            <section className="employee-profile-category"><h3>Permissions</h3>
              {profile.permissions?.length ? <div className="profile-permission-list">{profile.permissions.map(permission => <span className="profile-permission" key={permission}>{permission}</span>)}</div> : <p className="muted-copy">No permissions are assigned to this account.</p>}
            </section>
          </>}

          {tab === "security" && isSuperAdmin && <div><TabHeading title="Security" />
            <div className="profile-subpanel">
              <div className="profile-subpanel-head"><div><h3>Password</h3><p>Choose a strong password you do not use elsewhere.</p></div><KeyRound size={17} color="#6c7c97" /></div>
              <form className="profile-edit-form" onSubmit={event => void changePassword(event)}>
                <div className="profile-form-grid">
                  <label className="profile-field">Current password<input type="password" autoComplete="current-password" required value={passwordForm.current_password} onChange={event => setPasswordForm({ ...passwordForm, current_password: event.target.value })} /></label>
                  <label className="profile-field">New password<input type="password" autoComplete="new-password" required minLength={12} value={passwordForm.new_password} onChange={event => setPasswordForm({ ...passwordForm, new_password: event.target.value })} /><small>Use at least 12 characters, including uppercase and lowercase letters and a number.</small></label>
                  <label className="profile-field">Confirm new password<input type="password" autoComplete="new-password" required value={passwordForm.confirm} onChange={event => setPasswordForm({ ...passwordForm, confirm: event.target.value })} /></label>
                </div><div className="profile-form-actions"><button className="profile-button primary" type="submit" disabled={passwordBusy}>{passwordBusy ? "Updating…" : "Update password"}</button></div>
              </form>
            </div>
            <div className="profile-subpanel">
              <div className="profile-subpanel-head"><div><h3>Authenticator verification</h3><p>Add a time-based authenticator as an extra sign-in check.</p></div><span className="profile-chip role">{profile.mfa_enabled ? "Enabled" : "Not enabled"}</span></div>
              <p className="profile-recovery-help">If you lose your authenticator, use a recovery code at sign in. Each code works once. Save the codes when they are shown; they cannot be viewed again.</p>
              {mfaError && <p className="profile-banner" role="alert"><CircleAlert size={14} />{mfaError}</p>}
              {!profile.mfa_enabled && !mfaSecret && <form className="profile-inline-form" onSubmit={event => void enrollMfa(event)}>
                <label className="profile-field">Confirm your password<input type="password" autoComplete="current-password" required value={mfaPassword} onChange={event => setMfaPassword(event.target.value)} /></label>
                <button className="profile-button primary" type="submit" disabled={mfaBusy}>{mfaBusy ? "Preparing…" : "Set up authenticator"}</button>
              </form>}
              {mfaSecret && <><div className="profile-secret"><label htmlFor="mfa-secret">Authenticator setup key</label><code id="mfa-secret">{mfaSecret}</code><p>Enter this key in your authenticator app, then enter the current six-digit code below. Keep the key private.</p>{mfaUri && <a className="text-link" href={mfaUri}>Open authenticator app</a>}</div><form className="profile-inline-form" onSubmit={event => void verifyMfa(event)}>
                <label className="profile-field">Verification code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={mfaCode} onChange={event => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
                <button className="profile-button primary" type="submit" disabled={mfaBusy}>{mfaBusy ? "Verifying…" : "Verify and enable"}</button>
              </form></>}
              {profile.mfa_enabled && <form className="profile-inline-form" onSubmit={event => void disableMfa(event)}>
                <label className="profile-field">Current password<input type="password" autoComplete="current-password" required value={mfaPassword} onChange={event => setMfaPassword(event.target.value)} /></label>
                <label className="profile-field">Authenticator or recovery code<input type="text" autoComplete="one-time-code" maxLength={39} placeholder="Six digits or XXXX-XXXX-…" required value={mfaCode} onChange={event => setMfaCode(event.target.value.toUpperCase().replace(/[^A-F0-9-]/g, "").slice(0, 39))} /></label>
                <button className="profile-button danger" type="submit" disabled={mfaBusy}>{mfaBusy ? "Disabling…" : "Disable authenticator"}</button>
              </form>}
              {recoveryCodes.length > 0 && <div className="profile-recovery-codes" role="status">
                <div><h4>Save these recovery codes now</h4><p>They are shown only once. Anyone with a code can sign in to your account, so keep them somewhere private.</p></div>
                <ul>{recoveryCodes.map(code => <li key={code}>{code}</li>)}</ul>
                <div className="profile-form-actions">
                  <button className="profile-button primary" type="button" onClick={downloadRecoveryCodes}><ArrowDownToLine size={13} />Download codes</button>
                  <button className="profile-button" type="button" onClick={() => setRecoveryCodes([])}>Hide codes</button>
                </div>
              </div>}
              {profile.mfa_enabled && <form className="profile-inline-form" onSubmit={event => void regenerateRecoveryCodes(event)}>
                <label className="profile-field">Confirm your password<input type="password" autoComplete="current-password" required value={recoveryPassword} onChange={event => setRecoveryPassword(event.target.value)} /></label>
                <label className="profile-field">Authenticator or recovery code<input type="text" autoComplete="one-time-code" maxLength={39} placeholder="Six digits or XXXX-XXXX-…" required value={recoveryProof} onChange={event => setRecoveryProof(event.target.value.toUpperCase().replace(/[^A-F0-9-]/g, "").slice(0, 39))} /></label>
                <button className="profile-button" type="submit" disabled={recoveryBusy}>{recoveryBusy ? "Generating…" : "Generate new recovery codes"}</button>
                <small>Generating a new set replaces every unused recovery code.</small>
              </form>}
            </div>
            <div className="profile-subpanel">
              <div className="profile-subpanel-head"><div><h3>Signed-in sessions</h3><p>Review devices and remotely revoke sessions you no longer recognize.</p></div><button className="profile-button" type="button" onClick={() => void loadSessions()} disabled={sessionsLoading}><RefreshCw size={13} /> Refresh</button></div>
              {sessions.length > 1 && !sessionsLoading && !sessionsError && <div className="profile-session-actions"><button className="profile-button danger" type="button" onClick={() => void revokeOthers()} disabled={sessionBusy === "others"}>{sessionBusy === "others" ? "Signing out…" : "Sign out other sessions"}</button></div>}
              {renderSessions()}
            </div>
            <div className="profile-subpanel">
              <div className="profile-subpanel-head"><div><h3>Recent sign-in activity</h3><p>Latest activity available for this account.</p></div></div>
              {renderSignins()}
            </div>
          </div>}

          {tab === "organization" && isSuperAdmin && <div><TabHeading title="Organization & plan" />
            {profile.company ? <EmployeeFields fields={[
              { label: "Company", value: orMissing(profile.company.name) }, { label: "Legal name", value: orMissing(profile.company.legal_name) },
              { label: "Industry", value: orMissing(profile.company.industry) },
            ]} /> : <StateMessage title="Organization details not provided">No company details were returned for this workspace.</StateMessage>}
            <div className="profile-subpanel"><div className="profile-subpanel-head"><div><h3>Subscription</h3><p>Plan information currently available to this account.</p></div></div>
              {profile.subscription ? <EmployeeFields fields={[
                { label: "Plan", value: orMissing(profile.subscription.plan) }, { label: "Status", value: orMissing(profile.subscription.status) },
                { label: "Period end", value: profile.subscription.end_date ? dayLabel(profile.subscription.end_date) : "Not recorded" },
              ]} /> : <StateMessage title="Plan details not provided">No subscription information was returned.</StateMessage>}
            </div>
            <div className="profile-subpanel"><div className="profile-subpanel-head"><div><h3>Workspace destinations</h3><p>Open an existing workspace page for more detail.</p></div></div>
              <div className="profile-organization-links">
                <Link className="profile-org-link" href="/subscription">Subscription <ArrowRight size={14} /></Link>
                <Link className="profile-org-link" href="/payments">Payments <ArrowRight size={14} /></Link>
                <Link className="profile-org-link" href="/settings/account">Manage Account <ArrowRight size={14} /></Link>
              </div>
            </div>
          </div>}

          {tab === "account_log" && isSuperAdmin && <div><TabHeading title="Account activity log"><button className="profile-button" type="button" onClick={() => void exportActivity()} disabled={activityLoading}><ArrowDownToLine size={14} /> Export CSV</button></TabHeading>
            <form className="profile-filterbar" onSubmit={runDateFilter}>
              <label className="profile-field">From date<input type="date" value={fromDate} max={toDate || undefined} onChange={event => setFromDate(event.target.value)} /></label>
              <label className="profile-field">To date<input type="date" value={toDate} min={fromDate || undefined} onChange={event => setToDate(event.target.value)} /></label>
              <button className="profile-button primary" type="submit" disabled={activityLoading}><CalendarDays size={13} /> Apply dates</button>
            </form>
            {renderActivity()}
          </div>}
        </section>
      </div>
    </div>
  </section>;
}

export default ProfilePage;
