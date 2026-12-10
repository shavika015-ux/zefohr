import { useState } from "react";
import {
  ArrowRight, CalendarDays, CircleHelp, CreditCard, LayoutDashboard,
  PackageCheck, UsersRound, Building2, CalendarCheck2, ClipboardList,
  WalletCards, BriefcaseBusiness, MapPin, Network, UserRoundX, Settings2,
  ChevronDown, Database, Landmark, Boxes, FolderTree, Layers, Medal, CircleDollarSign,
} from "lucide-react";
import "./_group.css";

const navigation = [
  { path: "/", label: "Overview", icon: LayoutDashboard },
  { path: "/employees", label: "Employee Master", icon: UsersRound },
  { path: "/onboarding", label: "Onboarding", icon: ClipboardList },
  { path: "/offboarding", label: "Offboarding", icon: UserRoundX },
  { path: "/my-onboarding", label: "My onboarding", icon: ClipboardList },
  { path: "/departments", label: "Departments", icon: Building2 },
  { path: "/designations", label: "Designations", icon: BriefcaseBusiness },
  { path: "/locations", label: "Work locations", icon: MapPin },
  { path: "/reporting-structure", label: "Reporting structure", icon: Network },
  { path: "/team", label: "Team access", icon: UsersRound },
  { path: "/attendance", label: "Attendance", icon: CalendarCheck2 },
  { path: "/team-attendance", label: "Team attendance", icon: CalendarCheck2 },
  { path: "/my-attendance", label: "My attendance", icon: CalendarCheck2 },
  { path: "/attendance-corrections", label: "Attendance corrections", icon: ClipboardList },
  { path: "/leave", label: "Leave", icon: ClipboardList },
  { path: "/my-leave", label: "My leave", icon: ClipboardList },
  { path: "/team-leave", label: "Leave calendar", icon: CalendarDays },
  { path: "/leave-policies", label: "Leave policies", icon: CalendarDays },
  { path: "/work-schedule", label: "Work schedule", icon: CalendarDays },
  { path: "/payroll", label: "Payroll", icon: WalletCards },
  { path: "/payroll-settings", label: "Payroll setup", icon: Settings2 },
  { path: "/subscription", label: "Subscription", icon: PackageCheck },
  { path: "/payments", label: "Payment history", icon: CreditCard },
];
const masterNavigation = [
  { path: "/masters/companies", label: "Companies", icon: Landmark },
  { path: "/masters/reporting-types", label: "Reporting types", icon: Network },
  { path: "/masters/business-units", label: "Business units", icon: Boxes },
  { path: "/masters/job-families", label: "Job families", icon: FolderTree },
  { path: "/masters/grades", label: "Grades", icon: Layers },
  { path: "/masters/bands", label: "Bands", icon: Medal },
  { path: "/masters/cost-centers", label: "Cost centers", icon: CircleDollarSign },
];
const hrmsPaths = ["/employees", "/onboarding", "/offboarding", "/departments", "/designations", "/locations", "/reporting-structure"];

export function Current() {
  const [location, setLocation] = useState("/employees");
  const [hrmsExpanded, setHrmsExpanded] = useState(true);
  const [mastersExpanded, setMastersExpanded] = useState(true);
  const navLink = (item: typeof navigation[number]) => {
    const Icon = item.icon;
    return <button key={item.path} type="button" className={`nav-link ${location === item.path ? "selected" : ""}`} onClick={() => setLocation(item.path)}>
      <Icon size={17} strokeWidth={1.8}/>{item.label}
    </button>;
  };
  return <div className="nav-extract">
    <aside className="sidebar">
      <div className="brand"><span className="brand-image"><img src="/__mockup/images/zefohr-logo.svg" alt="ZefoHR"/></span><span className="brand-tagline">PEOPLE, PROCESS &amp; PERFORMANCE.</span></div>
      <p className="nav-heading">Workspace</p>
      <nav aria-label="Current workspace navigation">
        {navigation.filter(item => item.path === "/").map(navLink)}
        <div>
          <button type="button" className="nav-module-toggle" aria-expanded={hrmsExpanded} onClick={() => setHrmsExpanded(value => !value)}>
            <Building2 size={17}/><span>HRMS</span><ChevronDown size={14} className={hrmsExpanded ? "expanded" : ""}/>
          </button>
          {hrmsExpanded && <div className="nav-submodule-links">{navigation.filter(item => hrmsPaths.includes(item.path)).map(navLink)}</div>}
        </div>
        <div>
          <button type="button" className="nav-module-toggle" aria-expanded={mastersExpanded} onClick={() => setMastersExpanded(value => !value)}>
            <Database size={17}/><span>Master Data</span><ChevronDown size={14} className={mastersExpanded ? "expanded" : ""}/>
          </button>
          {mastersExpanded && <div className="nav-submodule-links">{masterNavigation.map(navLink)}</div>}
        </div>
        {navigation.filter(item => item.path !== "/" && !hrmsPaths.includes(item.path)).map(navLink)}
      </nav>
      <div className="sidebar-bottom">
        <div className="help-card"><div className="help-title">Need a hand?<CircleHelp size={15}/></div><p>Our people ops team is here when you need us.</p><a href="mailto:support@zefohr.com">Contact support<ArrowRight size={13}/></a></div>
        <div className="sidebar-profile"><span className="avatar">SA</span><div><strong>Workspace Admin</strong><small>Owner</small></div></div>
      </div>
    </aside>
    <div className="menu-tip">Current navigation: HRMS and Master Data are grouped; attendance, leave, payroll, subscription, and payments remain in a flat list.</div>
  </div>;
}
