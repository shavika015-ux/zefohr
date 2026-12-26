import { useEffect, useState, type FormEvent } from "react";
import { CirclePlus, History, Mail, Search, ShieldCheck, UserRound, X } from "lucide-react";
import { api } from "../lib/api";
import { EmptyState, LoadingState } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";

type Role = "owner" | "admin" | "hr_admin" | "payroll_admin" | "manager" | "employee";
type AssignableRole = Exclude<Role, "owner" | "admin">;
type RoleCode = string;
type Permission = { code: string; moduleCode: string; label: string; group: string };
type ManagedRole = {
  code: RoleCode;
  name: string;
  description: string;
  assignable: boolean;
  is_custom: boolean;
  base_role: AssignableRole;
  permissions: string[];
  maximum_permission_codes: string[];
};
type RoleCatalog = {
  roles: ManagedRole[];
  permissions: Permission[];
  assignable_user_permissions: Permission[];
};
type UserAccess = { user_id: string; explicitly_assigned: boolean; permission_codes: string[] };
type UserAccessHistory = {
  items: Array<{
    actor_name: string;
    action: string;
    changed_at: string;
    changes_recorded: boolean;
    added_permission_codes: string[];
    removed_permission_codes: string[];
  }>;
};
type MemberStatus = "pending" | "active" | "locked" | "disabled";
type TeamMember = {
  id: string;
  full_name: string;
  email: string;
  role: Role;
  role_codes?: string[];
  status: MemberStatus;
  created_at: string;
  has_password: boolean;
};
type Page = { items: TeamMember[]; next_cursor: string | null };
type AuditPage = {
  items: Array<{
    id:string;action:string;entity:string;entity_id:string|null;actor_name:string;created_at:string;
    before_permission_codes:string[]|null;after_permission_codes:string[]|null;
  }>;
  total:number;page:number;page_size:number;
};
type InviteForm = {
  full_name: string;
  email: string;
  role_codes: string[];
  permission_codes: string[];
};

const moduleLabels: Record<string, string> = {
  hrms_core: "HRMS",
  attendance: "Attendance & Leave",
  payroll: "Payroll",
};

function PermissionPicker({
  permissions,
  selected,
  onChange,
  disabled = false,
}: {
  permissions: Permission[];
  selected: string[];
  onChange: (codes: string[]) => void;
  disabled?: boolean;
}) {
  const modules = permissions.reduce<Record<string, Record<string, Permission[]>>>((result, permission) => {
    const groups = result[permission.moduleCode] ??= {};
    (groups[permission.group] ??= []).push(permission);
    return result;
  }, {});
  const toggle = (codes: string[], checked: boolean) => {
    const selectedSet = new Set(selected);
    codes.forEach((code) => checked ? selectedSet.add(code) : selectedSet.delete(code));
    onChange([...selectedSet]);
  };
  return <div className="user-access-picker">
    {Object.entries(modules).map(([moduleCode, groups]) => {
      const modulePermissions = Object.values(groups).flat();
      const moduleSelected = modulePermissions.filter((permission) => selected.includes(permission.code)).length;
      return <section className="user-access-module" key={moduleCode}>
        <header>
          <div><strong>{moduleLabels[moduleCode] ?? moduleCode}</strong><small>{moduleSelected} of {modulePermissions.length} permissions</small></div>
          <button type="button" className="text-button" disabled={disabled}
            onClick={() => toggle(modulePermissions.map((permission) => permission.code), moduleSelected !== modulePermissions.length)}>
            {moduleSelected === modulePermissions.length ? "Clear module" : "Select module"}
          </button>
        </header>
        {Object.entries(groups).map(([group, items]) => {
          const groupSelected = items.filter((permission) => selected.includes(permission.code)).length;
          return <div className="user-access-submodule" key={group}>
            <div className="user-access-submodule-heading">
              <strong>{group}</strong>
              <button type="button" className="text-button" disabled={disabled}
                onClick={() => toggle(items.map((permission) => permission.code), groupSelected !== items.length)}>
                {groupSelected === items.length ? "Clear" : "Select"}
              </button>
            </div>
            <div className="user-access-permissions">
              {items.map((permission) => <label key={permission.code}>
                <input type="checkbox" checked={selected.includes(permission.code)} disabled={disabled}
                  onChange={(event) => toggle([permission.code], event.target.checked)} />
                <span>{permission.label}</span>
              </label>)}
            </div>
          </div>;
        })}
      </section>;
    })}
  </div>;
}

const builtInRoles: Array<{ value: RoleCode; label: string }> = [
  { value: "hr_admin", label: "HR administrator" },
  { value: "payroll_admin", label: "Payroll administrator" },
  { value: "manager", label: "Manager" },
  { value: "employee", label: "Employee" },
];
const statusLabels: Record<MemberStatus, string> = {
  pending: "Invitation pending",
  active: "Active",
  locked: "Locked",
  disabled: "Inactive",
};

const formatDate = (value: string) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));

const formatDateTime = (value: string) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));

const permissionsForRoles = (catalog: RoleCatalog | null, roleCodes: RoleCode[]) =>
  [...new Set(roleCodes.flatMap((code) => catalog?.roles.find((item) => item.code === code)?.permissions ?? []))];

const roleCodesForMember = (member: TeamMember): RoleCode[] => {
  if (member.role_codes?.length) return member.role_codes;
  return builtInRoles.some((role) => role.value === member.role) ? [member.role as RoleCode] : [];
};

type TeamUsersTab = "roles" | "permissions" | "audit";

export function TeamUsersPage({ initialTab = "roles" }: { initialTab?: TeamUsersTab } = {}) {
  const [page, setPage] = useState<Page | null>(null);
  const [roleCatalog, setRoleCatalog] = useState<RoleCatalog | null>(null);
  const [savedRolePermissions, setSavedRolePermissions] = useState<Record<RoleCode, string[]>>({} as Record<RoleCode, string[]>);
  const [activeTab, setActiveTab] = useState<TeamUsersTab>(initialTab);
  const roleUserCounts = page ? Object.fromEntries(
    (roleCatalog?.roles ?? []).map(role => [role.code, page.items.filter(m => roleCodesForMember(m).includes(role.code)).length])
  ) : {};
  const roleHasModule = (role: ManagedRole, moduleCode: string) =>
    role.permissions.some(code => roleCatalog?.permissions.some(p => p.code === code && p.moduleCode === moduleCode) ?? false);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<InviteForm>({
    full_name: "",
    email: "",
    role_codes: ["employee"],
    permission_codes: [],
  });
  const [draftRoles, setDraftRoles] = useState<Record<string, RoleCode[]>>({});
  const [showInvite, setShowInvite] = useState(false);
  const [editingAccessId, setEditingAccessId] = useState<string | null>(null);
  const [accessHistoryId, setAccessHistoryId] = useState<string | null>(null);
  const [accessHistory, setAccessHistory] = useState<UserAccessHistory | null>(null);
  const [accessHistoryLoading, setAccessHistoryLoading] = useState(false);
  const [accessDraft, setAccessDraft] = useState<string[]>([]);
  const [accessOriginal, setAccessOriginal] = useState<string[]>([]);
  const [accessWasExplicit, setAccessWasExplicit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingCustomRole, setEditingCustomRole] = useState<string | null>(null);
  const [customRoleForm, setCustomRoleForm] = useState<{
    name: string;
    description: string;
    base_role: AssignableRole;
    permission_codes: string[];
  }>({ name: "", description: "", base_role: "employee", permission_codes: [] });
  const [auditPage,setAuditPage]=useState<AuditPage|null>(null);
  const [auditPageNumber,setAuditPageNumber]=useState(1);
  const [auditSearch,setAuditSearch]=useState("");
  const [auditLoading,setAuditLoading]=useState(false);

  const assignableRoles = roleCatalog?.roles
    .filter((role) => role.assignable)
    .map((role) => ({ value: role.code, label: role.name }))
    ?? builtInRoles;

  const load = async (cursor?: string, append = false) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (search.trim()) params.set("search", search.trim());
      if (cursor) params.set("cursor", cursor);
      const result = await api<Page>(`/hrms/users?${params.toString()}`);
      setPage((previous) =>
        append && previous
          ? { ...result, items: [...previous.items, ...result.items] }
          : result,
      );
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load workspace users.");
    } finally {
      setLoading(false);
    }
  };

  const loadRoles = async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<RoleCatalog>("/hrms/users/roles");
      setRoleCatalog(result);
      setSavedRolePermissions(Object.fromEntries(result.roles.map((role) => [role.code, role.permissions])) as Record<RoleCode, string[]>);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load role permissions.");
    } finally {
      setLoading(false);
    }
  };

  const loadAudit = async(pageNumber=auditPageNumber,searchTerm=auditSearch)=>{
    setAuditLoading(true);setError("");
    try{
      const params=new URLSearchParams({page:String(pageNumber),page_size:"25"});
      if(searchTerm.trim())params.set("search",searchTerm.trim());
      const result=await api<AuditPage>(`/hrms/users/audit?${params}`);
      setAuditPage(result);setAuditPageNumber(pageNumber);
    }catch(problem){setAuditPage(null);setError(problem instanceof Error?problem.message:"Could not load the access audit log.");}
    finally{setAuditLoading(false);}
  };

  useEffect(() => {
    void load();
    void loadRoles();
  }, []);

  useEffect(() => {
    if (showInvite && roleCatalog && form.permission_codes.length === 0 &&
        permissionsForRoles(roleCatalog, form.role_codes).length > 0) {
      setForm((current) => ({
        ...current,
        permission_codes: permissionsForRoles(roleCatalog, current.role_codes),
      }));
    }
  }, [showInvite, roleCatalog, form.role_codes]);

  const saveRolePermissions = async (role: ManagedRole) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/users/roles/${role.code}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ permission_codes: role.permissions }),
      });
      setNotice(`${role.name} permissions were updated.`);
      await loadRoles();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save role permissions.");
    } finally {
      setBusy(false);
    }
  };

  const permissionsAllowedForBase = (baseRole: AssignableRole) =>
    roleCatalog?.roles.find((role) => role.code === baseRole)?.maximum_permission_codes ?? [];

  const saveCustomRole = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(editingCustomRole
        ? `/hrms/users/roles/${editingCustomRole}`
        : "/hrms/users/roles", {
        method: editingCustomRole ? "PUT" : "POST",
        body: JSON.stringify(customRoleForm),
      });
      setNotice(editingCustomRole ? "Custom role updated." : "Custom role created.");
      setEditingCustomRole(null);
      setCustomRoleForm({ name: "", description: "", base_role: "employee", permission_codes: [] });
      await loadRoles();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the custom role.");
    } finally {
      setBusy(false);
    }
  };

  const editCustomRole = (role: ManagedRole) => {
    setEditingCustomRole(role.code);
    setCustomRoleForm({
      name: role.name,
      description: role.description,
      base_role: role.base_role,
      permission_codes: role.permissions,
    });
  };

  const deleteCustomRole = async (role: ManagedRole) => {
    if (!window.confirm(`Delete "${role.name}"? Reassign all members first.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/users/roles/${role.code}`, { method: "DELETE" });
      setNotice(`${role.name} was deleted.`);
      await loadRoles();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not delete the custom role.");
    } finally {
      setBusy(false);
    }
  };

  const updateRoleDraft = (roleCode: RoleCode, permissionCode: string, checked: boolean) => {
    setRoleCatalog((current) => current ? ({
      ...current,
      roles: current.roles.map((role) => role.code !== roleCode ? role : {
        ...role,
        permissions: checked
          ? [...new Set([...role.permissions, permissionCode])]
          : role.permissions.filter((item) => item !== permissionCode),
      }),
    }) : current);
  };

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.role_codes.length) {
      setError("Assign at least one role before inviting this member.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await api<TeamMember & { invitation_email_sent: boolean }>("/hrms/users", {
        method: "POST",
        body: JSON.stringify({
          full_name: form.full_name.trim(),
          email: form.email.trim(),
          role: roleCatalog?.roles.find((role) => role.code === form.role_codes[0])?.base_role ?? form.role_codes[0],
          role_codes: form.role_codes,
          permission_codes: form.permission_codes,
        }),
      });
      setForm({
        full_name: "",
        email: "",
        role_codes: ["employee"],
        permission_codes: permissionsForRoles(roleCatalog, ["employee"]),
      });
      setShowInvite(false);
      setNotice(created.invitation_email_sent
        ? `Invitation sent to ${created.email}.`
        : `Member added as pending, but the invitation email could not be sent. Check email settings and retry below.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not invite this workspace member.");
    } finally {
      setBusy(false);
    }
  };

  const openInvite = () => {
    setShowInvite(true);
    setNotice("");
    setError("");
    if (!roleCatalog) void loadRoles();
  };

  const editUserAccess = async (member: TeamMember) => {
    if (editingAccessId === member.id) {
      setEditingAccessId(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const [access, catalog] = await Promise.all([
        api<UserAccess>(`/hrms/users/${member.id}/access`),
        roleCatalog ? Promise.resolve(roleCatalog) : api<RoleCatalog>("/hrms/users/roles"),
      ]);
      if (!roleCatalog) {
        setRoleCatalog(catalog);
        setSavedRolePermissions(Object.fromEntries(catalog.roles.map((role) => [role.code, role.permissions])) as Record<RoleCode, string[]>);
      }
      setEditingAccessId(member.id);
      setAccessDraft(access.permission_codes);
      setAccessOriginal(access.permission_codes);
      setAccessWasExplicit(access.explicitly_assigned);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load this member’s module access.");
    } finally {
      setBusy(false);
    }
  };

  const fetchAccessHistory = async (userId: string) => {
    setAccessHistoryLoading(true);
    setError("");
    try {
      const result = await api<UserAccessHistory>(`/hrms/users/${userId}/access/history`);
      setAccessHistory(result);
    } catch (problem) {
      setAccessHistory(null);
      setError(problem instanceof Error ? problem.message : "Could not load this member’s access history.");
    } finally {
      setAccessHistoryLoading(false);
    }
  };

  const toggleAccessHistory = async (member: TeamMember) => {
    if (accessHistoryId === member.id) {
      setAccessHistoryId(null);
      setAccessHistory(null);
      return;
    }
    setAccessHistoryId(member.id);
    setAccessHistory(null);
    if (!roleCatalog) {
      try {
        const catalog = await api<RoleCatalog>("/hrms/users/roles");
        setRoleCatalog(catalog);
        setSavedRolePermissions(Object.fromEntries(catalog.roles.map((role) => [role.code, role.permissions])) as Record<RoleCode, string[]>);
      } catch {
        // Permission labels fall back to their safe, allowlisted codes below.
      }
    }
    await fetchAccessHistory(member.id);
  };

  const saveUserAccess = async (member: TeamMember) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/users/${member.id}/access`, {
        method: "PUT",
        body: JSON.stringify({ permission_codes: accessDraft }),
      });
      setAccessOriginal(accessDraft);
      setAccessWasExplicit(true);
      setNotice(`${member.full_name}’s module access was saved.`);
      await load();
      if (accessHistoryId === member.id) await fetchAccessHistory(member.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save this member’s module access.");
    } finally {
      setBusy(false);
    }
  };

  const update = async (member: TeamMember, changes: { role?: Role; role_codes?: RoleCode[]; status?: "active" | "disabled" }) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/users/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify(changes),
      });
      if (changes.role_codes) {
        setDraftRoles((current) => {
          const next = { ...current };
          delete next[member.id];
          return next;
        });
      }
      setNotice(`${member.full_name}’s workspace access was updated.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update workspace access.");
    } finally {
      setBusy(false);
    }
  };

  const resend = async (member: TeamMember) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ invitation_email_sent: boolean }>(
        `/hrms/users/${member.id}/resend-invitation`,
        { method: "POST" },
      );
      setNotice(result.invitation_email_sent
        ? `A new setup invitation was sent to ${member.email}.`
        : `The member is pending, but the setup email could not be sent. Check email settings and retry.`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not resend the invitation.");
    } finally {
      setBusy(false);
    }
  };

  const roleSelect = (member: TeamMember) => {
    if (member.role === "owner") return <span className="team-role-owner"><ShieldCheck size={15} />Super Admin</span>;
    if (member.role === "admin") return <span className="team-role-owner">Legacy administrator</span>;
    const selected = draftRoles[member.id] ?? roleCodesForMember(member);
    const current = roleCodesForMember(member);
    const changed = [...selected].sort().join("|") !== [...current].sort().join("|");
    return <div className="team-role-control team-multi-role-control">
      <div className="team-role-checkboxes" role="group" aria-label={`Assigned roles for ${member.full_name}`}>
        {assignableRoles.map((role) => <label key={role.value}>
          <input
            type="checkbox"
            checked={selected.includes(role.value)}
            disabled={busy}
            onChange={(event) => setDraftRoles((values) => {
              const next = new Set(values[member.id] ?? current);
              if (event.target.checked) next.add(role.value);
              else next.delete(role.value);
              return { ...values, [member.id]: [...next] };
            })}
          />
          <span>{role.label}</span>
        </label>)}
      </div>
      {changed && <button
        className="secondary-button compact-button"
        disabled={busy || selected.length === 0}
        onClick={() => void update(member, { role_codes: selected })}
      >Save roles</button>}
    </div>;
  };

  const memberActions = (member: TeamMember) => {
    if (member.role === "owner") return <span className="team-protected">Owner account protected</span>;
    if (member.status === "pending" || (member.status === "disabled" && !member.has_password)) {
      return <div className="team-action-group">
        <button className="secondary-button compact-button" disabled={busy} onClick={() => void resend(member)}>
          <Mail size={14} />Resend invitation
        </button>
        {member.status === "pending" && <button className="secondary-button compact-button" disabled={busy} onClick={() => void update(member, { status: "disabled" })}>Cancel invite</button>}
      </div>;
    }
    if (member.status === "active") {
      return <button className="secondary-button compact-button" disabled={busy} onClick={() => void update(member, { status: "disabled" })}>Deactivate</button>;
    }
    if (member.status === "disabled" && member.has_password) {
      return <button className="secondary-button compact-button" disabled={busy} onClick={() => void update(member, { status: "active" })}>Reactivate</button>;
    }
    return <span className="team-protected">Contact support to unlock</span>;
  };

  const permissionGroups = roleCatalog?.permissions.reduce<Record<string, Permission[]>>((groups, permission) => {
    (groups[permission.group] ??= []).push(permission);
    return groups;
  }, {}) ?? {};

  return <>
    <PageHeading
      title="Users and roles"
      description="Invite users and assign the modules and sections they can access."
      action={activeTab === "roles" && <button className="primary-button" onClick={openInvite}><CirclePlus size={16} />Invite a user</button>}
    />
    <div className="warning-banner team-access-note">
      Only the Super Admin can assign roles and module access. The active role controls the menus and permissions for that session; direct module access can further restrict it. User and role administration stay owner-only. Payroll review and locking still require a different person from the preparer.
    </div>
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}

    <div className="team-access-tabs" role="tablist" aria-label="Users and roles settings">
      <button role="tab" aria-selected={activeTab === "roles"} className={activeTab === "roles" ? "active" : ""}
        onClick={() => setActiveTab("roles")}>Roles</button>
      <button role="tab" aria-selected={activeTab === "permissions"} className={activeTab === "permissions" ? "active" : ""}
        onClick={() => { setActiveTab("permissions"); if (!roleCatalog) void loadRoles(); }}>Permissions</button>
      <button role="tab" aria-selected={activeTab === "audit"} className={activeTab === "audit" ? "active" : ""}
        onClick={() => { setActiveTab("audit"); void loadAudit(1); }}>Access audit</button>
    </div>

    {activeTab === "roles" && <>
    {roleCatalog && <section className="panel" style={{marginBottom:18}}>
      <div className="section-heading" style={{marginBottom:14}}>
        <div><h2>Who can see and do what</h2><p>Each role controls what menus and actions are available.</p></div>
        <div style={{display:"flex",gap:8}}><button className="secondary-button compact-button" onClick={() => { setActiveTab("permissions"); if (!roleCatalog) void loadRoles(); }}><CirclePlus size={14} />Add role</button><button className="primary-button" onClick={openInvite}><CirclePlus size={14} />Invite a user</button></div>
      </div>
      <div className="hr-table-scroll" style={{margin:0}}>
        <table className="hr-table" style={{minWidth:600}}>
          <thead><tr><th>Role</th><th>Users</th><th>Employees</th><th>Attendance</th><th>Payroll</th><th>Approve &amp; pay</th></tr></thead>
          <tbody>{roleCatalog.roles.map(role => <tr key={role.code}>
            <td><strong>{role.name}</strong><span>{role.description}</span></td>
            <td>{roleUserCounts[role.code] ?? "—"}</td>
            <td>{roleHasModule(role, "hrms_core") ? "✓" : "—"}</td>
            <td>{roleHasModule(role, "attendance") ? "✓" : "—"}</td>
            <td>{roleHasModule(role, "payroll") ? "✓" : "—"}</td>
            <td>{role.permissions.some(c => c.includes("approve")) ? "✓" : "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="warning-banner" style={{marginTop:14,marginBottom:0}}>Tip: keep the person who prepares payroll different from the person who approves it. Payroll cannot be released without the second person.</p>
    </section>}
    {showInvite && <section className="panel hr-form-panel">
      <div className="section-heading">
        <div><h2>Invite a user</h2><p>They’ll receive a one-time link to set their password.</p></div>
        <button className="icon-button" aria-label="Close invitation form" onClick={() => setShowInvite(false)}><X size={17} /></button>
      </div>
      <form className="hr-form-grid" onSubmit={(event) => void invite(event)}>
        <label>Full name<input required maxLength={160} value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} /></label>
        <label>Email address<input required type="email" maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <fieldset className="user-role-assignment">
          <legend>Assigned roles</legend>
          <p>Select every role this member needs. They can switch roles from the header after signing in.</p>
          <div className="team-role-checkboxes">
            {assignableRoles.map((role) => <label key={role.value}>
              <input type="checkbox" checked={form.role_codes.includes(role.value)} disabled={busy}
                onChange={(event) => setForm((current) => {
                  const next = new Set(current.role_codes);
                  if (event.target.checked) next.add(role.value);
                  else next.delete(role.value);
                  const role_codes = [...next];
                  return { ...current, role_codes, permission_codes: permissionsForRoles(roleCatalog, role_codes) };
                })} />
              <span>{role.label}</span>
            </label>)}
          </div>
        </fieldset>
        <div className="user-access-field">
          <div className="user-access-field-heading">
            <div><strong>Modules and sections</strong><small>The selected roles’ permissions are preselected. Adjust them to restrict access within those roles.</small></div>
            {roleCatalog && <div className="user-access-toolbar">
              <button type="button" className="text-button" disabled={busy}
                onClick={() => setForm((current) => ({ ...current, permission_codes: roleCatalog.assignable_user_permissions.map((permission) => permission.code) }))}>Select all</button>
              <button type="button" className="text-button" disabled={busy}
                onClick={() => setForm((current) => ({ ...current, permission_codes: [] }))}>Clear all</button>
            </div>}
          </div>
          {roleCatalog
            ? <PermissionPicker
                permissions={roleCatalog.assignable_user_permissions}
                selected={form.permission_codes}
                onChange={(permission_codes) => setForm((current) => ({ ...current, permission_codes }))}
                disabled={busy}
              />
            : <LoadingState label="Loading module permissions…" />}
        </div>
        <div className="hr-form-actions">
          <button className="primary-button" disabled={busy || !roleCatalog}>Send invitation</button>
          <button type="button" className="secondary-button" onClick={() => setShowInvite(false)}>Cancel</button>
        </div>
      </form>
    </section>}

    <div className="hr-toolbar">
      <label className="hr-search"><Search size={16} /><input aria-label="Search workspace members" placeholder="Search name, email or role" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void load(); }} /></label>
      <button className="secondary-button" disabled={loading} onClick={() => void load()}>Search</button>
    </div>

    {loading && !page ? <LoadingState label="Loading workspace users…" /> :
      !page ? <section className="panel"><EmptyState title="Workspace users are unavailable">Check the connection and try loading the list again.</EmptyState><button className="secondary-button" onClick={() => void load()}>Try again</button></section> :
      page.items.length === 0 ? <section className="panel"><EmptyState title={search ? "No matching members" : "No workspace members yet"}>{search ? "Try another search or clear the filter." : "Invite HR administrators, managers, or employees to this workspace."}</EmptyState>{!search && <button className="primary-button" onClick={openInvite}><CirclePlus size={15} />Invite the first member</button>}</section> :
      <div className="team-users-list">
        {page.items.map((member) => <article className="panel team-user-card" key={member.id}>
          <div className="team-user-identity">
            <span className="module-icon blue"><UserRound size={18} /></span>
            <div><strong>{member.full_name}</strong><span>{member.email}</span></div>
          </div>
          <div className="team-user-role"><span className="team-field-label">Assigned roles</span>{roleSelect(member)}</div>
          <div className="team-user-status"><span className="team-field-label">Status</span><span className={`hr-status ${member.status}`}>{statusLabels[member.status]}</span><small>Added {formatDate(member.created_at)}</small></div>
          <div className="team-user-actions">
            {memberActions(member)}
            {member.role !== "owner" && <button className="secondary-button compact-button" disabled={busy}
              onClick={() => void editUserAccess(member)}>
              <ShieldCheck size={14} />{editingAccessId === member.id ? "Close access" : "Modules & sections"}
            </button>}
            {member.role !== "owner" && <button className="secondary-button compact-button" disabled={accessHistoryLoading}
              onClick={() => void toggleAccessHistory(member)}>
              <History size={14} />{accessHistoryId === member.id ? "Hide history" : "Access history"}
            </button>}
          </div>
          {editingAccessId === member.id && roleCatalog && <section className="user-access-editor">
            <div className="section-heading">
              <div>
                <h2>Module access for {member.full_name}</h2>
                <p>{accessWasExplicit
                  ? "These module assignments restrict access within each active role."
                  : "This member currently uses role permissions. Saving will add a per-user restriction."}</p>
              </div>
              <button className="icon-button" aria-label="Close module access" onClick={() => setEditingAccessId(null)}><X size={16} /></button>
            </div>
            <div className="user-access-toolbar">
              <button type="button" className="text-button" disabled={busy}
                onClick={() => setAccessDraft(roleCatalog.assignable_user_permissions.map((permission) => permission.code))}>Select all modules</button>
              <button type="button" className="text-button" disabled={busy} onClick={() => setAccessDraft([])}>Clear all</button>
              <span>{accessDraft.length} selected</span>
            </div>
            <PermissionPicker
              permissions={roleCatalog.assignable_user_permissions}
              selected={accessDraft}
              onChange={setAccessDraft}
              disabled={busy}
            />
            <div className="user-access-editor-actions">
              <button className="primary-button" disabled={busy || [...accessDraft].sort().join("|") === [...accessOriginal].sort().join("|")}
                onClick={() => void saveUserAccess(member)}>Save access</button>
              <button className="secondary-button" disabled={busy} onClick={() => setAccessDraft(accessOriginal)}>Discard changes</button>
            </div>
          </section>}
          {accessHistoryId === member.id && <section className="user-access-history">
            <div className="section-heading">
              <div><h2>Module access history</h2><p>Changes to this member’s module and section permissions.</p></div>
              <button className="text-button" disabled={accessHistoryLoading} onClick={() => void fetchAccessHistory(member.id)}>Refresh history</button>
            </div>
            {accessHistoryLoading
              ? <LoadingState label="Loading access history…" />
              : !accessHistory || accessHistory.items.length === 0
                ? <p className="user-access-history-empty">No module access changes are recorded for this member.</p>
                : <ol className="user-access-history-list">
                  {accessHistory.items.map((item, index) => {
                    const describePermission = (code: string) => {
                      const permission = roleCatalog?.permissions.find((candidate) => candidate.code === code);
                      return permission
                        ? `${moduleLabels[permission.moduleCode] ?? permission.moduleCode} · ${permission.group} · ${permission.label}`
                        : code;
                    };
                    return <li key={`${item.changed_at}-${index}`}>
                      <header><strong>{item.action}</strong><span>{formatDateTime(item.changed_at)}</span></header>
                      <p>Changed by {item.actor_name}</p>
                      {!item.changes_recorded
                        ? <p className="user-access-history-empty">Permission differences were not recorded for this older change.</p>
                        : <>
                      {item.added_permission_codes.length > 0 && <div className="user-access-history-change added">
                        <strong>Added</strong>
                        <ul>{item.added_permission_codes.map((code) => <li key={code}>{describePermission(code)}</li>)}</ul>
                      </div>}
                      {item.removed_permission_codes.length > 0 && <div className="user-access-history-change removed">
                        <strong>Removed</strong>
                        <ul>{item.removed_permission_codes.map((code) => <li key={code}>{describePermission(code)}</li>)}</ul>
                      </div>}
                      {item.added_permission_codes.length === 0 && item.removed_permission_codes.length === 0 &&
                        <p className="user-access-history-empty">No permission differences were recorded.</p>}
                      </>}
                    </li>;
                  })}
                </ol>}
          </section>}
        </article>)}
        {page.next_cursor && <div className="hr-pagination"><button className="secondary-button" disabled={loading} onClick={() => void load(page.next_cursor ?? undefined, true)}>Load more members</button></div>}
      </div>}
    </>}

    {activeTab === "permissions" && (loading && !roleCatalog
      ? <LoadingState label="Loading role permissions…" />
      : !roleCatalog
        ? <section className="panel"><EmptyState title="Role permissions are unavailable">Apply the platform role migration, then retry.</EmptyState><button className="secondary-button" onClick={() => void loadRoles()}>Try again</button></section>
        : <>
        <div className="role-permission-grid">
          {roleCatalog.roles.filter((role) => !role.is_custom).map((role) => {
            const saved = savedRolePermissions[role.code] ?? [];
            const changed = [...role.permissions].sort().join("|") !== [...saved].sort().join("|");
            return <section className="panel role-permission-card" key={role.code}>
              <div className="section-heading">
                <div><h2>{role.name}</h2><p>{role.description}</p></div>
                {!role.assignable && <span className="team-role-owner"><ShieldCheck size={14} />Owner only</span>}
              </div>
              {Object.entries(permissionGroups).map(([group, permissions]) => (
                <div className="role-permission-group" key={group}>
                  <h3>{group}</h3>
                  <div className="role-permission-list">
                    {permissions.map((permission) => {
                      const withinBoundary = role.maximum_permission_codes.includes(permission.code);
                      return <label className={!withinBoundary ? "muted" : ""} key={permission.code}>
                        <input type="checkbox" checked={role.permissions.includes(permission.code)}
                          disabled={busy || !role.assignable || (!withinBoundary && !role.permissions.includes(permission.code))}
                          onChange={(event) => updateRoleDraft(role.code, permission.code, event.target.checked)} />
                        <span>{permission.label}</span>
                      </label>;
                    })}
                  </div>
                </div>
              ))}
              {role.assignable
                ? <div className="role-permission-actions">
                    <small>Access can be reduced from the role’s approved boundary, but not expanded.</small>
                    <button className="primary-button" disabled={busy || !changed}
                      onClick={() => void saveRolePermissions(role)}>Save permissions</button>
                    <button className="secondary-button" disabled={busy || !changed}
                      onClick={() => setRoleCatalog((current) => current ? ({
                        ...current,
                        roles: current.roles.map((item) => item.code === role.code
                          ? { ...item, permissions: item.maximum_permission_codes }
                          : item),
                      }) : current)}>Reset to defaults</button>
                  </div>
                : <p className="team-protected">All Super Admin permissions are fixed to protect the organization owner.</p>}
            </section>;
          })}
        </div>

          <section className="panel hr-form-panel" style={{marginTop: 24}}>
            <div className="section-heading">
              <div>
                <h2>{editingCustomRole ? "Edit custom role" : "Create a custom role"}</h2>
                <p>Choose a built-in access boundary, then select only the permissions this role needs.</p>
              </div>
            </div>
            <form className="hr-form-grid" onSubmit={(event) => void saveCustomRole(event)}>
              <label>Role name<input required maxLength={80} value={customRoleForm.name}
                onChange={(event) => setCustomRoleForm((current) => ({ ...current, name: event.target.value }))} /></label>
              <label>Access boundary
                <select value={customRoleForm.base_role} disabled={busy} onChange={(event) => {
                  const base_role = event.target.value as AssignableRole;
                  setCustomRoleForm((current) => ({
                    ...current,
                    base_role,
                    permission_codes: permissionsAllowedForBase(base_role),
                  }));
                }}>
                  {builtInRoles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                </select>
              </label>
              <label className="form-field-wide">Description<textarea maxLength={500} rows={2}
                value={customRoleForm.description}
                onChange={(event) => setCustomRoleForm((current) => ({ ...current, description: event.target.value }))} /></label>
              <div className="user-access-field form-field-wide">
                <div className="user-access-field-heading">
                  <div><strong>Role permissions</strong><small>Permissions cannot exceed the selected access boundary.</small></div>
                  <div className="user-access-toolbar">
                    <button type="button" className="text-button" disabled={busy}
                      onClick={() => setCustomRoleForm((current) => ({
                        ...current, permission_codes: permissionsAllowedForBase(current.base_role),
                      }))}>Select boundary permissions</button>
                    <button type="button" className="text-button" disabled={busy}
                      onClick={() => setCustomRoleForm((current) => ({ ...current, permission_codes: [] }))}>Clear</button>
                  </div>
                </div>
                <PermissionPicker
                  permissions={roleCatalog.assignable_user_permissions.filter((permission) =>
                    permissionsAllowedForBase(customRoleForm.base_role).includes(permission.code))}
                  selected={customRoleForm.permission_codes}
                  onChange={(permission_codes) => setCustomRoleForm((current) => ({ ...current, permission_codes }))}
                  disabled={busy}
                />
              </div>
              <div className="hr-form-actions form-field-wide">
                <button className="primary-button" disabled={busy}>{editingCustomRole ? "Save role" : "Create role"}</button>
                {editingCustomRole && <button type="button" className="secondary-button" disabled={busy}
                  onClick={() => {
                    setEditingCustomRole(null);
                    setCustomRoleForm({ name: "", description: "", base_role: "employee", permission_codes: [] });
                  }}>Cancel</button>}
              </div>
            </form>
          </section>
          <div className="role-permission-grid" style={{marginTop: 16}}>
            {roleCatalog.roles.filter((role) => role.is_custom).map((role) => (
              <section className="panel role-permission-card" key={role.code}>
                <div className="section-heading">
                  <div><h2>{role.name}</h2><p>{role.description || "Custom workspace role"}</p></div>
                  <span className="hr-status active">Based on {role.base_role.replaceAll("_", " ")}</span>
                </div>
                <p className="team-protected">{role.permissions.length} of {role.maximum_permission_codes.length} allowed permissions</p>
                <div className="role-permission-actions">
                  <button className="secondary-button" disabled={busy} onClick={() => editCustomRole(role)}>Edit</button>
                  <button className="secondary-button" disabled={busy} onClick={() => void deleteCustomRole(role)}>Delete</button>
                </div>
              </section>
            ))}
            {roleCatalog.roles.every((role) => !role.is_custom) &&
              <section className="panel"><EmptyState title="No custom roles yet">Create a role above. Existing built-in roles remain available.</EmptyState></section>}
          </div>
        </>)}

    {activeTab === "audit" && <>
      <div className="section-heading"><div><h2>User and role change history</h2><p>Append-only workspace events for invitations, role changes and permission updates.</p></div><button className="secondary-button" disabled={auditLoading} onClick={()=>void loadAudit()}><History size={14}/>Refresh</button></div>
      <form className="hr-toolbar" role="search" onSubmit={event=>{event.preventDefault();void loadAudit(1,auditSearch);}}>
        <label className="hr-search"><Search size={16}/><input aria-label="Search access audit log" placeholder="Search actor, action or item" value={auditSearch} onChange={event=>setAuditSearch(event.target.value)}/></label>
        <button className="secondary-button" disabled={auditLoading}>Search</button>
      </form>
      {auditLoading&&!auditPage?<LoadingState label="Loading access audit events…"/>:!auditPage?<section className="panel"><EmptyState title="Access audit is unavailable">Try refreshing the audit log.</EmptyState><button className="secondary-button" onClick={()=>void loadAudit()}>Retry</button></section>:auditPage.items.length===0?<section className="panel"><EmptyState title="No matching access events">Role and permission changes will appear here as they occur.</EmptyState></section>:
        <div className="team-audit-list">{auditPage.items.map(event=><article className="panel" key={event.id}>
          <div className="team-audit-heading"><strong>{event.action.replaceAll("."," ").replaceAll("_"," ")}</strong><time>{formatDateTime(event.created_at)}</time></div>
          <p>Changed by {event.actor_name} · {event.entity}{event.entity_id?` · ${event.entity_id.slice(0,8)}`:""}</p>
          {event.before_permission_codes&&event.after_permission_codes&&<div className="team-audit-permissions">
            <span>{event.before_permission_codes.length} permissions before</span><span>→</span><span>{event.after_permission_codes.length} permissions after</span>
          </div>}
        </article>)}</div>}
      {auditPage&&<div className="mp-pager"><span>{auditPage.total} events</span><div>
        <button className="secondary-button compact-button" disabled={auditPageNumber<=1||auditLoading} onClick={()=>void loadAudit(auditPageNumber-1)}>Previous</button>
        <span>Page {auditPageNumber} of {Math.max(1,Math.ceil(auditPage.total/auditPage.page_size))}</span>
        <button className="secondary-button compact-button" disabled={auditPageNumber>=Math.ceil(auditPage.total/auditPage.page_size)||auditLoading} onClick={()=>void loadAudit(auditPageNumber+1)}>Next</button>
      </div></div>}
    </>}
  </>;
}
