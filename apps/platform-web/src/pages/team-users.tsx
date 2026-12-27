import { useEffect, useState, type FormEvent } from "react";
import { History, Mail, Search, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/api";
import { EmptyState, LoadingState } from "../components/ui";

type Role = "owner" | "admin" | "hr_admin" | "payroll_admin" | "manager" | "employee";
type AssignableRole = Exclude<Role, "owner" | "admin">;
type RoleCode = string;
type RecordScope = "own" | "team" | "all";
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
  /** Missing until the server supports the setting. */
  record_scope?: RecordScope;
};
type RoleDraft = {
  /** Null while adding a new role. */
  code: string | null;
  name: string;
  description: string;
  base_role: AssignableRole;
  permission_codes: string[];
  record_scope: RecordScope;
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
type LocationOption = { id: string; name: string; archived_at?: string | null };
type InviteForm = {
  full_name: string;
  email: string;
  role_codes: string[];
  permission_codes: string[];
  /** Null means all locations. */
  location_ids: string[] | null;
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
const scopeOf = (role: Pick<ManagedRole, "base_role" | "record_scope">): RecordScope =>
  role.record_scope ?? (role.base_role === "employee" ? "own" : role.base_role === "manager" ? "team" : "all");
const draftFor = (role: ManagedRole): RoleDraft => ({
  code: role.code,
  name: role.name,
  description: role.description,
  base_role: role.base_role,
  permission_codes: role.permissions,
  record_scope: scopeOf(role),
});

type PermissionAction = "view" | "create" | "edit" | "approve" | "export";
const permissionActions: PermissionAction[] = ["view", "create", "edit", "approve", "export"];
const permissionAreas: Array<{ label: string; sub: string; codes: Partial<Record<PermissionAction, string[]>> }> = [
  { label: "Employees", sub: "Records, add, deactivate", codes: {
    view: ["hrms.employees.view"], create: ["hrms.employees.create"], edit: ["hrms.employees.edit", "hrms.employees.deactivate"] } },
  { label: "Employee details", sub: "Personal and job details", codes: {
    view: ["hrms.employee_details.view"], edit: ["hrms.employee_details.edit"] } },
  { label: "Documents", sub: "View, upload, delete", codes: {
    view: ["hrms.documents.view"], create: ["hrms.documents.upload"], edit: ["hrms.documents.delete"] } },
  { label: "Onboarding", sub: "New joiners", codes: { view: ["hrms.onboarding.view"], edit: ["hrms.onboarding.manage"] } },
  { label: "Offboarding", sub: "People leaving", codes: { view: ["hrms.offboarding.view"], edit: ["hrms.offboarding.manage"] } },
  { label: "Attendance", sub: "Create: own punch and corrections. Edit: other people’s records", codes: {
    view: ["hrms.attendance.view"], create: ["hrms.attendance.punch", "hrms.attendance.correct"],
    edit: ["hrms.attendance.record", "hrms.attendance.edit"], approve: ["hrms.attendance.approve"] } },
  { label: "Attendance setup", sub: "Shifts, holidays, processing", codes: { edit: ["hrms.attendance.manage"] } },
  { label: "Leave", sub: "Create: own requests. Edit: types and balances", codes: {
    view: ["hrms.leave.view"], create: ["hrms.leave.request"], edit: ["hrms.leave.manage"], approve: ["hrms.leave.approve"] } },
  { label: "Payroll: run", sub: "Prepare and submit", codes: {
    view: ["hrms.payroll.view"], create: ["hrms.payroll.create"],
    edit: ["hrms.payroll.edit", "hrms.payroll.submit"] } },
  { label: "Payroll setup", sub: "Salary structures, pay rules", codes: { edit: ["hrms.payroll.setup"] } },
  { label: "Payroll: approve & lock", sub: "Review and lock a run", codes: {
    approve: ["hrms.payroll.approve", "hrms.payroll.lock"] } },
  { label: "Own payslips", sub: "The person’s own pay", codes: { view: ["hrms.payroll.self_view"] } },
  { label: "Recruitment", sub: "Candidates", codes: {
    view: ["hrms.recruitment.view"], create: ["hrms.recruitment.create"], edit: ["hrms.recruitment.edit"] } },
  { label: "Company setup", sub: "Locations, departments, structure", codes: {
    view: ["hrms.masters.view"], create: ["hrms.masters.create", "hrms.masters.import"],
    edit: ["hrms.masters.edit", "hrms.masters.deactivate"], export: ["hrms.masters.export"] } },
  { label: "Users and roles", sub: "Super Admin only", codes: {} },
];
const salaryPermission = "hrms.payroll.salary_details";
const isCompanyPayroll = (code: string) => code.startsWith("hrms.payroll.") && code !== "hrms.payroll.self_view";
/** These act on everyone's attendance or leave, so the role must see everyone too. */
const everyoneRecordCodes = ["hrms.attendance.record", "hrms.attendance.edit", "hrms.attendance.manage", "hrms.leave.manage"];
const coversEveryone = (codes: string[]) => codes.some((code) => everyoneRecordCodes.includes(code));
const needsEveryLocation = (role: ManagedRole | undefined, code: string) =>
  (role?.base_role ?? code) === "payroll_admin" || Boolean(role?.permissions.some(isCompanyPayroll));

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
    location_ids: null,
  });
  const [locations, setLocations] = useState<LocationOption[] | null>(null);
  const [locationsFailed, setLocationsFailed] = useState(false);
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
  const [roleDraft, setRoleDraft] = useState<RoleDraft | null>(null);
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
      return result;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load role permissions.");
      return null;
    } finally {
      setLoading(false);
    }
  };

  const loadLocations = async () => {
    setLocationsFailed(false);
    try {
      const found: LocationOption[] = [];
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ limit: "100" });
        if (cursor) params.set("cursor", cursor);
        const result: { items: LocationOption[]; next_cursor: string | null } =
          await api(`/hrms/core/locations?${params}`);
        found.push(...result.items);
        cursor = result.next_cursor;
      } while (cursor);
      setLocations(found.filter((item) => !item.archived_at).sort((a, b) => a.name.localeCompare(b.name)));
    } catch {
      setLocationsFailed(true);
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
    void loadLocations();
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

  const permissionsAllowedForBase = (baseRole: AssignableRole) =>
    roleCatalog?.roles.find((role) => role.code === baseRole)?.maximum_permission_codes ?? [];

  const startNewRole = () => {
    setNotice("");
    setError("");
    setRoleDraft({ code: null, name: "", description: "", base_role: "manager",
      permission_codes: permissionsAllowedForBase("manager"), record_scope: "team" });
    setActiveTab("permissions");
    if (!roleCatalog) void loadRoles();
  };

  const saveRole = async () => {
    if (!activeDraft) return;
    const { code, name, description, base_role, permission_codes, record_scope } = activeDraft;
    if (name.trim().length < 2) {
      setError("Enter a role name of at least 2 characters.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = roleCatalog?.roles.find((role) => role.code === code);
      // Sent only when it differs, so saving permissions still works before the server supports it.
      const before = saved?.base_role === base_role ? scopeOf(saved) : "team";
      const scope = base_role === "manager" && record_scope !== before ? { record_scope } : {};
      const custom = { name: name.trim(), description: description.trim(), base_role, permission_codes, ...scope };
      const result = saved && !saved.is_custom
        ? await api<{ code: string }>(`/hrms/users/roles/${saved.code}/permissions`, {
          method: "PUT", body: JSON.stringify({ permission_codes, ...scope }) })
        : await api<{ code: string }>(code ? `/hrms/users/roles/${code}` : "/hrms/users/roles", {
          method: code ? "PUT" : "POST", body: JSON.stringify(custom) });
      const catalog = await loadRoles();
      const updated = catalog?.roles.find((role) => role.code === result.code);
      setRoleDraft(updated ? draftFor(updated) : null);
      setNotice(`${name.trim()} was ${code ? "saved" : "created"}.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the role.");
    } finally {
      setBusy(false);
    }
  };

  const deleteCustomRole = async (role: ManagedRole) => {
    if (!window.confirm(`Delete "${role.name}"? Reassign all members first.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/hrms/users/roles/${role.code}`, { method: "DELETE" });
      setRoleDraft(null);
      await loadRoles();
      setNotice(`${role.name} was deleted.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not delete the custom role.");
    } finally {
      setBusy(false);
    }
  };

  const inviteRole = roleCatalog?.roles.find((role) => role.code === form.role_codes[0]);
  const needsAllLocations = needsEveryLocation(inviteRole, form.role_codes[0]);

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.role_codes.length) {
      setError("Assign at least one role before inviting this member.");
      return;
    }
    if (form.location_ids?.length === 0) {
      setError("Choose at least one location, or select All locations.");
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
          ...(form.location_ids ? { location_ids: form.location_ids } : {}),
        }),
      });
      setForm({
        full_name: "",
        email: "",
        role_codes: ["employee"],
        permission_codes: permissionsForRoles(roleCatalog, ["employee"]),
        location_ids: null,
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

  const firstEditableRole = roleCatalog?.roles.find((role) => role.assignable);
  const activeDraft = roleDraft ?? (firstEditableRole ? draftFor(firstEditableRole) : null);
  const editedRole = roleCatalog?.roles.find((role) => role.code === activeDraft?.code);
  const builtInRole = Boolean(editedRole && !editedRole.is_custom);
  // Built-in roles keep their limits; your own roles can use any permission except user administration.
  const allowedCodes = new Set(!activeDraft ? []
    : builtInRole ? editedRole?.maximum_permission_codes
    : roleCatalog?.assignable_user_permissions.map((permission) => permission.code));
  const changeDraft = (changes: Partial<RoleDraft>) => {
    if (activeDraft) setRoleDraft({ ...activeDraft, ...changes });
  };
  const togglePermissions = (codes: string[], checked: boolean) => {
    if (!activeDraft) return;
    const next = new Set(activeDraft.permission_codes);
    codes.forEach((code) => checked ? next.add(code) : next.delete(code));
    const permission_codes = [...next];
    if (builtInRole) return changeDraft({ permission_codes });
    // Employee and payroll types only work with their own permissions, so a wider role changes type.
    const fits = permission_codes.every((code) => permissionsAllowedForBase(activeDraft.base_role).includes(code));
    const base_role = fits ? activeDraft.base_role
      : activeDraft.base_role === "employee" ? "manager"
      : activeDraft.base_role === "payroll_admin" ? "hr_admin" : activeDraft.base_role;
    const record_scope = base_role !== "manager" ? scopeOf({ base_role })
      : coversEveryone(permission_codes) ? "all"
      : activeDraft.base_role === "manager" ? activeDraft.record_scope : "team";
    changeDraft({ permission_codes, base_role, record_scope });
  };
  const permissionLabel = (code: string) => roleCatalog?.permissions.find((item) => item.code === code)?.label ?? code;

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
              <button type="button" className="uar-btn-outline" onClick={startNewRole}>+ Add role</button>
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
                <td className="uar-check">{!roleHasModule(role, "attendance") ? <span className="uar-dash">—</span>
                  : scopeOf(role) === "own" ? <span title="Only their own attendance and leave">Own only</span>
                  : scopeOf(role) === "team" ? <span title="Only people who report to them, directly or through other managers">Own team</span> : "✓"}</td>
                <td className="uar-check">{roleHasModule(role, "payroll") ? (role.base_role === "employee" ? <span title="Only their own payslips">Own only</span> : "✓") : <span className="uar-dash">—</span>}</td>
                <td className="uar-check">{role.permissions.some(c => c.includes("approve")) ? "✓" : <span className="uar-dash">—</span>}</td>
              </tr>)}</tbody>
            </table>
          </div>}

          <p className="uar-tip"><strong>Own team</strong> means the people who report to that manager. <strong>Own only</strong> means the person’s own records. For manager roles you can change this in <button type="button" className="text-button" onClick={() => {
            const manager = roleCatalog?.roles.find((role) => role.code === "manager");
            if (manager) setRoleDraft(draftFor(manager));
            setActiveTab("permissions");
          }}>Permissions</button>.</p>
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
                  const chosen = roleCatalog?.roles.find((role) => role.code === event.target.value);
                  setForm(current => ({
                    ...current,
                    role_codes,
                    permission_codes: permissionsForRoles(roleCatalog, role_codes),
                    location_ids: needsEveryLocation(chosen, role_codes[0]) ? null : current.location_ids,
                  }));
                }}>
                  {assignableRoles.map(role => <option key={role.value} value={role.value}>{role.label}</option>)}
                </select>
                <button type="button" className="text-button" onClick={startNewRole}>+ Add role</button>
              </div>
            </label>
            <label>Can access
              <select value={form.location_ids ? "selected" : "all"} disabled={busy || needsAllLocations}
                onChange={(event) => setForm({ ...form, location_ids: event.target.value === "all" ? null : [] })}>
                <option value="all">All locations</option>
                <option value="selected">Selected locations</option>
              </select>
              {needsAllLocations && <small className="uar-field-note">Payroll covers the whole company, so this role needs all locations.</small>}
            </label>
            {form.location_ids && <fieldset className="uar-location-list" disabled={busy}>
              <legend>Choose locations <span>{form.location_ids.length} selected</span></legend>
              {locationsFailed
                ? <p>Could not load locations. <button type="button" className="text-button" onClick={() => void loadLocations()}>Try again</button></p>
                : !locations ? <p>Loading locations…</p>
                : !locations.length ? <p>No locations yet. Add them in Company setup.</p>
                : locations.map((location) => <label key={location.id}>
                  <input type="checkbox" checked={form.location_ids?.includes(location.id) ?? false}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setForm((current) => ({
                        ...current,
                        location_ids: checked
                          ? [...(current.location_ids ?? []), location.id]
                          : (current.location_ids ?? []).filter((id) => id !== location.id),
                      }));
                    }} />
                  <span>{location.name}</span>
                </label>)}
            </fieldset>}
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
              <button type="button" className="uar-btn-cancel" onClick={() => { setForm({ full_name: "", email: "", role_codes: ["employee"], permission_codes: permissionsForRoles(roleCatalog, ["employee"]), location_ids: null }); }}>Cancel</button>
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
                <span className="uar-subtitle">{activeDraft?.code ? `What ${editedRole?.name ?? "this role"} can do in each area` : "What the new role can do in each area"}</span>
              </div>
              <div className="uar-sub-actions">
                {!builtInRole && <button type="button" className="text-button" disabled={busy || !activeDraft} onClick={() => {
                  const all = [...allowedCodes];
                  togglePermissions(all, !all.every((code) => activeDraft?.permission_codes.includes(code)));
                }}>{[...allowedCodes].every((code) => activeDraft?.permission_codes.includes(code)) ? "Clear all" : "Select all"}</button>}
                <button type="button" className="uar-btn-outline" disabled={busy || !roleDraft}
                  onClick={() => { setError(""); setRoleDraft(editedRole ? draftFor(editedRole) : null); }}>Cancel</button>
                <button type="button" className="uar-btn-filled" disabled={busy || !activeDraft} onClick={() => void saveRole()}>Save role</button>
              </div>
            </div>

            <div className="uar-perm-table-wrap">
              <table className="uar-perm-table">
                <thead><tr><th>Area</th><th>View</th><th>Create</th><th>Edit</th><th>Approve</th><th>Export</th></tr></thead>
                <tbody>{permissionAreas.map((area) => <tr key={area.label}>
                  <td><strong>{area.label}</strong><small>{area.sub}</small></td>
                  {permissionActions.map((action) => {
                    const codes = (area.codes[action] ?? []).filter((code) => allowedCodes.has(code));
                    if (!codes.length) return <td key={action} className="uar-check">
                      <label className="uar-checkbox uar-checkbox-disabled" title={builtInRole ? "Not available for this built-in role" : "Not available"}>
                        <input type="checkbox" disabled aria-label={`${area.label}: ${action}`} /><span />
                      </label>
                    </td>;
                    const chosen = codes.filter((code) => activeDraft?.permission_codes.includes(code)).length;
                    return <td key={action} className="uar-check">
                      <label className="uar-checkbox" title={codes.map(permissionLabel).join(", ")}>
                        <input type="checkbox" aria-label={`${area.label}: ${action}`} disabled={busy}
                          checked={chosen === codes.length}
                          ref={(input) => { if (input) input.indeterminate = chosen > 0 && chosen < codes.length; }}
                          onChange={(event) => togglePermissions(codes, event.target.checked)} />
                        <span />
                      </label>
                    </td>;
                  })}
                </tr>)}</tbody>
              </table>
            </div>

            {builtInRole
              ? <p className="uar-tip"><strong>Greyed boxes</strong> aren’t available for this built-in role. Add a new role to choose any permission.</p>
              : <p className="uar-tip"><strong>Maker and checker:</strong> a role can prepare and approve payroll, but nobody can approve a run they submitted themselves. Greyed boxes have no such action, or are for the Super Admin only.</p>}
            <p className="uar-tip"><strong>Already invited?</strong> Removing a permission affects them right away. Newly added permissions apply only to people you invite afterwards.</p>
          </div>

          <aside className="uar-sidebar">
            <h2>{activeDraft?.code ? "Role details" : "New role"}</h2>
            <div className="uar-role-picker uar-role-picker-top" role="group" aria-label="Choose a role">
              {roleCatalog.roles.filter((role) => role.assignable).map((role) => (
                <button key={role.code} type="button" disabled={busy} aria-pressed={activeDraft?.code === role.code}
                  className={`uar-role-pill ${activeDraft?.code === role.code ? "active" : ""}`}
                  onClick={() => { setError(""); setNotice(""); setRoleDraft(draftFor(role)); }}>{role.name}</button>
              ))}
              <button type="button" disabled={busy} aria-pressed={activeDraft?.code === null}
                className={`uar-role-pill ${activeDraft?.code === null ? "active" : ""}`} onClick={startNewRole}>+ New role</button>
            </div>
            {activeDraft && <form className="uar-invite-form" onSubmit={(event) => { event.preventDefault(); void saveRole(); }}>
              <label><span>Role name <span className="uar-required">*</span></span><input required type="text" maxLength={80} value={activeDraft.name}
                disabled={busy || builtInRole} onChange={(event) => changeDraft({ name: event.target.value })} /></label>
              <label>Description<textarea maxLength={500} rows={2} value={activeDraft.description}
                disabled={busy || builtInRole} onChange={(event) => changeDraft({ description: event.target.value })} /></label>
              <label>{builtInRole ? "Type of role" : "Start from"}
                <select value={activeDraft.base_role} disabled={busy || builtInRole} onChange={(event) => {
                  const base_role = event.target.value as AssignableRole;
                  changeDraft({ base_role, permission_codes: permissionsAllowedForBase(base_role), record_scope: scopeOf({ base_role }) });
                }}>
                  {builtInRoles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>)}
                </select>
                <small className="uar-field-note">{builtInRole
                  ? "Built-in role: the name and type are fixed. Add a new role to use your own."
                  : "Fills in the ticks, which you can then change. This may switch to Manager or HR administrator to fit what you tick."}</small>
              </label>

              <div className="uar-data-access">
                <h3>Data access</h3>
                <label>Whose attendance and leave can they see?
                  <select value={activeDraft.record_scope} disabled={busy || activeDraft.base_role !== "manager" || coversEveryone(activeDraft.permission_codes)}
                    onChange={(event) => changeDraft({ record_scope: event.target.value as RecordScope })}>
                    <option value="own">Own only</option>
                    <option value="team">Own team</option>
                    <option value="all">Everyone at their allowed locations</option>
                  </select>
                </label>
                <p>{activeDraft.base_role === "employee" ? "Employee roles always see only their own records."
                  : activeDraft.base_role !== "manager" ? "HR and payroll roles always see everyone at their allowed locations."
                  : coversEveryone(activeDraft.permission_codes) ? "Editing attendance, attendance setup or leave covers everyone, so this is fixed."
                  : activeDraft.record_scope === "own" ? "They see only their own records and can’t approve requests."
                  : activeDraft.record_scope === "team" ? "They see people who report to them, directly or through other managers."
                  : "They see everyone at the locations chosen in their invitation. If they can approve, they can approve for all of them."}</p>
              </div>

              <div className="uar-toggle-row">
                <div className="uar-toggle-row-text">
                  <span>See salary details</span>
                  <small>{allowedCodes.has(salaryPermission) ? "Sensitive pay information" : "Not available for this built-in role"}</small>
                </div>
                <label className="uar-toggle-switch">
                  <input type="checkbox" aria-label="See salary details" disabled={busy || !allowedCodes.has(salaryPermission)}
                    checked={activeDraft.permission_codes.includes(salaryPermission)}
                    onChange={(event) => togglePermissions([salaryPermission], event.target.checked)} />
                  <span className="uar-toggle-track" />
                </label>
              </div>
              {editedRole?.is_custom && <button type="button" className="text-button uar-delete-role" disabled={busy}
                onClick={() => void deleteCustomRole(editedRole)}>Delete this role</button>}
            </form>}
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
