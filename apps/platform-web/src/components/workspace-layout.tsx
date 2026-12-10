import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight, CalendarDays, CircleHelp, CreditCard, LayoutDashboard,
  LogIn, LogOut, Menu, PackageCheck, X, UsersRound, Building2,
  CalendarCheck2, ClipboardList, WalletCards, ChartNoAxesCombined,
  BriefcaseBusiness, MapPin, Network, UserRoundX, Settings2, ChevronLeft, ChevronRight, Database, Landmark, Boxes, FolderTree, Layers, Medal, CircleDollarSign,
  UserPlus, FileBarChart, FileUp, FileText, UserRound, Bell,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { useSession } from "../lib/session";
import { apiResponse, setActiveRolePreference } from "../lib/api";
import { imageDataUrl } from "../lib/image-data-url";
import { canViewBilling, titleCase } from "../lib/types";
import { api } from "../lib/api";
import "./../pages/organisation-features.css";

const navigation = [
  { path: "/", label: "Overview", icon: LayoutDashboard },
  { path: "/organisations/features", label: "Organisation features", icon: Building2 },
  { path: "/employees", label: "Employee Master", icon: UsersRound },
  { path: "/employee-details", label: "Employee Details", icon: FileText },
  { path: "/employees/new", label: "New Employee", icon: UserPlus },
  { path: "/onboarding", label: "Onboarding", icon: ClipboardList },
  { path: "/offboarding", label: "Employee Resign", icon: UserRoundX },
  { path: "/my-onboarding", label: "My onboarding", icon: ClipboardList },
  { path: "/my-letters", label: "My letters", icon: FileText },
  { path: "/notifications", label: "Notifications", icon: Bell },
  { path: "/departments", label: "Departments", icon: Building2 },
  { path: "/designations", label: "Designations", icon: BriefcaseBusiness },
  { path: "/locations", label: "Work locations", icon: MapPin },
  { path: "/reporting-structure", label: "Reporting structure", icon: Network },
  { path: "/team", label: "Team access", icon: UsersRound },
  { path: "/attendance", label: "Attendance", icon: CalendarCheck2 },
  { path: "/team-attendance", label: "Team attendance", icon: CalendarCheck2 },
  { path: "/my-attendance", label: "My attendance", icon: CalendarCheck2 },
  { path: "/attendance-corrections", label: "Attendance corrections", icon: ClipboardList },
  { path: "/attendance-requests", label: "Attendance requests", icon: ClipboardList },
  { path: "/attendance-processing", label: "Attendance processing & close", icon: CalendarCheck2 },
  { path: "/leave", label: "Leave", icon: ClipboardList },
  { path: "/my-leave", label: "My leave", icon: ClipboardList },
  { path: "/team-leave", label: "Leave calendar", icon: CalendarDays },
  { path: "/manager-approvals", label: "Manager approvals", icon: ClipboardList },
  { path: "/leave-policies", label: "Leave policies", icon: CalendarDays },
  { path: "/work-schedule", label: "Work schedule", icon: CalendarDays },
  { path: "/attendance-policies", label: "Attendance policies", icon: CalendarCheck2 },
  { path: "/payroll", label: "Payroll", icon: WalletCards },
  { path: "/my-payslips", label: "My payslips", icon: WalletCards },
  { path: "/my-tax-declarations", label: "Tax declarations", icon: FileText },
  { path: "/payroll/tax-declarations-review", label: "Tax declaration review", icon: ClipboardList },
  { path: "/payroll-settings", label: "Payroll setup", icon: Settings2 },
  { path: "/payroll/salary-structures", label: "Salary structures", icon: CircleDollarSign },
  { path: "/salary-details", label: "Salary Details", icon: CircleDollarSign },
  { path: "/recruitment", label: "Recruitment", icon: UserRound },
  { path: "/reports", label: "Reports", icon: FileBarChart },
  { path: "/upload", label: "Uploads", icon: FileUp },
  { path: "/subscription", label: "Subscription", icon: PackageCheck },
  { path: "/payments", label: "Payment history", icon: CreditCard },
];
const masterNavigation = [
  { path: "/company-setup-import", label: "Company setup import", icon: FileUp },
  { path: "/masters/companies", label: "Companies", icon: Landmark },
  { path: "/masters/reporting-types", label: "Reporting types", icon: Network },
  { path: "/masters/business-units", label: "Business units", icon: Boxes },
  { path: "/masters/job-families", label: "Job families", icon: FolderTree },
  { path: "/masters/grades", label: "Grades", icon: Layers },
  { path: "/masters/bands", label: "Bands", icon: Medal },
  { path: "/masters/cost-centers", label: "Cost centers", icon: CircleDollarSign },
  { path: "/masters/document-types", label: "Document types", icon: FileText },
  { path: "/masters/document-checklists", label: "Document checklists", icon: ClipboardList },
  { path: "/masters/employee-categories", label: "Employee categories", icon: UsersRound },
  { path: "/masters/education-levels", label: "Education levels", icon: FileText },
  { path: "/masters/qualifications", label: "Qualifications", icon: FileText },
  { path: "/masters/specializations", label: "Specializations", icon: FolderTree },
  { path: "/masters/institutions", label: "Institutions", icon: Building2 },
  { path: "/masters/skills", label: "Skills", icon: BriefcaseBusiness },
  { path: "/masters/relationship-types", label: "Family relationships", icon: UsersRound },
  { path: "/masters/separation-reasons", label: "Separation reasons", icon: UserRound },
  { path: "/masters/asset-types", label: "Asset types", icon: PackageCheck },
  { path: "/masters/reference-data", label: "Reference masters", icon: MapPin },
  { path: "/masters/approval-workflows", label: "Approval workflows", icon: ClipboardList },
];
const plannedNavigation = [
  { label: "Performance", icon: ChartNoAxesCombined },
];

export function WorkspaceLayout({ children }: { children: ReactNode }) {
  const session = useSession();
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedModule, setSelectedModule] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState("");
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [companyLogoUrl, setCompanyLogoUrl] = useState<string | null>(null);
  const managerApprovalsGroup =
    session.user?.enabledModules?.includes("leave") &&
    session.user.permissionCodes?.includes("hrms.leave.approve")
      ? "Leave"
      : "Attendance";
  const modulePaths: Record<string, string[]> = {
    HRMS: ["/employees", "/employee-details", "/employees/new", "/onboarding", "/offboarding", "/my-onboarding", "/my-letters", "/notifications", "/team", "/departments", "/designations", "/locations", "/reporting-structure"],
    Attendance: ["/attendance", "/team-attendance", "/my-attendance", "/attendance-corrections", "/attendance-requests", "/attendance-processing", "/work-schedule", "/attendance-policies", ...(managerApprovalsGroup==="Attendance"?["/manager-approvals"]:[])],
    Leave: ["/leave", "/my-leave", "/team-leave", "/leave-policies", ...(managerApprovalsGroup==="Leave"?["/manager-approvals"]:[])],
    Payroll: ["/payroll", "/payroll-settings", "/payroll/salary-structures", "/salary-details", "/my-payslips", "/my-tax-declarations", "/payroll/tax-declarations-review"],
    Recruitment: ["/recruitment"],
    Reports: ["/reports"],
    Uploads: ["/upload"],
    "Master Data": masterNavigation.map(item => item.path),
    Account: ["/subscription", "/payments"],
  };
  const activeModule = Object.entries(modulePaths).find(([, paths]) => paths.includes(location))?.[0];
  const billing = canViewBilling(session.user);
  const hasPermission = (...codes: string[]) =>
    codes.some((code) => session.user?.permissionCodes?.includes(code));
  const canManageHrms = hasPermission("hrms.employees.view", "hrms.employee_details.view", "hrms.masters.view");
  const canManagePayroll = hasPermission("hrms.payroll.view", "hrms.payroll.setup");
  const permissionByPath: Record<string, string[]> = {
    "/company-setup-import": ["hrms.masters.import"],
    "/employees": ["hrms.employees.view"],
    "/employee-details": ["hrms.employees.view"],
    "/employees/new": ["hrms.employees.create"],
    "/onboarding": ["hrms.onboarding.manage"],
    "/offboarding": ["hrms.offboarding.view", "hrms.offboarding.manage"],
    "/my-onboarding": ["hrms.onboarding.view"],
    "/my-letters": ["hrms.employee_details.view"],
    "/notifications": ["hrms.attendance.view", "hrms.employee_details.view", "hrms.leave.view"],
    "/manager-approvals": ["hrms.leave.approve", "hrms.attendance.approve"],
    "/departments": ["hrms.masters.view"],
    "/designations": ["hrms.masters.view"],
    "/locations": ["hrms.masters.view"],
    "/reporting-structure": ["hrms.masters.view"],
    "/attendance": ["hrms.attendance.manage"],
    "/team-attendance": ["hrms.attendance.view"],
    "/my-attendance": ["hrms.attendance.view"],
    "/attendance-corrections": ["hrms.attendance.approve"],
    "/attendance-requests": ["hrms.attendance.correct", "hrms.attendance.approve"],
    "/attendance-processing": ["hrms.attendance.manage"],
    "/leave": ["hrms.leave.manage"],
    "/my-leave": ["hrms.leave.request", "hrms.leave.view"],
    "/team-leave": ["hrms.leave.approve", "hrms.leave.manage"],
    "/leave-policies": ["hrms.leave.manage"],
    "/work-schedule": ["hrms.attendance.manage"],
    "/attendance-policies": ["hrms.attendance.manage"],
    "/payroll": ["hrms.payroll.view"],
    "/my-payslips": ["hrms.payroll.self_view"],
    "/my-tax-declarations": ["hrms.payroll.self_view"],
    "/payroll/tax-declarations-review": ["hrms.payroll.setup"],
    "/payroll-settings": ["hrms.payroll.setup"],
    "/payroll/salary-structures": ["hrms.payroll.setup"],
    "/salary-details": ["hrms.payroll.salary_details"],
    "/recruitment": ["hrms.recruitment.view"],
    "/reports": ["hrms.employees.view"],
    "/upload": ["hrms.employees.create"],
  };
  const canViewPath = (path: string) => {
    if (path === "/") return true;
    if (path === "/organisations/features") return session.user?.role === "platform_admin";
    if (path === "/my-letters") {
      return session.user?.role === "employee" && hasPermission("hrms.employee_details.view");
    }
    if (session.user?.tenantId) {
      const moduleCode = path.startsWith("/payroll") || path === "/salary-details" ||
        path === "/my-payslips" || path === "/my-tax-declarations"
        ? "payroll"
      : path === "/recruitment"
        ? "recruitment"
        : ["/leave", "/my-leave", "/team-leave", "/leave-policies"].includes(path)
          ? "leave"
          : ["/attendance", "/team-attendance", "/my-attendance", "/attendance-corrections",
              "/attendance-requests", "/attendance-processing", "/work-schedule", "/attendance-policies"].includes(path)
          ? "attendance"
          : ["/subscription", "/payments"].includes(path)
            ? null
            : "hrms_core";
    if (path === "/manager-approvals") {
      const modules = session.user.enabledModules ?? [];
      const canReviewLeave = modules.includes("leave") && hasPermission("hrms.leave.approve");
      const canReviewAttendance = modules.includes("attendance") && hasPermission("hrms.attendance.approve");
      if (!canReviewLeave && !canReviewAttendance) return false;
    } else if (moduleCode && !session.user.enabledModules?.includes(moduleCode)) return false;
    }
    if (path === "/team") return session.user?.role === "owner";
    if (path === "/company-setup-import")
      return hasPermission("hrms.masters.view")&&hasPermission("hrms.masters.import")&&hasPermission("hrms.masters.create");
    if (["/subscription", "/payments"].includes(path)) return billing;
    if (path === "/team-attendance") {
      return hasPermission("hrms.attendance.view") &&
        (session.user?.role === "manager" || hasPermission("hrms.attendance.manage"));
    }
    if (path === "/my-attendance") {
      return hasPermission("hrms.attendance.view") &&
        (session.user?.role === "employee" || session.user?.accessProfileAssigned === true);
    }
    if (path === "/my-onboarding") {
      return hasPermission("hrms.onboarding.view") &&
        (session.user?.role === "employee" || session.user?.accessProfileAssigned === true);
    }
    if (path === "/my-leave") {
      return hasPermission("hrms.leave.request", "hrms.leave.view") &&
        (["employee","manager"].includes(session.user?.role ?? "") || session.user?.accessProfileAssigned === true);
    }
    if (path.startsWith("/masters/")) return hasPermission("hrms.masters.view");
    return hasPermission(...(permissionByPath[path] ?? []));
  };
  const links = session.user ? navigation.filter((item) => canViewPath(item.path)) : [];
  useEffect(() => {
    let current = true;
    if (!session.user?.permissionCodes?.some((code) => ["hrms.attendance.view","hrms.employee_details.view","hrms.leave.view"].includes(code))) {
      setUnreadNotifications(0);
      return () => { current = false; };
    }
    void api<{unread_count:number}>("/hrms/notifications")
      .then((result) => { if (current) setUnreadNotifications(result.unread_count); })
      .catch(() => { if (current) setUnreadNotifications(0); });
    return () => { current = false; };
  }, [session.user?.id, session.user?.activeRoleCode]);
  useEffect(() => {
    let active = true;
    setCompanyLogoUrl(null);
    if (session.state !== "signed_in" || !session.user?.tenantId) return;
    void apiResponse("/hrms/masters/workspace-logo")
      .then((response) => response.blob())
      .then(imageDataUrl)
      .then((dataUrl) => {
        if (!active) return;
        setCompanyLogoUrl(dataUrl);
      })
      .catch(() => {
        // Keep the ZefoHR brand when this tenant has no unambiguous company logo.
      });
    return () => {
      active = false;
    };
  }, [session.state, session.user?.id, session.user?.tenantId]);
  const visibleGroups = Object.entries(modulePaths).map(([name, paths]) => ({
    name,
    items: name === "Master Data"
      ? (hasPermission("hrms.masters.view") ? masterNavigation : [])
      : links.filter(item => paths.includes(item.path)),
  })).filter(group => group.items.length > 0);
  useEffect(() => {
    if (activeModule) setSelectedModule(activeModule);
    else if (location === "/") setSelectedModule(null);
    else if (canManageHrms) setSelectedModule(current => current ?? "HRMS");
    else if (canManagePayroll) setSelectedModule(current => current ?? "Payroll");
  }, [activeModule, location, canManageHrms, canManagePayroll]);
  const selectedGroup = visibleGroups.find(group => group.name === selectedModule) ?? null;
  const label = [...navigation, ...masterNavigation].find((item) => item.path === location)?.label ??
    (location === "/set-password" ? "Set password" : "Sign in");
  const workspaceBrandName = session.user?.workspaceName?.trim() || "ZefoHR";
  const initials = session.user?.fullName.split(/\s+/).slice(0, 2).map((s) => s[0]).join("").toUpperCase() ?? "Z";
  const signOut = async () => {
    setLogoutError("");
    try { await session.logout(); } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Could not sign out. Please retry.");
    }
  };
  const changeRole = async (roleCode: string) => {
    if (!session.user || roleCode === session.user.activeRoleCode) return;
    setActiveRolePreference(roleCode);
    await session.reload();
  };

  const navLink = ({ path, label: text, icon: Icon }: typeof navigation[number]) => <Link
      key={`${path}-${text}`} href={path} className={`nav-link ${location === path ? "selected" : ""}`}
      aria-label={text} title={text}
      aria-current={location === path ? "page" : undefined} onClick={() => setMobileOpen(false)}
    ><Icon size={18} strokeWidth={1.8} /><span className="nav-link-label">{text}</span></Link>;
  const moduleIcons: Record<string, typeof Building2> = {
    HRMS: Building2, Attendance: CalendarCheck2, Leave: ClipboardList,
    Payroll: WalletCards, Recruitment: BriefcaseBusiness, Reports: FileBarChart, Uploads: FileUp,
    "Master Data": Database, Account: CreditCard,
  };
  const nav = (mobile = false) => {
    return <nav aria-label={mobile ? "Mobile workspace navigation" : "Workspace navigation"}>
      {links.filter(item => item.path === "/" || item.path === "/organisations/features").map(navLink)}
      {visibleGroups.map(({ name }) => {
        const Icon = moduleIcons[name];
        return <div className="hrms-navigation-group" key={name}>
          <button type="button" className={`nav-module-button ${selectedModule === name ? "selected" : ""}`}
            aria-label={name} title={sidebarCollapsed && !mobile ? name : undefined}
            aria-pressed={selectedModule === name}
            onClick={() => setSelectedModule(name)}>
            <Icon size={18}/><span>{name}</span>
          </button>
        </div>;
      })}
    </nav>;
  };
  const moduleSubmenu = (mobile = false) => selectedGroup ? <section id={mobile ? undefined : "workspace-module-submenu"} className={mobile ? "mobile-submenu" : "sidebar-submenu"} aria-label={`${selectedGroup.name} submenu`}>
    <div className="submenu-topbar">
      <div className="submenu-heading"><h2>{selectedGroup.name}</h2><p>Select a section</p></div>
      <button type="button" className="submenu-close" aria-label="Close module submenu" title="Close submenu" onClick={() => setSelectedModule(null)}><X size={15}/></button>
    </div>
    <nav aria-label={`${selectedGroup.name} pages`}>{selectedGroup.items.map(navLink)}</nav>
  </section> : null;

  return <div className="workspace">
    <a href="#workspace-content" className="skip-link">Skip to content</a>
    <aside id="workspace-sidebar" className={`sidebar ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <div className="sidebar-header">
        <Link href="/" className="brand" aria-label={`${workspaceBrandName} workspace`}>
          <span className="brand-image"><img src={companyLogoUrl ?? "/platform/brand/zefohr-logo.svg"} alt={companyLogoUrl ? `${workspaceBrandName} logo` : "ZefoHR"} /></span>
          {!companyLogoUrl && <span className="brand-tagline">PEOPLE, PROCESS &amp; PERFORMANCE.</span>}
          <span className="brand-collapsed-mark" aria-hidden="true">{companyLogoUrl ? workspaceBrandName.slice(0, 1).toUpperCase() : "Z"}</span>
        </Link>
        <button type="button" className="sidebar-collapse-toggle" aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-controls="workspace-sidebar" aria-expanded={!sidebarCollapsed} onClick={() => setSidebarCollapsed(value => !value)}>
          {sidebarCollapsed ? <ChevronRight size={18}/> : <ChevronLeft size={18}/>}
        </button>
      </div>
      <p className="nav-heading">Workspace</p>
      {nav()}
      {canManageHrms && <>
        <p className="nav-heading nav-heading-secondary">More HR modules</p>
        <div className="planned-nav" aria-label="Planned HR modules">
          {plannedNavigation.map(({label: text,icon: Icon})=><span key={text} className="planned-nav-link" aria-disabled="true" title={`${text} is not available yet`}><Icon size={17}/><span>{text}</span><small>Later</small></span>)}
        </div>
      </>}
      <div className="sidebar-bottom">
        <div className="help-card">
          <div className="help-title"><span>Need a hand?</span><CircleHelp size={16} /></div>
          <p>Our people ops team is here when you need us.</p>
          <a href="mailto:support@zefohr.com" aria-label="Contact support" title="Contact support"><span>Contact support</span><ArrowRight size={14} /></a>
        </div>
        <div className="sidebar-profile" title={session.user?.fullName ?? "ZefoHR workspace"}>
          <span className="avatar">{initials}</span>
          <div><strong>{session.user?.fullName ?? "ZefoHR workspace"}</strong><small>{session.user ? titleCase(session.user.role) : "Secure account access"}</small></div>
        </div>
        <a className="back-to-site" href="/" aria-label="Return to website" title="Return to website"><span>Return to website</span><ArrowRight size={13} /></a>
      </div>
    </aside>
    {moduleSubmenu()}
    <main className="main-column">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-leading">
            <button className="icon-button mobile-toggle" aria-label={mobileOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileOpen} aria-controls="mobile-nav" onClick={() => setMobileOpen(!mobileOpen)}>{mobileOpen ? <X size={19} /> : <Menu size={19} />}</button>
            <span className="mobile-brand" role="img" aria-label={companyLogoUrl ? `${workspaceBrandName} logo` : "ZefoHR"}>
              {companyLogoUrl ? <img src={companyLogoUrl} alt="" /> : <span aria-hidden="true">Z</span>}
            </span>
           <span className="breadcrumb">Workspace <span>/</span>{activeModule&&<>{activeModule} <span>/</span></>} <strong>{label}</strong></span>
          </div>
          <div className="account-controls">
            {session.user && canViewPath("/notifications") && <Link className="icon-button topbar-notifications" href="/notifications" aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : "Notifications"}>
              <Bell size={17}/>{unreadNotifications>0&&<span className="notification-badge">{unreadNotifications>99?"99+":unreadNotifications}</span>}
            </Link>}
            {session.user && (session.user.availableRoles?.length ?? 0) > 0 && <label className="active-role-switcher">
              <span>Acting as</span>
              <select
                aria-label="Switch active role"
                value={session.user.activeRoleCode ?? ""}
                disabled={(session.user.availableRoles?.length ?? 0) < 2}
                onChange={(event) => void changeRole(event.target.value)}
              >
                {session.user.availableRoles?.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}
              </select>
            </label>}
            <span className={`workspace-status ${session.state === "setup" ? "is-setup" : ""}`} title={session.user?.workspaceName ?? undefined}><i />{session.state === "signed_in" ? session.user?.workspaceName ?? "Your workspace" : session.state === "setup" ? "Setup required" : "Secure workspace"}</span>
            {session.user
              ? <button className="account-button" onClick={() => void signOut()}><span className="avatar small">{initials}</span><span className="account-name">{session.user.fullName}</span><LogOut size={16} aria-label="Sign out" /></button>
              : <Link className="account-button" href="/login"><LogIn size={16} />Sign in</Link>}
          </div>
        </div>
        {mobileOpen && <div id="mobile-nav" className="mobile-nav"><div className="mobile-nav-layout">{nav(true)}{moduleSubmenu(true)}</div></div>}
      </header>
      <div id="workspace-content" className="content-wrap" tabIndex={-1}>
        {logoutError && <p className="error-banner" role="alert">{logoutError}</p>}
        {children}
        <footer className="workspace-footer"><span>ZefoHR · PEOPLE, PROCESS &amp; PERFORMANCE.</span><a href="mailto:support@zefohr.com">support@zefohr.com</a></footer>
      </div>
    </main>
  </div>;
}

export function PageHeading({ title, description, action }: {
  title: string; description: string; action?: ReactNode;
}) {
  return <div className="page-heading">
    <div><div className="today"><CalendarDays size={14} />{new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date())}</div>
      <h1>{title}<span>.</span></h1><p>{description}</p></div>
    {action}
  </div>;
}
