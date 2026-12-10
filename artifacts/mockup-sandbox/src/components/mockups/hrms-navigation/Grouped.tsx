import { useState } from "react";
import {
  ArrowRight, CalendarDays, CircleHelp, CreditCard, LayoutDashboard,
  PackageCheck, UsersRound, Building2, CalendarCheck2, ClipboardList,
  WalletCards, BriefcaseBusiness, MapPin, Network, UserRoundX, Settings2,
  ChevronDown, Database, Landmark, Boxes, FolderTree, Layers, Medal, CircleDollarSign,
  UserPlus, FileBarChart, FileUp,
} from "lucide-react";
import "./_group.css";

type NavItem = { path:string; label:string; icon:typeof UsersRound };
const modules: {name:string; icon:typeof Building2; items:NavItem[]}[] = [
  {name:"HRMS",icon:Building2,items:[
    {path:"/employees",label:"Employee Master",icon:UsersRound},
    {path:"/employees/new",label:"New Employee",icon:UserPlus},
    {path:"/offboarding",label:"Employee Resign",icon:UserRoundX},
    {path:"/onboarding",label:"Onboarding",icon:ClipboardList},
    {path:"/team",label:"Team access",icon:UsersRound},
    {path:"/departments",label:"Departments",icon:Building2},
    {path:"/designations",label:"Designations",icon:BriefcaseBusiness},
    {path:"/locations",label:"Work locations",icon:MapPin},
    {path:"/reporting-structure",label:"Reporting structure",icon:Network},
  ]},
  {name:"Attendance",icon:CalendarCheck2,items:[
    {path:"/attendance",label:"Attendance",icon:CalendarCheck2},
    {path:"/team-attendance",label:"Team attendance",icon:CalendarCheck2},
    {path:"/my-attendance",label:"My attendance",icon:CalendarCheck2},
    {path:"/attendance-corrections",label:"Attendance corrections",icon:ClipboardList},
    {path:"/work-schedule",label:"Work schedule",icon:CalendarDays},
  ]},
  {name:"Leave",icon:ClipboardList,items:[
    {path:"/leave",label:"Leave requests",icon:ClipboardList},
    {path:"/my-leave",label:"My leave",icon:ClipboardList},
    {path:"/team-leave",label:"Leave calendar",icon:CalendarDays},
    {path:"/leave-policies",label:"Leave policies",icon:CalendarDays},
  ]},
  {name:"Payroll",icon:WalletCards,items:[
    {path:"/payroll",label:"Payroll",icon:WalletCards},
    {path:"/salary-details",label:"Salary Details",icon:CircleDollarSign},
    {path:"/payroll-settings",label:"Payroll setup",icon:Settings2},
  ]},
  {name:"Recruitment",icon:BriefcaseBusiness,items:[{path:"/recruitment",label:"Candidate pipeline",icon:BriefcaseBusiness}]},
  {name:"Reports",icon:FileBarChart,items:[{path:"/reports",label:"Reports",icon:FileBarChart}]},
  {name:"Uploads",icon:FileUp,items:[{path:"/upload",label:"Employee CSV import",icon:FileUp}]},
  {name:"Master Data",icon:Database,items:[
    {path:"/masters/companies",label:"Companies",icon:Landmark},
    {path:"/masters/reporting-types",label:"Reporting types",icon:Network},
    {path:"/masters/business-units",label:"Business units",icon:Boxes},
    {path:"/masters/job-families",label:"Job families",icon:FolderTree},
    {path:"/masters/grades",label:"Grades",icon:Layers},
    {path:"/masters/bands",label:"Bands",icon:Medal},
    {path:"/masters/cost-centers",label:"Cost centers",icon:CircleDollarSign},
  ]},
  {name:"Account",icon:CreditCard,items:[
    {path:"/subscription",label:"Subscription",icon:PackageCheck},
    {path:"/payments",label:"Payment history",icon:CreditCard},
  ]},
];

export function Grouped() {
  const [location, setLocation] = useState("/employees");
  const [expanded, setExpanded] = useState<string[]>(["HRMS"]);
  const link = (item:NavItem) => {
    const Icon = item.icon;
    return <button key={`${item.path}-${item.label}`} type="button" className={`nav-link ${location===item.path ? "selected" : ""}`} onClick={() => setLocation(item.path)}>
      <Icon size={16} strokeWidth={1.8}/>{item.label}
    </button>;
  };
  return <div className="nav-extract">
    <aside className="sidebar">
      <div className="brand"><span className="brand-image"><img src="/__mockup/images/zefohr-logo.svg" alt="ZefoHR"/></span><span className="brand-tagline">PEOPLE, PROCESS &amp; PERFORMANCE.</span></div>
      <p className="nav-heading">Workspace</p>
      <nav aria-label="Grouped workspace navigation">
        <button type="button" className={`nav-link ${location==="/"?"selected":""}`} onClick={() => setLocation("/")}>
          <LayoutDashboard size={17} strokeWidth={1.8}/>Overview
        </button>
        {modules.map(({name,icon:Icon,items})=>{
          const open=expanded.includes(name);
          const id=`extract-${name.toLowerCase().replaceAll(" ","-")}`;
          return <section key={name}>
            <button type="button" className="nav-module-toggle" aria-expanded={open} aria-controls={id}
              onClick={()=>setExpanded(current=>current.includes(name)?current.filter(value=>value!==name):[...current,name])}>
              <Icon size={17}/><span>{name}</span><ChevronDown size={14} className={open?"expanded":""}/>
            </button>
            <div className="nav-submodule-links" id={id} hidden={!open}>{items.map(link)}</div>
          </section>;
        })}
      </nav>
      <div className="sidebar-bottom">
        <div className="help-card"><div className="help-title">Need a hand?<CircleHelp size={15}/></div><p>Our people ops team is here when you need us.</p><a href="mailto:support@zefohr.com">Contact support<ArrowRight size={13}/></a></div>
        <div className="sidebar-profile"><span className="avatar">SA</span><div><strong>Workspace Admin</strong><small>Owner</small></div></div>
      </div>
    </aside>
    <div className="menu-tip">Grouped navigation: core HR, attendance, leave, payroll, recruitment, reports, imports, master data, and account tasks each open on demand.</div>
  </div>;
}
