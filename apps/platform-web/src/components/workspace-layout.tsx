import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight, CalendarDays, CircleHelp, CreditCard, LayoutDashboard,
  LogIn, LogOut, Menu, MoreHorizontal, PackageCheck, Plus, Search, SlidersHorizontal, X, UsersRound, Building2,
  CalendarCheck2, ClipboardList, WalletCards, ChartNoAxesCombined,
  BriefcaseBusiness, MapPin, Network, UserRoundX, Settings2, ChevronLeft, ChevronRight, Database, Landmark, Boxes, FolderTree, Layers, Medal, CircleDollarSign,
  UserPlus, FileBarChart, FileUp, FileText, UserRound, Bell, ShieldCheck, House, Umbrella,
} from "lucide-react";
import { Link, useLocation, useSearch } from "wouter";
import { useSession } from "../lib/session";
import { apiResponse, setActiveRolePreference } from "../lib/api";
import { imageDataUrl } from "../lib/image-data-url";
import { canViewBilling, titleCase } from "../lib/types";
import { api } from "../lib/api";
import { RightUtilityRail } from "./right-utility-rail";
import { pageTitles, sectionFor } from "./section-nav";
import { SetupReturnBar } from "./setup-return";
import "./../pages/organisation-features.css";
import { COMPANY_UPDATED_EVENT, SetupProgress } from "./setup-progress";

const navigation = [
  { path: "/", label: "Overview", icon: LayoutDashboard },
  { path: "/getting-started", label: "Getting started", icon: ClipboardList },
  { path: "/company-setup", label: "Company setup", icon: Building2 },
  { path: "/go-live-check", label: "Go-live check", icon: ShieldCheck },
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
  { path: "/team", label: "Users and roles", icon: UsersRound },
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
  { path: "/payroll/salary-components", label: "Salary components", icon: Settings2 },
  { path: "/payroll/salary-structures", label: "Salary templates", icon: CircleDollarSign },
  { path: "/salary-details", label: "Salary Details", icon: CircleDollarSign },
  { path: "/recruitment", label: "Recruitment", icon: UserRound },
  { path: "/reports", label: "Reports", icon: FileBarChart },
  { path: "/upload", label: "Uploads", icon: FileUp },
  { path: "/subscription", label: "Subscription", icon: PackageCheck },
  { path: "/payments", label: "Payment history", icon: CreditCard },
];
const masterNavigation = [
  { path: "/company-setup-import", label: "Company setup import", icon: FileUp },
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
  const [location, navigate] = useLocation();
  const routeSearch = useSearch();
  // Create and edit pages stay highlighted under their salary master.
  const navPath = location.replace(/^(\/payroll\/salary-(?:components|structures))\/.*$/, "$1");
  const isLocationSetupReturn = location === "/locations"
    && new URLSearchParams(routeSearch).get("setupReturn") === "locations";
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [companyLogoUrl, setCompanyLogoUrl] = useState<string | null>(null);
  const [companyVersion, setCompanyVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setCompanyVersion((value) => value + 1);
    window.addEventListener(COMPANY_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(COMPANY_UPDATED_EVENT, refresh);
  }, []);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuButtonRef = useRef<HTMLButtonElement>(null);
  const quickAddRef = useRef<HTMLDivElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const roleSelectRef = useRef<HTMLSelectElement>(null);
  const managerApprovalsGroup =
    session.user?.enabledModules?.includes("leave") &&
    session.user.permissionCodes?.includes("hrms.leave.approve")
      ? "Leave"
      : "Attendance";
  const modulePaths: Record<string, string[]> = {
    HRMS: ["/getting-started", "/company-setup", "/go-live-check", "/employees", "/employee-details", "/employees/new", "/onboarding", "/offboarding", "/my-onboarding", "/my-letters", "/notifications", "/team", "/departments", "/designations", "/locations", "/reporting-structure"],
    Attendance: ["/attendance", "/team-attendance", "/my-attendance", "/attendance-corrections", "/attendance-requests", "/attendance-processing", "/work-schedule", "/attendance-policies", ...(managerApprovalsGroup==="Attendance"?["/manager-approvals"]:[])],
    Leave: ["/leave", "/my-leave", "/team-leave", "/leave-policies", ...(managerApprovalsGroup==="Leave"?["/manager-approvals"]:[])],
    Payroll: ["/payroll", "/payroll-settings", "/payroll/salary-components", "/payroll/salary-structures", "/salary-details", "/my-payslips", "/my-tax-declarations", "/payroll/tax-declarations-review"],
    Recruitment: ["/recruitment"],
    Reports: ["/reports"],
    Uploads: ["/upload"],
    "Master Data": masterNavigation.map(item => item.path),
    Account: ["/subscription", "/payments"],
  };
  const activeModule = Object.entries(modulePaths).find(([, paths]) => paths.includes(navPath))?.[0];
  const billing = canViewBilling(session.user);
  const hasPermission = (...codes: string[]) =>
    codes.some((code) => session.user?.permissionCodes?.includes(code));
  const activeRoleCode = session.user?.activeRoleCode ?? session.user?.role;
  const canManageHrms = hasPermission("hrms.employees.view", "hrms.employee_details.view", "hrms.masters.view");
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
    "/payroll/salary-components": ["hrms.payroll.setup"],
    "/payroll/salary-structures": ["hrms.payroll.setup"],
    "/salary-details": ["hrms.payroll.salary_details"],
    "/recruitment": ["hrms.recruitment.view"],
    "/reports": ["hrms.employees.view"],
    "/upload": ["hrms.employees.create"],
  };
  const canViewPath = (path: string) => {
    if (path === "/") return true;
    if (path === "/getting-started" || path === "/company-setup" || path === "/go-live-check") return hasPermission("hrms.masters.view");
    if (path === "/settings/more") return Boolean(session.user);
    if (path === "/settings/account") return hasPermission("hrms.masters.view");
    if (path === "/team/access") return session.user?.role === "owner";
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
  }, [session.state, session.user?.id, session.user?.tenantId, companyVersion]);
  const visibleGroups = Object.entries(modulePaths).map(([name, paths]) => ({
    name,
    items: name === "Master Data"
      ? masterNavigation.filter((item) => canViewPath(item.path))
      : links.filter(item => paths.includes(item.path)),
  })).filter(group => group.items.length > 0);
  const selectedGroup = visibleGroups.find(group => group.name === activeModule) ?? null;
  const label = location === "/my-space" ? "My Space" : location === "/organization" ? "Organization" : location === "/profile" ? "My profile" : location === "/team/access" ? "User Access Control" : [...navigation, ...masterNavigation].find((item) => item.path === navPath)?.label ??
    (location === "/settings/more" ? "More configuration" : location.startsWith("/settings/account") ? "Manage Account" : location === "/set-password" ? "Set password" : "Sign in");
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
  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !accountMenuRef.current?.contains(event.target)) setAccountMenuOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        accountMenuButtonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown",closeOutside);
    document.addEventListener("keydown",closeEscape);
    return () => {
      document.removeEventListener("mousedown",closeOutside);
      document.removeEventListener("keydown",closeEscape);
    };
  }, [accountMenuOpen]);
  useEffect(() => {
    if (!moreOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !document.getElementById("workspace-sidebar")?.contains(event.target)) {
        setMoreOpen(false);
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("mousedown", closeOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("mousedown", closeOutside);
    };
  }, [moreOpen]);
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuickAddOpen(false);
        setSettingsOpen(false);
        setAccountMenuOpen(false);
        setSearchOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);
  useEffect(() => {
    if (searchOpen) window.setTimeout(() => searchInputRef.current?.focus(), 0);
    else setSearchQuery("");
  }, [searchOpen]);
  useEffect(() => {
    if (!quickAddOpen && !searchOpen && !settingsOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setQuickAddOpen(false);
        setSearchOpen(false);
        setSettingsOpen(false);
      }
    };
    const onOutside = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (quickAddOpen && !quickAddRef.current?.contains(event.target)) setQuickAddOpen(false);
      if (searchOpen && !searchWrapRef.current?.contains(event.target)) setSearchOpen(false);
      if (settingsOpen && !settingsRef.current?.contains(event.target)) setSettingsOpen(false);
    };
    document.addEventListener("keydown", onEscape);
    document.addEventListener("mousedown", onOutside);
    return () => {
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("mousedown", onOutside);
    };
  }, [quickAddOpen, searchOpen, settingsOpen]);

  const mySpacePaths = ["/my-space", "/getting-started", "/company-setup", "/go-live-check", "/profile", "/my-attendance", "/my-leave", "/my-onboarding", "/my-payslips", "/my-tax-declarations", "/my-letters", "/notifications"];
  const teamSpacePaths = ["/team-attendance", "/team-leave", "/manager-approvals", "/team", "/team/access", "/reporting-structure", "/attendance-corrections", "/attendance-requests"];
  const orgSpacePaths = ["/organization", "/employees", "/employee-details", "/employees/new", "/departments", "/designations", "/locations", "/onboarding", "/offboarding", "/attendance", "/leave", "/payroll", "/recruitment", "/reports", "/upload", "/subscription", "/payments", "/organisations/features"];
  const firstTeamPath = teamSpacePaths.find((path) => links.some((item) => item.path === path));
  const firstOrgPath = orgSpacePaths.find((path) => links.some((item) => item.path === path)) ??
    masterNavigation.find((item) => canViewPath(item.path))?.path;
  const isSuperAdmin = session.user?.role === "owner" && ["owner", "super_admin", undefined].includes(activeRoleCode ?? undefined) &&
    hasPermission("hrms.employees.view") && Boolean(session.user.enabledModules?.includes("hrms_core"));
  const isAdminHome = isSuperAdmin && location === "/";
  const activeSpace = location === "/" && activeRoleCode === "manager"
    ? "team"
    : isAdminHome
      ? "admin"
    : isSuperAdmin && location === "/organization"
      ? "hr"
    : mySpacePaths.includes(location) || (location === "/" && activeRoleCode === "employee")
      ? "my-space"
    : teamSpacePaths.includes(location)
      ? "team"
      : "organization";
  const spaceTabs = [
    ...(session.user && (activeRoleCode === "employee" || session.user.accessProfileAssigned)
      ? [{ id: "my-space", label: "My Space", path: "/my-space" }]
      : []),
    ...(firstTeamPath || activeRoleCode === "manager"
      ? [{ id: "team", label: "Team", path: activeRoleCode === "manager" && location === "/" ? "/" : firstTeamPath ?? "/" }]
      : []),
    ...(firstOrgPath && activeRoleCode !== "employee" && hasPermission("hrms.employees.view") && session.user?.enabledModules?.includes("hrms_core")
      ? [{ id: "organization", label: "Organization", path: isSuperAdmin ? "/employees" : "/organization" }]
      : []),
    ...(isSuperAdmin ? [{ id: "admin", label: "Admin", path: "/" }, { id: "hr", label: "HR", path: "/organization" }] : []),
  ];
  const quickActions = [
    { path: "/getting-started", label: "Continue setup", icon: ClipboardList },
    { path: "/employees/new", label: "Add employee", icon: UserPlus },
    { path: "/my-leave", label: "Apply for leave", icon: CalendarDays },
    { path: "/attendance-requests", label: "Attendance request", icon: CalendarCheck2 },
    { path: "/company-setup-import", label: "Import company setup", icon: FileUp },
    { path: "/payroll", label: "Open payroll", icon: WalletCards },
    { path: "/profile", label: "My profile", icon: UserRound },
  ].filter((item) => item.path === "/profile" ? Boolean(session.user) : canViewPath(item.path));
  const searchableItems = [
    ...(session.user && (activeRoleCode === "employee" || session.user.accessProfileAssigned)
      ? [{ path: "/my-space", label: "My Space", group: "Workspace" }]
      : []),
    ...(session.user && activeRoleCode !== "employee" && hasPermission("hrms.employees.view") && session.user.enabledModules?.includes("hrms_core")
      ? [{ path: "/organization", label: "Organization", group: "Workspace" }]
      : []),
    ...links.map((item) => ({ path: item.path, label: item.label, group: "Workspace" })),
    ...(session.user && canViewPath("/settings/account") ? [{ path: "/settings/account", label: "Manage Account", group: "Settings" }] : []),
    ...(session.user && canViewPath("/team/access") ? [{ path: "/team/access", label: "User Access Control", group: "Account" }] : []),
    ...(session.user ? [{ path: "/profile", label: "My profile", group: "Account" }] : []),
    ...(session.user ? [{ path: "/settings/more", label: "More configuration", group: "Settings" }] : []),
    ...masterNavigation
      .filter((item) => canViewPath(item.path))
      .map((item) => ({ path: item.path, label: item.label, group: "Master Data" })),
  ].filter((item, index, list) => list.findIndex((entry) => entry.path === item.path) === index);
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredSearchItems = (normalizedSearch
    ? searchableItems.filter((item) =>
        item.label.toLowerCase().includes(normalizedSearch) ||
        item.group.toLowerCase().includes(normalizedSearch) ||
        item.path.toLowerCase().includes(normalizedSearch),
      )
    : searchableItems
  ).slice(0, 8);
  const settingsLinks = [
    { path: "/getting-started", label: "Getting started", icon: ClipboardList },
    { path: "/company-setup", label: "Company setup", icon: Building2 },
    { path: "/go-live-check", label: "Go-live check", icon: ShieldCheck },
    { path: "/settings/account", label: "Manage Account", icon: Building2 },
    { path: "/settings/more", label: "More configuration", icon: FolderTree },
    { path: "/attendance-policies", label: "Attendance policies", icon: CalendarCheck2 },
    { path: "/leave-policies", label: "Leave policies", icon: CalendarDays },
    { path: "/payroll-settings", label: "Payroll setup", icon: Settings2 },
    { path: "/subscription", label: "Subscription", icon: PackageCheck },
    { path: "/profile", label: "My profile & security", icon: UserRound },
  ].filter((item) => item.path === "/profile" ? Boolean(session.user) : canViewPath(item.path));
  const helperQuickLinks = searchableItems.slice(0, 5).map(({ path, label: itemLabel }) => ({ path, label: itemLabel }));

  const navLink = ({ path, label: text, icon: Icon }: typeof navigation[number]) => <Link
      key={`${path}-${text}`} href={path} className={`nav-link ${navPath === path ? "selected" : ""}`}
      aria-label={text} title={text}
      aria-current={navPath === path ? "page" : undefined} onClick={() => { setMobileOpen(false); setMoreOpen(false); }}
    ><Icon size={18} strokeWidth={1.8} /><span className="nav-link-label">{text}</span></Link>;
  const openModule = (name: string) => {
    setMoreOpen(false);
    setMobileOpen(false);
    if (activeModule === name) return;
    const firstPage = visibleGroups.find((group) => group.name === name)?.items[0];
    if (!firstPage) return;
    navigate(firstPage.path);
  };
  const railShortcuts = [
    { label: "Home", paths: ["/", "/getting-started", "/company-setup", "/go-live-check"], icon: LayoutDashboard },
    { label: "Employees", paths: ["/employees", "/employee-details"], icon: UsersRound },
    { label: "Recruitment", paths: ["/recruitment"], icon: BriefcaseBusiness },
    { label: "Onboarding", paths: ["/onboarding", "/my-onboarding"], icon: ClipboardList },
    { label: "Leave Tracker", paths: ["/leave", "/my-leave", "/team-leave"], icon: CalendarDays },
    { label: "Attendance", paths: ["/attendance", "/team-attendance", "/my-attendance"], icon: CalendarCheck2 },
  ].flatMap((shortcut) => {
    const item = shortcut.paths.map((path) => links.find((link) => link.path === path)).find(Boolean);
    if (!item) return [];
    const icon = !isAdminHome ? shortcut.icon : shortcut.label === "Home" ? House : shortcut.label === "Leave Tracker" ? Umbrella : shortcut.icon;
    return [{ ...shortcut, icon, item }];
  });
  const pinnedShortcuts = [
    { label: "Payroll", item: links.find((item) => item.path === "/payroll") ?? links.find((item) => item.path === "/my-payslips"), icon: WalletCards },
    { label: "Reports", item: links.find((item) => item.path === "/reports"), icon: FileBarChart },
  ].filter((item) => item.item);
  const railPaths = new Set([
    ...railShortcuts.flatMap(({ paths }) => paths),
    ...pinnedShortcuts.map(({ item }) => item!.path),
  ]);
  const moreLinks = links.filter((item) => !railPaths.has(item.path));
  const moreMasters = masterNavigation.filter((item) => canViewPath(item.path) && !moreLinks.some((link) => link.path === item.path));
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
          <button type="button" className={`nav-module-button ${activeModule === name ? "selected" : ""}`}
            aria-label={name} title={sidebarCollapsed && !mobile ? name : undefined}
            aria-pressed={activeModule === name}
            onClick={() => openModule(name)}>
            <Icon size={18}/><span>{name}</span>
          </button>
        </div>;
      })}
    </nav>;
  };
  const section = sectionFor(navPath);
  const masterTabs = activeModule === "Master Data" ? masterNavigation.filter((item) => canViewPath(item.path)) : [];
  const tabs: Array<readonly [string, string]> = masterTabs.length
    ? masterTabs.map((item) => [item.path, item.label] as const)
    : section?.tabs.filter(([path]) => canViewPath(path)) ?? [];
  // The salary masters stand on their own, without the Payroll tab bar.
  const isSalaryMaster = /^\/payroll\/salary-(?:components|structures)$/.test(navPath);
  const modulePageTabs = !isLocationSetupReturn && !isSalaryMaster && tabs.length > 1 ? <nav className="module-page-tabs" aria-label={`${masterTabs.length ? "Master Data" : section!.title} pages`}>
    {tabs.map(([path, tabLabel]) => <Link
      key={path}
      href={path}
      className={`module-page-tab ${navPath === path ? "is-active" : ""}`}
      aria-current={navPath === path ? "page" : undefined}
      onClick={() => { setMobileOpen(false); setMoreOpen(false); }}
    >{tabLabel}</Link>)}
  </nav> : null;
  // Home and space screens show the space switcher; every other screen shows its title.
  const pageTitle = isLocationSetupReturn ? "Company setup" : pageTitles[navPath] ?? section?.title ??
    (["/", "/my-space", "/organization", "/profile", "/login", "/set-password"].includes(location)
      ? null
      : masterTabs.length ? "Master data" : label);

  if (session.user?.role === "platform_admin" && session.user.tenantId === null && location.startsWith("/owner-admin")) {
    return <>{children}</>;
  }

  return <div className={`workspace${isAdminHome ? " is-admin-home" : ""}`}>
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
      <nav className="rail-shortcuts" aria-label="Workspace shortcuts">
        {railShortcuts.filter((item) => !isAdminHome || !["Recruitment", "Onboarding"].includes(item.label)).map(({ label: shortcutLabel, paths, item, icon: Icon }) => <Link
          key={`${shortcutLabel}-${item.path}`} href={item.path}
          className={`rail-shortcut ${paths.includes(location) ? "selected" : ""}`}
          title={shortcutLabel} aria-label={shortcutLabel}
          aria-current={paths.includes(location) ? "page" : undefined}
          onClick={() => { setMoreOpen(false); setMobileOpen(false); }}
        ><span className="rail-shortcut-icon"><Icon size={19} strokeWidth={1.8} /></span><span>{shortcutLabel}</span></Link>)}
        <button type="button" className={`rail-shortcut rail-more-button ${moreOpen || location.startsWith("/settings/") ? "selected" : ""}`}
          aria-expanded={moreOpen} aria-controls="workspace-more-panel" onClick={() => {
            setMoreOpen((open) => !open);
          }}>
          <span className="rail-shortcut-icon"><MoreHorizontal size={19} strokeWidth={2} /></span><span>More</span>
        </button>
      </nav>
      {moreOpen && <section id="workspace-more-panel" className="rail-more-panel" aria-label="All workspace destinations">
        <div className="rail-more-heading">
          <div><strong>More</strong><span>Workspace destinations</span></div>
          <button type="button" className="rail-more-close" aria-label="Close More menu" onClick={() => setMoreOpen(false)}><X size={16}/></button>
        </div>
        <nav className="rail-more-links" aria-label="More workspace destinations">
          {moreLinks.map(navLink)}
          {moreMasters.length > 0 && <>
            <p className="nav-heading">Master Data</p>
            {moreMasters.map(navLink)}
          </>}
          {visibleGroups.length > 0 && <div className="rail-module-groups">
            <p className="nav-heading">Module navigation</p>
            {visibleGroups.map(({ name }) => {
              const Icon = moduleIcons[name];
              return <button type="button" key={name} className="rail-module-choice" onClick={() => openModule(name)}>
                <Icon size={16}/><span>{name}</span><ChevronRight size={14}/>
              </button>;
            })}
          </div>}
          {canManageHrms && <div className="rail-planned-group">
            <p className="nav-heading">More HR modules</p>
            {plannedNavigation.map(({ label: text, icon: Icon }) => <span key={text} className="planned-nav-link" aria-disabled="true" title={`${text} is not available yet`}><Icon size={17}/><span>{text}</span><small>Later</small></span>)}
          </div>}
        </nav>
      </section>}
      <div className="rail-pinned-links" aria-label="Pinned workspace shortcuts">
        {pinnedShortcuts.filter((item) => !isAdminHome || item.label === "Payroll").map(({ label: shortcutLabel, item, icon: Icon }) => item && <Link
          key={`${shortcutLabel}-${item.path}`} href={item.path}
          className={`rail-shortcut ${location === item.path ? "selected" : ""}`}
          title={shortcutLabel} aria-label={shortcutLabel}
          aria-current={location === item.path ? "page" : undefined}
          onClick={() => { setMoreOpen(false); setMobileOpen(false); }}
        ><span className="rail-shortcut-icon"><Icon size={19} strokeWidth={1.8} /></span><span>{shortcutLabel}</span></Link>)}
      </div>
      <div className="sidebar-bottom">
        <div className="help-card">
          <div className="help-title"><span>Need a hand?</span><CircleHelp size={16} /></div>
          <p>Our people ops team is here when you need us.</p>
          <a href="mailto:support@zefohr.com" aria-label="Contact support" title="Contact support"><span>Contact support</span><ArrowRight size={14} /></a>
        </div>
        {session.user ? <Link href="/profile" className="sidebar-profile" title={`${session.user.fullName} — My profile`}>
          <span className="avatar">{initials}</span>
          <div><strong>{session.user.fullName}</strong><small>{titleCase(session.user.role)}</small></div>
        </Link> : <div className="sidebar-profile"><span className="avatar">{initials}</span><div><strong>ZefoHR workspace</strong><small>Secure account access</small></div></div>}
        <a className="back-to-site" href="/" aria-label="Return to website" title="Return to website"><span>Return to website</span><ArrowRight size={13} /></a>
      </div>
    </aside>
    <main className="main-column">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-leading">
            <button className="icon-button mobile-toggle" aria-label={mobileOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileOpen} aria-controls="mobile-nav" onClick={() => setMobileOpen(!mobileOpen)}>{mobileOpen ? <X size={19} /> : <Menu size={19} />}</button>
            <span className="mobile-brand" role="img" aria-label={companyLogoUrl ? `${workspaceBrandName} logo` : "ZefoHR"}>
              {companyLogoUrl ? <img src={companyLogoUrl} alt="" /> : <span aria-hidden="true">Z</span>}
            </span>
            {location.startsWith("/settings/account") ? (
              <>
                <span className="topbar-page-title">Manage Account</span>
                {session.user?.role === "owner" && ["owner", "super_admin"].includes(activeRoleCode ?? "") && <SetupProgress />}
              </>
            ) : pageTitle ? (
              <span className="topbar-page-title">{pageTitle}</span>
            ) : (
              <nav className="topbar-space-tabs" aria-label="Workspace spaces">
                {spaceTabs.map((space) => (
                  <Link
                    key={space.id}
                    href={space.path}
                    className={`topbar-space-tab ${activeSpace === space.id ? "is-active" : ""}`}
                    aria-current={activeSpace === space.id ? "page" : undefined}
                  >
                    {space.label}
                  </Link>
                ))}
              </nav>
            )}
          </div>
          <div className="account-controls">
            {session.user && quickActions.length > 0 && (
              <div className="topbar-popover-wrap" ref={quickAddRef}>
                <button
                  type="button"
                  className="topbar-quick-add"
                  aria-label="Quick actions"
                  title="Quick actions"
                  aria-expanded={quickAddOpen}
                  aria-controls="topbar-quick-add-menu"
                  onClick={() => {
                    setSearchOpen(false);
                    setSettingsOpen(false);
                    setAccountMenuOpen(false);
                    setQuickAddOpen((open) => !open);
                  }}
                >
                  <Plus size={18} strokeWidth={2.2} />
                </button>
                {quickAddOpen && (
                  <nav id="topbar-quick-add-menu" className="topbar-dropdown" aria-label="Quick actions">
                    <p className="topbar-dropdown-title">Quick actions</p>
                    {quickActions.map(({ path, label: actionLabel, icon: Icon }) => (
                      <Link key={path} href={path} onClick={() => setQuickAddOpen(false)}>
                        <Icon size={15} />
                        <span>{actionLabel}</span>
                      </Link>
                    ))}
                  </nav>
                )}
              </div>
            )}
            {session.user && (
              <div className="topbar-popover-wrap" ref={searchWrapRef}>
                <button
                  type="button"
                  className={`icon-button topbar-search-field ${searchOpen ? "is-active" : ""}`}
                  aria-label="Search workspace screens"
                  title="Search (Ctrl+K)"
                  aria-expanded={searchOpen}
                  aria-controls="topbar-search-panel"
                  onClick={() => {
                    setQuickAddOpen(false);
                    setSettingsOpen(false);
                    setAccountMenuOpen(false);
                    setSearchOpen((open) => !open);
                  }}
                >
                  <Search size={17} />
                  <span>Search screens</span>
                </button>
                {searchOpen && (
                  <div id="topbar-search-panel" className="topbar-dropdown topbar-search-panel" role="dialog" aria-label="Quick navigation search">
                    <div className="topbar-search-box">
                      <Search size={14} aria-hidden="true" />
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && filteredSearchItems[0]) {
                            event.preventDefault();
                            navigate(filteredSearchItems[0].path);
                            setSearchOpen(false);
                          }
                        }}
                        placeholder="Jump to a screen..."
                        aria-label="Search workspace screens"
                      />
                    </div>
                    <div className="topbar-search-results">
                      {filteredSearchItems.length > 0 ? filteredSearchItems.map((item) => (
                        <Link key={item.path} href={item.path} onClick={() => setSearchOpen(false)}>
                          <span>{item.label}</span>
                          <small>{item.group}</small>
                        </Link>
                      )) : <p className="topbar-search-empty">No matching screens found.</p>}
                    </div>
                  </div>
                )}
              </div>
            )}
            {session.user && canViewPath("/notifications") && <Link className="icon-button topbar-notifications" href="/notifications" aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : "Notifications"} title="Notifications">
              <Bell size={17}/>{unreadNotifications>0&&<span className="notification-badge">{unreadNotifications>99?"99+":unreadNotifications}</span>}
            </Link>}
            {session.user && (
              <div className="topbar-popover-wrap" ref={settingsRef}>
                <button
                  type="button"
                  className={`icon-button topbar-settings-trigger ${settingsOpen || location === "/settings/more" || location.startsWith("/settings/account") ? "is-active" : ""}`}
                  aria-label="Workspace settings and role switcher"
                  title="Workspace settings & role"
                  aria-expanded={settingsOpen}
                  aria-controls="topbar-settings-panel"
                  onClick={() => {
                    setQuickAddOpen(false);
                    setSearchOpen(false);
                    setAccountMenuOpen(false);
                    setSettingsOpen((open) => !open);
                  }}
                >
                  <SlidersHorizontal size={17} />
                </button>
                {settingsOpen && (
                  <div id="topbar-settings-panel" className="topbar-dropdown topbar-settings-panel" role="dialog" aria-label="Workspace settings and role">
                    <div className="topbar-settings-meta">
                      <span className={`workspace-status ${session.state === "setup" ? "is-setup" : ""}`} title={session.user?.workspaceName ?? undefined} aria-label={session.state === "signed_in" ? `Workspace: ${session.user?.workspaceName ?? "Your workspace"}` : session.state === "setup" ? "Setup required" : "Secure workspace"}><i />{session.state === "signed_in" ? session.user?.workspaceName ?? "Your workspace" : session.state === "setup" ? "Setup required" : "Secure workspace"}</span>
                      {(session.user.availableRoles?.length ?? 0) > 0 && (
                        <label className="topbar-settings-role">
                          <span>Acting as</span>
                          <select
                            ref={roleSelectRef}
                            id="active-role-select"
                            aria-label="Switch active role"
                            value={session.user.activeRoleCode ?? ""}
                            disabled={(session.user.availableRoles?.length ?? 0) < 2}
                            onChange={(event) => {
                              setSettingsOpen(false);
                              void changeRole(event.target.value);
                            }}
                          >
                            {session.user.availableRoles?.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}
                          </select>
                        </label>
                      )}
                    </div>
                    {settingsLinks.length > 0 && (
                      <nav className="topbar-settings-links" aria-label="Configuration links">
                        <p className="topbar-dropdown-title">Configuration</p>
                        {settingsLinks.map(({ path, label: linkLabel, icon: Icon }) => (
                          <Link key={path} href={path} onClick={() => setSettingsOpen(false)}>
                            <Icon size={15} />
                            <span>{linkLabel}</span>
                          </Link>
                        ))}
                      </nav>
                    )}
                  </div>
                )}
              </div>
            )}
            {session.user
              ? <div className="account-menu-wrap" ref={accountMenuRef}>
                <button ref={accountMenuButtonRef} className="account-button topbar-avatar-trigger" type="button" aria-label={`Account menu for ${session.user.fullName}`} title={session.user.fullName} aria-expanded={accountMenuOpen} aria-controls="account-menu" onClick={() => {
                  setQuickAddOpen(false);
                  setSearchOpen(false);
                  setSettingsOpen(false);
                  setAccountMenuOpen((open) => !open);
                }}>
                  <span className="avatar topbar-avatar-circle">{initials}</span>
                </button>
                {accountMenuOpen && <nav id="account-menu" className="account-menu" aria-label="Account options">
                  <div className="account-menu-user">
                    <strong>{session.user.fullName}</strong>
                    <small>{session.user.workspaceName || "ZefoHR"} · {titleCase(session.user.role)}</small>
                  </div>
                  <Link href="/profile" onClick={() => setAccountMenuOpen(false)}><UserRound size={15} />My profile</Link>
                  <Link href={billing ? "/subscription" : "/profile"} onClick={() => setAccountMenuOpen(false)}><CreditCard size={15} />Account</Link>
                  <button type="button" disabled={(session.user.availableRoles?.length ?? 0) < 2} onClick={() => {
                    setAccountMenuOpen(false);
                    setSettingsOpen(true);
                    window.setTimeout(() => roleSelectRef.current?.focus(), 0);
                  }}><UsersRound size={15} />Switch role</button>
                  <button type="button" onClick={() => { setAccountMenuOpen(false); void signOut(); }}><LogOut size={15} />Sign out</button>
                </nav>}
              </div>
              : <Link className="account-button" href="/login"><LogIn size={16} />Sign in</Link>}
          </div>
        </div>
         {mobileOpen && <div id="mobile-nav" className="mobile-nav"><div className="mobile-nav-layout">{nav(true)}</div></div>}
      </header>
      {modulePageTabs}
      <SetupReturnBar />
      <div id="workspace-content" className="content-wrap" tabIndex={-1}>
        {logoutError && <p className="error-banner" role="alert">{logoutError}</p>}
        {children}
        <footer className="workspace-footer"><span>ZefoHR · PEOPLE, PROCESS &amp; PERFORMANCE.</span><a href="mailto:support@zefohr.com">support@zefohr.com</a></footer>
      </div>
    </main>
    {session.user && (
      <RightUtilityRail
        workspaceName={workspaceBrandName}
        activeRole={session.user.availableRoles?.find((r) => r.code === session.user?.activeRoleCode)?.name ?? titleCase(session.user.role)}
        quickLinks={helperQuickLinks}
        onOpenSearch={() => {
          setQuickAddOpen(false);
          setSettingsOpen(false);
          setAccountMenuOpen(false);
          setSearchOpen(true);
        }}
      />
    )}
  </div>;
}

export function PageHeading({ title, description, action }: {
  title: string; description: string; action?: ReactNode;
}) {
  return <div className="page-heading">
    <div><h1>{title}</h1><p>{description}</p></div>
    {action}
  </div>;
}
