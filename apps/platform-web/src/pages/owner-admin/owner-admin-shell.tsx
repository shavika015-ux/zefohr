import { createContext, useContext, useState, type ReactNode } from "react";
import { LayoutGrid, LogOut, Menu, Monitor, Moon, Shield, SlidersHorizontal, Sun, X } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useSession } from "../../lib/session";
import type { User } from "../../lib/types";
import { appearanceAttributes, useAppearance, type Appearance } from "./appearance";
import "./owner-admin.css";

type NavItem = { href: string; label: string; count?: number };
const navigation: { title: string; rail: string; icon: typeof Shield; items: NavItem[] }[] = [
  { title: "Platform", rail: "Platform", icon: LayoutGrid, items: [
    { href: "/owner-admin", label: "Dashboard" },
    { href: "/owner-admin/tenants", label: "Tenants" },
    { href: "/owner-admin/plans", label: "Plans and billing" },
    { href: "/owner-admin/support-access", label: "Support access" },
  ] },
  { title: "System settings", rail: "Settings", icon: SlidersHorizontal, items: [
    { href: "/owner-admin/pay-cycle-masters", label: "Pay cycle masters", count: 4 },
    { href: "/owner-admin/salary-masters", label: "Salary masters", count: 4 },
    { href: "/owner-admin/statutory-rules", label: "Statutory rule sets", count: 7 },
    { href: "/owner-admin/geography", label: "States and zones" },
    { href: "/owner-admin/calendars", label: "Calendars" },
    { href: "/owner-admin/theme", label: "Theme and layout" },
  ] },
  { title: "Control", rail: "Control", icon: Shield, items: [
    { href: "/owner-admin/audit-log", label: "Audit log" },
    { href: "/owner-admin/releases", label: "Release and versions" },
  ] },
];

type ShellContext = { user: User; openMenu: () => void };
const Shell = createContext<ShellContext | null>(null);

export function OwnerAdminShell({ user, children }: { user: User; children: ReactNode }) {
  const [location] = useLocation();
  const [appearance] = useAppearance();
  const [open, setOpen] = useState(false);
  const active = navigation.find((group) => group.items.some((item) => item.href === location)) ?? navigation[0]!;

  return <Shell.Provider value={{ user, openMenu: () => setOpen(true) }}>
    <div className="oa-frame" {...appearanceAttributes(appearance)}>
      <a className="oa-skip" href="#owner-admin-main">Skip to content</a>
      <div className={`oa-navigation ${open ? "is-open" : ""}`}>
        <nav className="oa-rail" aria-label="Owner Admin areas">
          <span className="oa-rail-logo"><img src="/platform/brand/zefohr-logo.svg" alt="ZefoHR" /></span>
          {navigation.map(({ rail, icon: Icon, items }) => <Link key={rail} href={items[0]!.href}
            className={`oa-rail-link ${active.rail === rail ? "selected" : ""}`} onClick={() => setOpen(false)}>
            <span><Icon size={18} strokeWidth={1.8} /></span>{rail}
          </Link>)}
        </nav>
        <aside className="oa-sidebar">
          <div className="oa-brand">
            <img src="/platform/brand/zefohr-logo.svg" alt="" />
            <span><strong>Owner admin</strong><small>ZefoHR internal</small></span>
            <button type="button" className="oa-close-menu" aria-label="Close navigation" onClick={() => setOpen(false)}><X size={18} /></button>
          </div>
          <nav aria-label="Owner Admin navigation">
            {navigation.map((group) => <section key={group.title}>
              <h2>{group.title}</h2>
              {group.items.map((item) => <Link key={item.href} href={item.href}
                className={`oa-nav-link ${location === item.href ? "selected" : ""}`}
                aria-current={location === item.href ? "page" : undefined} onClick={() => setOpen(false)}>
                <span>{item.label}</span>{item.count !== undefined && <em aria-hidden="true">{item.count}</em>}
              </Link>)}
            </section>)}
          </nav>
        </aside>
      </div>
      {open && <button className="oa-scrim" type="button" aria-label="Close navigation menu" onClick={() => setOpen(false)} />}
      <div className="oa-content">{children}</div>
    </div>
  </Shell.Provider>;
}

const modes: { value: Appearance["mode"]; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light mode", icon: Sun },
  { value: "dark", label: "Dark mode", icon: Moon },
  { value: "system", label: "Use device setting", icon: Monitor },
];

export function Page({ title, crumb, shared, children }: {
  title: string; crumb?: string; shared?: boolean; children: ReactNode;
}) {
  const shell = useContext(Shell)!;
  const session = useSession();
  const [appearance, setAppearance] = useAppearance();
  const [menu, setMenu] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const initials = shell.user.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  async function logout() {
    setLogoutError("");
    try { await session.logout(); }
    catch (problem) { setLogoutError(problem instanceof Error ? problem.message : "Could not sign out."); }
  }
  return <>
    <header className="oa-topbar">
      <button type="button" className="oa-menu" aria-label="Open navigation" onClick={shell.openMenu}><Menu size={19} /></button>
      <h1>{title}</h1>
      {crumb && <span className="oa-crumb">{crumb}</span>}
      <div className="oa-tools">
        {shared && <span className="oa-badge warn oa-shared">Changes affect all companies</span>}
        <div className="oa-modes" role="group" aria-label="Colour mode">
          {modes.map(({ value, label, icon: Icon }) => <button key={value} type="button" title={label} aria-label={label}
            aria-pressed={appearance.mode === value} onClick={() => setAppearance({ ...appearance, mode: value })}><Icon size={15} /></button>)}
        </div>
        <select className="oa-layout-select" aria-label="Layout spacing" value={appearance.spacing}
          onChange={(event) => setAppearance({ ...appearance, spacing: event.target.value as Appearance["spacing"] })}>
          <option value="compact">Layout: Compact</option>
          <option value="comfortable">Layout: Comfortable</option>
          <option value="spacious">Layout: Spacious</option>
        </select>
        <div className="oa-account">
          <button type="button" className="oa-avatar" aria-label="Account" aria-expanded={menu} onClick={() => setMenu(!menu)}>{initials || "OA"}</button>
          {menu && <div className="oa-account-menu">
            <strong>{shell.user.fullName}</strong><small>{shell.user.email}</small>
            <button type="button" className="oa-btn" onClick={() => void logout()}><LogOut size={14} />Sign out</button>
            {logoutError && <p role="alert">{logoutError}</p>}
          </div>}
        </div>
      </div>
    </header>
    <main id="owner-admin-main" className="oa-main">{children}</main>
  </>;
}
