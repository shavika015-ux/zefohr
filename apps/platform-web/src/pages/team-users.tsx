import { useEffect, useState, type FormEvent } from "react";
import { History, Mail, Search, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/api";
import { EmptyState, LoadingState } from "../components/ui";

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

  const [selectedPermRole, setSelectedPermRole] = useState<ManagedRole | null>(null);

  const permissionAreas: Array<{ label: string; sub: string; modules: string[]; actions: string[] }> = [
    { label: "Employees", sub: "Profiles, add, import", modules: ["hrms_core"], actions: ["view", "create", "edit", "export"] },
    { label: "Attendance", sub: "Muster, regularization, lock", modules: ["attendance"], actions: ["view", "edit", "approve", "export"] },
    { label: "Leave", sub: "Balances, requests, policy", modules: ["leave"], actions: ["view", "create", "edit", "approve"] },
    { label: "Payroll: run", sub: "Inputs, review, payslips", modules: ["payroll"], actions: ["view", "create", "edit", "export"] },
    { label: "Payroll: approve & pay", sub: "Release salary, bank file", modules: ["payroll"], actions: ["approve"] },
    { label: "Statutory filings", sub: "PF, ESI, PT, TDS", modules: ["payroll"], actions: ["view", "export"] },
    { label: "Reports", sub: "All standard reports", modules: ["hrms_core", "payroll"], actions: ["view", "export"] },
    { label: "Company setup", sub: "Tax, locations, structure", modules: ["hrms_core"], actions: [] },
    { label: "Users and roles", sub: "Invite, add roles", modules: ["hrms_core"], actions: [] },
  ];

  const roleHasAction = (role: ManagedRole, area: typeof permissionAreas[0], action: string) => {
    return role.permissions.some(code => {
      const perm = roleCatalog?.permissions.find(p => p.code === code);
      if (!perm) return false;
      const matchModule = area.modules.includes(perm.moduleCode);
      const matchAction = perm.code.toLowerCase().includes(action) || perm.label.toLowerCase().includes(action);
      return matchModule && matchAction;
    });
  };

  return <>
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}

    <div className="uar-tabs" role="tablist" aria-label="Users and roles">
      <button role="tab" aria-selected={activeTab === "roles"} className={activeTab === "roles" ? "active" : ""}
        onClick={() => setActiveTab("roles")}>Roles</button>
      <button role="tab" aria-selected={activeTab === "permissions"} className={activeTab === "permissions" ? "active" : ""}
        onClick={() => { setActiveTab("permissions"); if (!roleCatalog) void loadRoles(); }}>Permissions</button>
      <button role="tab" aria-selected={activeTab === "audit"} className={activeTab === "audit" ? "active" : ""}
        onClick={() => { setActiveTab("audit"); void loadAudit(1); }}>Audit logs</button>
    </div>

    {activeTab === "roles" && <>
      <div className="uar-split">
        <div className="uar-main">
          <div className="uar-sub-header">
            <div className="uar-sub-header-text">
              <h2>Roles</h2>
              <span className="uar-subtitle">Who can see and do what</span>
            </div>
            <div className="uar-sub-actions">
              <button type="button" className="uar-btn-outline" onClick={() => { setActiveTab("permissions"); if (!roleCatalog) void loadRoles(); }}>+ Add role</button>
              <button type="button" className="uar-btn-filled" onClick={openInvite}>+ Invite user</button>
            </div>
          </div>

          {roleCatalog && <div className="uar-role-table-wrap">
            <table className="uar-role-table">
              <thead><tr><th>Role</th><th>Users</th><th>Employees</th><th>Attendance</th><th>Payroll</th><th>Approve &amp; pay</th></tr></thead>
              <tbody>{roleCatalog.roles.map(role => <tr key={role.code}>
                <td><strong>{role.name}</strong><small>{role.description}</small></td>
                <td>{roleUserCounts[role.code] ?? <span className="uar-dash">—</span>}</td>
                <td className="uar-check">{roleHasModule(role, "hrms_core") ? "✓" : <span className="uar-dash">—</span>}</td>
                <td className="uar-check">{roleHasModule(role, "attendance") ? (role.code === "manager" ? "Team" : "✓") : <span className="uar-dash">—</span>}</td>
                <td className="uar-check">{roleHasModule(role, "payroll") ? (role.code === "employee" ? "Self" : "✓") : <span className="uar-dash">—</span>}</td>
                <td className="uar-check">{role.permissions.some(c => c.includes("approve")) ? "✓" : <span className="uar-dash">—</span>}</td>
              </tr>)}</tbody>
            </table>
          </div>}

          <p className="uar-tip"><strong>Tip:</strong> keep the person who prepares payroll different from the person who approves it. Payroll cannot be released without the second person.</p>
        </div>

        <aside className="uar-sidebar">
          <h2>Invite a user</h2>
          <p className="uar-sidebar-hint">They get an email to set a password</p>
          <form className="uar-invite-form" onSubmit={(event) => void invite(event)}>
            <label><span>Name <span className="uar-required">*</span></span><input required type="text" maxLength={160} value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} /></label>
            <label><span>Work email <span className="uar-required">*</span></span><input required type="email" maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
            <label><span>Role <span className="uar-required">*</span></span>
              <div className="uar-role-select-row">
                <select value={form.role_codes[0] ?? "employee"} disabled={busy} onChange={(event) => {
                  const role_codes = [event.target.value];
                  setForm(current => ({ ...current, role_codes, permission_codes: permissionsForRoles(roleCatalog, role_codes) }));
                }}>
                  {assignableRoles.map(role => <option key={role.value} value={role.value}>{role.label}</option>)}
                </select>
                <button type="button" className="text-button" onClick={() => { setActiveTab("permissions"); if (!roleCatalog) void loadRoles(); }}>+ Add role</button>
              </div>
            </label>
            <label>Can access
              <select defaultValue="all">
                <option value="all">All locations</option>
              </select>
            </label>
            <div className="uar-toggle-row">
              <div className="uar-toggle-row-text">
                <span>Require 2-step sign in</span>
                <small>Mandatory for payroll roles</small>
              </div>
              <label className="uar-toggle-switch">
                <input type="checkbox" />
                <span className="uar-toggle-track" />
              </label>
            </div>
            <div className="uar-invite-actions">
              <button type="button" className="uar-btn-cancel" onClick={() => { setForm({ full_name: "", email: "", role_codes: ["employee"], permission_codes: permissionsForRoles(roleCatalog, ["employee"]) }); }}>Cancel</button>
              <button type="submit" className="uar-btn-send" disabled={busy || !roleCatalog}>Send invite</button>
            </div>
          </form>
        </aside>
      </div>
    </>}

    {activeTab === "permissions" && (loading && !roleCatalog
      ? <LoadingState label="Loading role permissions…" />
      : !roleCatalog
        ? <section className="panel"><EmptyState title="Role permissions are unavailable">Apply the platform role migration, then retry.</EmptyState><button className="secondary-button" onClick={() => void loadRoles()}>Try again</button></section>
        : <div className="uar-split">
          <div className="uar-main">
            <div className="uar-sub-header">
              <div className="uar-sub-header-text">
                <h2>Permissions</h2>
                <span className="uar-subtitle">Tick what this role can do in each area</span>
              </div>
              <div className="uar-sub-actions">
                <button type="button" className="uar-btn-outline" disabled={busy} onClick={() => {
                  setEditingCustomRole(null);
                  setCustomRoleForm({ name: "", description: "", base_role: "employee", permission_codes: [] });
                }}>Cancel</button>
                <button type="button" className="uar-btn-filled" disabled={busy} onClick={() => {
                  if (selectedPermRole) void saveRolePermissions(selectedPermRole);
                }}>Save role</button>
              </div>
            </div>

            <div className="uar-perm-table-wrap">
              <table className="uar-perm-table">
                <thead><tr><th>Area</th><th>View</th><th>Create</th><th>Edit</th><th>Approve</th><th>Export</th></tr></thead>
                <tbody>{permissionAreas.map(area => {
                  const role = selectedPermRole ?? roleCatalog.roles[0];
                  if (!role) return null;
                  return <tr key={area.label}>
                    <td><strong>{area.label}</strong><small>{area.sub}</small></td>
                    {["view", "create", "edit", "approve", "export"].map(action => (
                      <td key={action} className="uar-check">
                        {area.actions.includes(action)
                          ? <label className="uar-checkbox"><input type="checkbox" checked={roleHasAction(role, area, action)} readOnly /><span /></label>
                          : <label className="uar-checkbox uar-checkbox-disabled"><input type="checkbox" disabled /><span /></label>}
                      </td>
                    ))}
                  </tr>;
                })}</tbody>
              </table>
            </div>

            <p className="uar-tip"><strong>Maker and checker:</strong> a role cannot have both Payroll: run and Payroll: approve &amp; pay. Approve &amp; pay is locked here for that reason.</p>
          </div>

          <aside className="uar-sidebar">
            <h2>Role details</h2>
            <form className="uar-invite-form" onSubmit={(event) => void saveCustomRole(event)}>
              <label><span>Role name <span className="uar-required">*</span></span><input required type="text" maxLength={80} value={customRoleForm.name}
                onChange={(event) => setCustomRoleForm((current) => ({ ...current, name: event.target.value }))} /></label>
              <label>Description<textarea maxLength={500} rows={2} value={customRoleForm.description}
                onChange={(event) => setCustomRoleForm((current) => ({ ...current, description: event.target.value }))} /></label>
              <label>Start from
                <div className="uar-role-select-row">
                  <select value={customRoleForm.base_role} disabled={busy} onChange={(event) => {
                    const base_role = event.target.value as AssignableRole;
                    setCustomRoleForm((current) => ({ ...current, base_role, permission_codes: permissionsAllowedForBase(base_role) }));
                  }}>
                    {builtInRoles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                  </select>
                  <button type="button" className="text-button">Copy</button>
                </div>
              </label>

              <div className="uar-data-access">
                <h3>Data access</h3>
                <p>Which employees this role can see</p>
                <label>Locations<select defaultValue="all"><option value="all">All locations</option></select></label>
                <label>Departments<select defaultValue="all"><option value="all">All departments</option></select></label>
              </div>

              <div className="uar-toggle-row">
                <div className="uar-toggle-row-text">
                  <span>See salary details</span>
                  <small>Pay, bank and PAN</small>
                </div>
                <label className="uar-toggle-switch">
                  <input type="checkbox" />
                  <span className="uar-toggle-track" />
                </label>
              </div>
              <div className="uar-toggle-row">
                <div className="uar-toggle-row-text">
                  <span>Require 2-step sign in</span>
                  <small>Mandatory for payroll roles</small>
                </div>
                <label className="uar-toggle-switch">
                  <input type="checkbox" />
                  <span className="uar-toggle-track" />
                </label>
              </div>
            </form>

            <div className="uar-role-picker">
              {roleCatalog.roles.filter(r => r.assignable).map(role => (
                <button key={role.code} type="button"
                  className={`uar-role-pill ${selectedPermRole?.code === role.code ? "active" : ""}`}
                  onClick={() => {
                    setSelectedPermRole(role);
                    setCustomRoleForm({ name: role.name, description: role.description, base_role: role.base_role, permission_codes: role.permissions });
                  }}>{role.name}</button>
              ))}
            </div>
          </aside>
        </div>)}

    {activeTab === "audit" && <>
      <div className="uar-main">
        <div className="uar-sub-header">
          <div className="uar-sub-header-text"><h2>Audit logs</h2><span className="uar-subtitle">Invitations, role changes and permission updates</span></div>
          <div className="uar-sub-actions">
            <div className="uar-audit-search">
              <Search size={14} />
              <input type="text" placeholder="Search logs..." value={auditSearch} onChange={event => setAuditSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void loadAudit(1, auditSearch); } }} />
            </div>
            <button type="button" className="uar-btn-outline" disabled={auditLoading} onClick={() => void loadAudit()}><History size={14} /> Refresh</button>
          </div>
        </div>

        {auditLoading && !auditPage ? <div style={{ padding: "40px 24px", textAlign: "center", color: "#7a8599" }}>Loading audit events…</div>
          : !auditPage ? <div style={{ padding: "40px 24px", textAlign: "center", color: "#7a8599" }}>Audit log unavailable. <button type="button" className="text-button" onClick={() => void loadAudit()}>Retry</button></div>
          : auditPage.items.length === 0 ? <div style={{ padding: "40px 24px", textAlign: "center", color: "#7a8599" }}>No matching audit events found.</div>
          : <div className="uar-role-table-wrap">
            <table className="uar-audit-table">
              <thead><tr><th>Action</th><th>Changed by</th><th>Entity</th><th>Changes</th><th>Date</th></tr></thead>
              <tbody>{auditPage.items.map(event => <tr key={event.id}>
                <td><strong>{event.action.replaceAll(".", " ").replaceAll("_", " ")}</strong></td>
                <td>{event.actor_name}</td>
                <td>{event.entity}{event.entity_id ? <small> · {event.entity_id.slice(0, 8)}</small> : ""}</td>
                <td>{event.before_permission_codes && event.after_permission_codes
                  ? <span className="uar-audit-change"><span className="uar-audit-before">{event.before_permission_codes.length}</span> → <span className="uar-audit-after">{event.after_permission_codes.length}</span></span>
                  : <span className="uar-dash">—</span>}</td>
                <td><time>{formatDateTime(event.created_at)}</time></td>
              </tr>)}</tbody>
            </table>
          </div>}

        {auditPage && <div className="uar-audit-pager">
          <span>{auditPage.total} events</span>
          <div className="uar-audit-pager-controls">
            <button type="button" className="uar-btn-outline" style={{ minHeight: 32, padding: "0 12px", fontSize: 11 }} disabled={auditPageNumber <= 1 || auditLoading} onClick={() => void loadAudit(auditPageNumber - 1)}>Previous</button>
            <span>Page {auditPageNumber} of {Math.max(1, Math.ceil(auditPage.total / auditPage.page_size))}</span>
            <button type="button" className="uar-btn-outline" style={{ minHeight: 32, padding: "0 12px", fontSize: 11 }} disabled={auditPageNumber >= Math.ceil(auditPage.total / auditPage.page_size) || auditLoading} onClick={() => void loadAudit(auditPageNumber + 1)}>Next</button>
          </div>
        </div>}
      </div>
    </>}
  </>;
}
