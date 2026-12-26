import { ArrowUpRight, Building2, Check, ChevronRight, CircleUserRound, ClipboardList, CreditCard, Mail, MapPin, Network, Settings2, ShieldCheck, UsersRound } from "lucide-react";
import { Fragment } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { DepartmentsPage } from "../modules/core/pages/departments";
import { DesignationsPage } from "../modules/core/pages/designations";
import { LocationsPage } from "../modules/core/pages/locations";
import { BusinessUnitsPage } from "../modules/core/pages/organisation-masters";
import { ReportingStructurePage } from "../modules/core/pages/reporting-structure";
import { OrganizationPolicy, StructureConfiguration } from "./account-settings";
import { CompanyMasterPage } from "../modules/core/pages/company-master";
import { BasicDetails } from "./basic-details";
import "./manage-account.css";

type AccountDestination = {
  label: string;
  href?: string;
  icon?: typeof UsersRound;
};

const ROOT = "/settings/account";

const setupDestinations: AccountDestination[] = [
  { label: "Organization Details", href: ROOT, icon: Building2 },
  { label: "Organization Policy", href: `${ROOT}/policy`, icon: ClipboardList },
  { label: "Organization Structure", href: `${ROOT}/structure`, icon: Network },
  { label: "Locations", href: `${ROOT}/locations`, icon: MapPin },
  { label: "Departments", href: `${ROOT}/departments`, icon: UsersRound },
  { label: "Designations", href: `${ROOT}/designations`, icon: CircleUserRound },
  { label: "Domains and Rebranding", icon: Settings2 },
  { label: "From Addresses", icon: Mail },
  { label: "Email Authentication", icon: ShieldCheck },
];

const structureDestinations: AccountDestination[] = [
  { label: "Configuration", href: `${ROOT}/structure` },
  { label: "Company", href: `${ROOT}/structure/company` },
  { label: "Business Unit", href: `${ROOT}/structure/business-unit` },
  { label: "Division" },
  { label: "Manage Structure", href: `${ROOT}/structure/manage` },
];

function Destination({ item, active = false }: { item: AccountDestination; active?: boolean }) {
  const Icon = item.icon;
  if (item.href) {
    return (
      <Link
        href={item.href}
        className={`ma-destination ${active ? "is-active" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        {Icon && <Icon size={16} strokeWidth={1.8} aria-hidden="true" />}
        <span>{item.label}</span>
        <ArrowUpRight className="ma-destination-arrow" size={13} aria-hidden="true" />
      </Link>
    );
  }

  return (
    <span
      className={`ma-destination ${active ? "is-active" : "is-disabled"}`}
      aria-current={active ? "page" : undefined}
      aria-disabled={!active}
      title={active ? undefined : `${item.label} is not available yet`}
    >
      {Icon && <Icon size={16} strokeWidth={1.8} aria-hidden="true" />}
      <span>{item.label}</span>
      {!active && <small>Unavailable</small>}
      {active && <Check className="ma-current-check" size={14} aria-hidden="true" />}
    </span>
  );
}

export function ManageAccountPage({ canManageUsers, canViewSubscription }: {
  canManageUsers: boolean;
  canViewSubscription: boolean;
}) {
  const [location] = useLocation();
  const search = useSearch();
  const section = location.slice(ROOT.length).replace(/^\//, "");
  const inStructure = section.startsWith("structure");
  const current = setupDestinations.find((item) => item.href === (inStructure ? `${ROOT}/structure` : location));
  const showRecords = !section && new URLSearchParams(search).get("view") === "records";
  const records = (back?: boolean) => (
    <div className="ma-card">
      <div className="ma-card-head">
        <h2>{back ? "Legal, tax and payroll settings" : "Company"}</h2>
        {back && <Link className="ma-more-link" href={ROOT}>Back to basic details</Link>}
      </div>
      <div className="ma-company-master"><CompanyMasterPage /></div>
    </div>
  );
  const content = () => {
    switch (section) {
      case "policy": return <OrganizationPolicy />;
      case "structure": return <StructureConfiguration />;
      case "structure/company": return records();
      case "structure/business-unit": return <BusinessUnitsPage />;
      case "structure/manage": return <ReportingStructurePage />;
      case "locations": return <LocationsPage embedded />;
      case "departments": return <DepartmentsPage embedded />;
      case "designations": return <DesignationsPage embedded />;
      default: return showRecords ? records(true) : <BasicDetails />;
    }
  };
  const accountAreas: AccountDestination[] = [
    { label: "Users and roles", href: canManageUsers ? "/team" : undefined, icon: UsersRound },
    { label: "Organization Setup", icon: Building2 },
    { label: "User Access Control", href: canManageUsers ? "/team/access" : undefined, icon: ShieldCheck },
    { label: "Manage Service", href: "/settings/more", icon: Settings2 },
    { label: "Automation", icon: Settings2 },
    { label: "Approvals", href: "/masters/approval-workflows", icon: ClipboardList },
    { label: "Subscription", href: canViewSubscription ? "/subscription" : undefined, icon: CreditCard },
  ];

  return (
    <main className="manage-account" aria-label="Manage Account">
      <nav className="ma-account-nav" aria-label="Account areas">
        {accountAreas.map((item) => (
          <Destination key={item.label} item={item} active={item.label === "Organization Setup"} />
        ))}
      </nav>

      <div className="ma-workspace">
        <aside className="ma-setup-rail" aria-label="Organization setup navigation">
          <nav className="ma-setup-nav" aria-label="Organization setup sections">
            {setupDestinations.map((item) => (
              <Fragment key={item.label}>
                <Destination item={item} active={item === current && !inStructure} />
                {inStructure && item.label === "Organization Structure" && (
                  <div className="ma-subnav">
                    {structureDestinations.map((child) => <Destination key={child.label} item={child} active={child.href === location} />)}
                  </div>
                )}
              </Fragment>
            ))}
          </nav>
        </aside>

        <section className="ma-content" aria-label={current?.label ?? "Organization setup"}>
          {content()}
        </section>
      </div>
    </main>
  );
}

export default ManageAccountPage;
