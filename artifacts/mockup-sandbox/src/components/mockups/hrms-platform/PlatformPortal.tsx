import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  CreditCard,
  Download,
  FileText,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  PackageCheck,
  ReceiptText,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";

type PortalSection = "overview" | "subscription" | "payments";

const modules = [
  {
    name: "HRMS Core",
    detail: "Employee records & people operations",
    price: "₹ 1,499",
    icon: UsersRound,
    tone: "cyan",
  },
  {
    name: "Attendance",
    detail: "Time, shifts & leave management",
    price: "₹ 697",
    icon: Clock3,
    tone: "blue",
  },
  {
    name: "Payroll",
    detail: "Payroll workflows & payslips",
    price: "₹ 1,299",
    icon: ReceiptText,
    tone: "lavender",
  },
];

const payments = [
  { date: "01 Jul 2025", ref: "ZHR-INV-2507", amount: "₹ 3,497.64", status: "Paid" },
  { date: "01 Jun 2025", ref: "ZHR-INV-2506", amount: "₹ 3,497.64", status: "Paid" },
  { date: "01 May 2025", ref: "ZHR-INV-2505", amount: "₹ 3,497.64", status: "Paid" },
];

const navItems: { id: PortalSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "subscription", label: "Subscription", icon: PackageCheck },
  { id: "payments", label: "Payment history", icon: CreditCard },
];

function formatSection(section: PortalSection) {
  if (section === "payments") return "Payment history";
  return section === "subscription" ? "Subscription" : "Overview";
}

export function PlatformPortal() {
  const [section, setSection] = useState<PortalSection>("overview");
  const [notice, setNotice] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  };

  const navigate = (next: PortalSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  const downloadReceipt = (reference: string, date: string, amount: string) => {
    const contents = `ZefoHR preview receipt\nReference,Date,Amount,Status\n${reference},${date},${amount},Paid\n\nDemo data only`;
    const blob = new Blob([contents], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${reference.toLowerCase()}-preview.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    showNotice("Preview receipt downloaded");
  };

  return (
    <div className="min-h-[100dvh] bg-[#f3f7fa] font-sans text-[#162d4a] selection:bg-cyan-100">
      <div className="flex min-h-[100dvh]">
        <aside className="hidden w-[252px] shrink-0 flex-col bg-[#102b4b] px-5 py-6 text-white md:flex">
          <div className="flex items-center gap-3 px-2">
            <div className="grid h-10 w-10 place-items-center rounded-[14px] bg-[#20c4d7] text-[#0c2a49] shadow-[0_8px_24px_rgba(23,196,215,.19)]">
              <span className="text-[21px] font-black tracking-[-.09em]">z</span>
            </div>
            <div>
              <div className="text-[19px] font-bold tracking-[-.04em]">zefo<span className="text-[#42d1df]">HR</span></div>
              <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[.17em] text-[#91a8be]">People, in sync</div>
            </div>
          </div>

          <div className="mt-12 px-3 text-[10px] font-bold uppercase tracking-[.15em] text-[#7590aa]">Workspace</div>
          <nav aria-label="Workspace navigation" className="mt-3 space-y-1">
            {navItems.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => navigate(id)}
                aria-current={section === id ? "page" : undefined}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#51d8e5] ${
                  section === id
                    ? "bg-[#1e4264] text-white shadow-[inset_3px_0_0_#42d3df]"
                    : "text-[#a8bbcd] hover:bg-[#183956] hover:text-white"
                }`}
              >
                <Icon size={17} strokeWidth={1.8} className={section === id ? "text-[#48d3df]" : "text-[#8da6bd]"} />
                {label}
                {id === "payments" && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#50d2df]" />}
              </button>
            ))}
          </nav>

          <div className="mt-auto">
            <div className="rounded-2xl border border-white/10 bg-[#183957] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#b9ccdc]">Need a hand?</span>
                <CircleHelp size={15} className="text-[#56d2de]" />
              </div>
              <p className="mt-2 text-[12px] leading-[1.6] text-[#8fa9bf]">Our people ops team is here when you need us.</p>
              <button
                type="button"
                onClick={() => showNotice("Help centre preview is ready to explore")}
                className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#53d3df] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#51d8e5]"
              >
                Visit help centre <ArrowRight size={13} />
              </button>
            </div>
            <div className="mt-5 flex items-center gap-3 border-t border-white/10 px-2 pt-5">
              <div className="grid h-9 w-9 place-items-center rounded-full bg-[#e2f4f6] text-[12px] font-bold text-[#12607b]">TA</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-semibold">Tenant admin</div>
                <div className="mt-0.5 text-[10px] text-[#90a8bc]">Workspace owner</div>
              </div>
              <button type="button" aria-label="Account options" onClick={() => showNotice("Account settings are part of this preview")} className="rounded-md p-1 text-[#96aec2] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#51d8e5]">
                <MoreHorizontal size={18} />
              </button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 border-b border-[#e2ebf1] bg-[#f8fbfd]/95 backdrop-blur-md">
            <div className="mx-auto flex h-[72px] max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-11">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
                  aria-expanded={mobileMenuOpen}
                  onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                  className="rounded-lg border border-[#deeaef] p-2 text-[#3b5b76] md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]"
                >
                  {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
                </button>
                <div className="md:hidden">
                  <div className="text-[15px] font-bold tracking-[-.04em]">zefo<span className="text-[#08aabd]">HR</span></div>
                </div>
                <div className="hidden items-center gap-2 text-[12px] text-[#8295a7] md:flex">
                  <span>Workspace</span><span className="text-[#b7c4ce]">/</span>
                  <span className="font-semibold text-[#38536e]">{formatSection(section)}</span>
                </div>
              </div>
              <div className="flex items-center gap-3 sm:gap-5">
                <div className="hidden items-center gap-2 rounded-full border border-[#cceef1] bg-[#ecfafb] px-3 py-1.5 sm:flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#13b9bd]" />
                  <span className="text-[10px] font-bold uppercase tracking-[.11em] text-[#237a81]">Preview workspace</span>
                </div>
                <button type="button" aria-label="Notifications" onClick={() => showNotice("You’re all caught up")} className="relative rounded-xl p-2 text-[#59738a] transition-colors hover:bg-[#eaf1f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]">
                  <Bell size={18} strokeWidth={1.8} />
                  <span className="absolute right-[7px] top-[6px] h-1.5 w-1.5 rounded-full bg-[#20b8c8] ring-2 ring-[#f8fbfd]" />
                </button>
                <div className="hidden h-7 w-px bg-[#dfe8ed] sm:block" />
                <button type="button" onClick={() => showNotice("Workspace profile preview")} className="flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 hover:bg-[#eaf1f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-[#dceff2] text-[11px] font-bold text-[#176578]">TA</span>
                  <span className="hidden text-left text-[11px] font-semibold text-[#405a72] sm:block">Admin</span>
                  <ChevronDown size={14} className="hidden text-[#8295a7] sm:block" />
                </button>
              </div>
            </div>
            {mobileMenuOpen && (
              <nav aria-label="Mobile workspace navigation" className="border-t border-[#e2ebf1] bg-[#f8fbfd] px-4 py-2 md:hidden">
                {navItems.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" onClick={() => navigate(id)} aria-current={section === id ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm ${section === id ? "bg-[#e2f5f6] font-semibold text-[#126b7b]" : "text-[#526c83]"}`}>
                    <Icon size={16} />{label}
                  </button>
                ))}
              </nav>
            )}
          </header>

          <div className="mx-auto max-w-[1440px] px-5 pb-12 pt-8 sm:px-8 sm:pt-10 lg:px-11">
            <div className="mb-7 flex flex-col justify-between gap-4 sm:mb-9 sm:flex-row sm:items-end">
              <div>
                <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.14em] text-[#7390a5]">
                  <CalendarDays size={14} /> Tuesday, 15 July 2025
                </div>
                <h1 className="text-[28px] font-semibold tracking-[-.045em] text-[#17324f] sm:text-[34px]">
                  {section === "overview" ? "Good morning, admin" : formatSection(section)}
                  {section === "overview" && <span className="text-[#17aebe]">.</span>}
                </h1>
                <p className="mt-1.5 text-[13px] text-[#71879a]">
                  {section === "overview" ? "A clear view of your people operations, all in one place." : section === "subscription" ? "Your plan, modules and renewal details." : "A record of recent subscription payments."}
                </p>
              </div>
              {section !== "payments" && (
                <button type="button" onClick={() => navigate("subscription")} className="inline-flex w-fit items-center gap-2 rounded-xl bg-[#113453] px-4 py-2.5 text-[12px] font-semibold text-white shadow-[0_5px_14px_rgba(17,52,83,.12)] transition-all hover:-translate-y-0.5 hover:bg-[#17466c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18bfd0] focus-visible:ring-offset-2">
                  Manage subscription <ArrowRight size={15} />
                </button>
              )}
            </div>

            <div className="mb-6 flex items-start gap-3 rounded-xl border border-[#d8eaf0] bg-[#edf8fa] px-4 py-3.5 sm:items-center">
              <div className="mt-0.5 rounded-lg bg-[#d7f1f3] p-1.5 text-[#168999] sm:mt-0"><ShieldCheck size={16} /></div>
              <div className="flex-1 text-[11px] leading-[1.6] text-[#587789] sm:text-[12px]">
                <span className="font-bold text-[#315d70]">Demo environment</span>
                <span className="mx-1.5 hidden text-[#a5bec7] sm:inline">·</span>
                This is illustrative preview data, not a live account or production billing record.
              </div>
              <button type="button" aria-label="Dismiss demo environment notice" onClick={(event) => event.currentTarget.parentElement?.classList.add("hidden")} className="rounded-md p-1 text-[#7395a2] hover:bg-[#deeff1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]"><X size={15} /></button>
            </div>

            {section === "overview" && (
              <div className="animate-in fade-in duration-300">
                <section className="relative overflow-hidden rounded-[22px] bg-[#123653] px-5 py-6 text-white shadow-[0_14px_34px_rgba(19,54,83,.11)] sm:px-8 sm:py-7">
                  <div className="pointer-events-none absolute -right-8 -top-24 h-72 w-72 rounded-full border border-[#4acbda]/15" />
                  <div className="pointer-events-none absolute -right-1 -top-16 h-56 w-56 rounded-full border border-[#4acbda]/20" />
                  <div className="pointer-events-none absolute right-12 top-9 h-28 w-28 rounded-full bg-[#11b9ce]/10 blur-[1px]" />
                  <div className="relative grid gap-7 md:grid-cols-[1fr_auto] md:items-center">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-[#6bd7df]/30 bg-[#2fc3d1]/15 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[.13em] text-[#8be7e8]">Subscription active</span>
                        <span className="text-[10px] text-[#a6bdcd]">Preview status</span>
                      </div>
                      <h2 className="mt-4 text-[23px] font-semibold tracking-[-.04em] sm:text-[27px]">Your people workspace, together.</h2>
                      <p className="mt-1.5 max-w-[510px] text-[12px] leading-5 text-[#b6c9d6]">Three connected modules. One calm place to keep everyday people operations moving.</p>
                      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[#c5d4df]">
                        <span className="inline-flex items-center gap-1.5"><Check size={14} className="text-[#63d9de]" /> 3 modules included</span>
                        <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} className="text-[#63d9de]" /> Renews 01 Aug 2025</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-6 border-t border-white/10 pt-5 md:border-l md:border-t-0 md:pl-8 md:pt-0">
                      <div>
                        <div className="text-[10px] font-medium uppercase tracking-[.13em] text-[#a9c1d0]">Monthly total</div>
                        <div className="mt-1 text-[26px] font-semibold tracking-[-.05em]">₹ 3,497<span className="text-[15px] text-[#a9c1d0]">.64</span></div>
                        <div className="mt-1 text-[10px] text-[#9bb4c6]">Including applicable taxes</div>
                      </div>
                      <div className="h-[60px] w-px bg-white/10" />
                      <button type="button" aria-label="View subscription details" onClick={() => navigate("subscription")} className="grid h-10 w-10 place-items-center rounded-xl border border-white/15 text-[#a8e8eb] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#51d8e5]"><ArrowRight size={17} /></button>
                    </div>
                  </div>
                </section>

                <section className="mt-7">
                  <div className="mb-3 flex items-end justify-between">
                    <div>
                      <h2 className="text-[16px] font-semibold tracking-[-.025em] text-[#213c57]">Your modules</h2>
                      <p className="mt-1 text-[11px] text-[#8295a5]">Included in your current subscription</p>
                    </div>
                    <button type="button" onClick={() => navigate("subscription")} className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16899a] hover:text-[#10576a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]">View plan <ArrowRight size={13} /></button>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-3">
                    {modules.map((module) => {
                      const Icon = module.icon;
                      const iconColor = module.tone === "cyan" ? "text-[#108b9c] bg-[#e0f5f6]" : module.tone === "blue" ? "text-[#3c75a1] bg-[#e9f1f8]" : "text-[#6d6ba1] bg-[#efeff9]";
                      return (
                        <button key={module.name} type="button" onClick={() => navigate("subscription")} className="group flex min-h-[121px] items-start gap-3.5 rounded-2xl border border-[#e2ebf0] bg-[#fbfdfe] p-4 text-left shadow-[0_2px_8px_rgba(30,62,88,.025)] transition-all hover:-translate-y-0.5 hover:border-[#b7dce2] hover:shadow-[0_8px_20px_rgba(30,62,88,.07)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd] sm:p-5">
                          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${iconColor}`}><Icon size={19} strokeWidth={1.8} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="text-[13px] font-semibold text-[#27435c]">{module.name}</span>
                              <span className="rounded-full bg-[#e6f6ef] px-2 py-1 text-[9px] font-bold text-[#438269]">Included</span>
                            </span>
                            <span className="mt-1 block text-[10px] leading-4 text-[#8597a6]">{module.detail}</span>
                            <span className="mt-3 flex items-center justify-between text-[11px] font-semibold text-[#3c576e]"><span>{module.price}<span className="font-normal text-[#91a1ad]"> / month</span></span><ArrowRight size={14} className="text-[#a1b6c3] transition-transform group-hover:translate-x-1 group-hover:text-[#1398a9]" /></span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <div className="mt-7 grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
                  <section className="rounded-2xl border border-[#e2ebf0] bg-[#fbfdfe] p-5 sm:p-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-[15px] font-semibold tracking-[-.02em] text-[#213c57]">Subscription at a glance</h2>
                        <p className="mt-1 text-[10px] text-[#8799a8]">A little more detail, without the digging.</p>
                      </div>
                      <button type="button" aria-label="Subscription details" onClick={() => navigate("subscription")} className="rounded-lg p-2 text-[#7891a3] hover:bg-[#edf4f7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]"><ArrowUpRight size={16} /></button>
                    </div>
                    <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[#ebf0f3] pt-4 sm:grid-cols-3">
                      <div><div className="text-[10px] text-[#8799a8]">Plan</div><div className="mt-1 text-[12px] font-semibold text-[#38526a]">Monthly · 3 modules</div></div>
                      <div><div className="text-[10px] text-[#8799a8]">Next renewal</div><div className="mt-1 text-[12px] font-semibold text-[#38526a]">01 Aug 2025</div></div>
                      <div className="col-span-2 sm:col-span-1"><div className="text-[10px] text-[#8799a8]">Billing cadence</div><div className="mt-1 text-[12px] font-semibold text-[#38526a]">Monthly in advance</div></div>
                    </div>
                  </section>
                  <section className="rounded-2xl border border-[#e2ebf0] bg-[#fbfdfe] p-5 sm:p-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-[15px] font-semibold tracking-[-.02em] text-[#213c57]">Latest payment</h2>
                        <p className="mt-1 text-[10px] text-[#8799a8]">Most recent entry in this preview</p>
                      </div>
                      <span className="rounded-full bg-[#e7f6ee] px-2.5 py-1 text-[9px] font-bold text-[#45866b]">Paid</span>
                    </div>
                    <div className="mt-4 flex items-end justify-between border-t border-[#ebf0f3] pt-4">
                      <div><div className="text-[23px] font-semibold tracking-[-.05em] text-[#28435d]">₹ 3,497.64</div><div className="mt-1 text-[10px] text-[#8799a8]">01 Jul 2025 · ZHR-INV-2507</div></div>
                      <button type="button" onClick={() => navigate("payments")} className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#16899a] hover:text-[#10576a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]">All payments <ArrowRight size={13} /></button>
                    </div>
                  </section>
                </div>
              </div>
            )}

            {section === "subscription" && (
              <div className="animate-in fade-in duration-300">
                <section className="overflow-hidden rounded-[22px] border border-[#deeaef] bg-[#fbfdfe]">
                  <div className="flex flex-col justify-between gap-5 bg-[#123653] px-5 py-6 text-white sm:flex-row sm:items-center sm:px-7">
                    <div>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#64d9dc]/30 bg-[#2fc3d1]/15 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[.12em] text-[#8be7e8]"><span className="h-1.5 w-1.5 rounded-full bg-[#66deda]" /> Active · preview</span>
                      <h2 className="mt-3 text-[22px] font-semibold tracking-[-.04em]">Monthly workspace plan</h2>
                      <p className="mt-1 text-[11px] text-[#b0c4d2]">Renews 01 Aug 2025 · Monthly in advance</p>
                    </div>
                    <div className="flex items-center gap-4">
                      <div><div className="text-[10px] text-[#a9bdcc]">Total per month</div><div className="mt-1 text-[24px] font-semibold tracking-[-.05em]">₹ 3,497.64</div><div className="text-[9px] text-[#a9bdcc]">Inclusive of applicable taxes</div></div>
                      <button type="button" onClick={() => showNotice("Plan changes are not enabled in this static preview")} className="rounded-xl border border-white/20 px-3 py-2 text-[10px] font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#51d8e5]">Change plan</button>
                    </div>
                  </div>
                  <div className="px-5 py-5 sm:px-7">
                    <div className="mb-3 flex items-center justify-between">
                      <div><h3 className="text-[13px] font-semibold text-[#29445d]">Included modules</h3><p className="mt-1 text-[10px] text-[#8498a7]">Your current monthly selection</p></div>
                      <span className="text-[10px] font-medium text-[#8498a7]">3 modules</span>
                    </div>
                    <div className="divide-y divide-[#edf1f3]">
                      {modules.map((module) => {
                        const Icon = module.icon;
                        return <div key={module.name} className="flex items-center gap-3 py-3.5">
                          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#e7f6f7] text-[#148b9b]"><Icon size={17} /></span>
                          <div className="min-w-0 flex-1"><div className="text-[12px] font-semibold text-[#37536b]">{module.name}</div><div className="mt-0.5 text-[10px] text-[#8799a8]">{module.detail}</div></div>
                          <span className="rounded-full bg-[#e7f6ee] px-2 py-1 text-[9px] font-bold text-[#45866b]">Included</span>
                          <div className="w-[94px] text-right text-[11px] font-semibold text-[#3c576e]">{module.price}<span className="font-normal text-[#91a1ad]"> / mo</span></div>
                        </div>;
                      })}
                    </div>
                    <div className="mt-2 border-t border-[#e7eef2] pt-4">
                      <div className="ml-auto max-w-[250px] space-y-2 text-[11px]">
                        <div className="flex justify-between text-[#7b91a1]"><span>Module subtotal</span><span>₹ 3,495.00</span></div>
                        <div className="flex justify-between text-[#7b91a1]"><span>Tax (illustrative)</span><span>₹ 2.64</span></div>
                        <div className="flex justify-between border-t border-[#e8eef1] pt-2 text-[13px] font-bold text-[#27445d]"><span>Monthly total</span><span>₹ 3,497.64</span></div>
                      </div>
                    </div>
                  </div>
                </section>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div className="flex gap-3 rounded-2xl border border-[#e2ebf0] bg-[#fbfdfe] p-5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#e5f5f7] text-[#148b9b]"><CalendarDays size={17} /></span>
                    <div><h3 className="text-[12px] font-semibold text-[#37536b]">Next renewal</h3><p className="mt-1 text-[11px] text-[#7e94a4]">01 Aug 2025</p><p className="mt-1 text-[10px] text-[#9aabb6]">Your monthly plan renews automatically in this demo scenario.</p></div>
                  </div>
                  <div className="flex gap-3 rounded-2xl border border-[#e2ebf0] bg-[#fbfdfe] p-5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eaf0f8] text-[#5578a0]"><CreditCard size={17} /></span>
                    <div><h3 className="text-[12px] font-semibold text-[#37536b]">Billing method</h3><p className="mt-1 text-[11px] text-[#7e94a4]">Payment method on file</p><p className="mt-1 text-[10px] text-[#9aabb6]">Details are not shown in this preview.</p></div>
                  </div>
                </div>
                <div className="mt-5 flex flex-col items-start justify-between gap-3 rounded-xl border border-[#e2ebf0] bg-[#f8fbfd] px-4 py-3 sm:flex-row sm:items-center">
                  <p className="text-[10px] leading-5 text-[#7a90a1]">This static preview does not process plan changes or payments.</p>
                  <button type="button" onClick={() => navigate("payments")} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#16899a] hover:text-[#10576a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]">View payment history <ArrowRight size={14} /></button>
                </div>
              </div>
            )}

            {section === "payments" && (
              <div className="animate-in fade-in duration-300">
                <section className="overflow-hidden rounded-[20px] border border-[#e2ebf0] bg-[#fbfdfe]">
                  <div className="flex flex-col justify-between gap-3 border-b border-[#e9eff2] px-5 py-5 sm:flex-row sm:items-center sm:px-6">
                    <div><h2 className="text-[15px] font-semibold text-[#29445d]">Recent transactions</h2><p className="mt-1 text-[10px] text-[#8799a8]">Preview records · amounts in Indian rupees</p></div>
                    <button type="button" onClick={() => showNotice("All available preview records are shown")} className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce8ed] px-3 py-2 text-[10px] font-semibold text-[#567187] transition-colors hover:bg-[#f1f7f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]"><Download size={13} /> Export list</button>
                  </div>
                  <div className="hidden grid-cols-[1.15fr_1.2fr_1fr_.8fr_40px] gap-4 bg-[#f5f9fb] px-6 py-3 text-[9px] font-bold uppercase tracking-[.1em] text-[#8a9dab] sm:grid">
                    <span>Payment date</span><span>Reference</span><span>Amount</span><span>Status</span><span />
                  </div>
                  <div className="divide-y divide-[#edf1f3]">
                    {payments.map((payment) => (
                      <div key={payment.ref} className="grid gap-2 px-5 py-4 sm:grid-cols-[1.15fr_1.2fr_1fr_.8fr_40px] sm:items-center sm:gap-4 sm:px-6">
                        <div className="text-[11px] font-semibold text-[#405a71]">{payment.date}</div>
                        <div className="flex items-center gap-2 text-[10px] text-[#8295a4] sm:text-[11px]"><FileText size={14} className="text-[#94aab8]" />{payment.ref}</div>
                        <div className="text-[12px] font-semibold text-[#37536b]">{payment.amount}</div>
                        <div><span className="inline-flex items-center gap-1 rounded-full bg-[#e7f6ee] px-2 py-1 text-[9px] font-bold text-[#45866b]"><Check size={11} />{payment.status}</span></div>
                        <button type="button" aria-label={`Download preview receipt ${payment.ref}`} onClick={() => downloadReceipt(payment.ref, payment.date, payment.amount)} className="flex w-fit items-center gap-1 rounded-lg p-1.5 text-[#718b9d] transition-colors hover:bg-[#e9f4f6] hover:text-[#16899a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#13b9cd]">
                          <Download size={14} /><span className="text-[10px] sm:hidden">Receipt</span>
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between border-t border-[#e9eff2] bg-[#f9fbfc] px-5 py-3 text-[10px] text-[#8799a8] sm:px-6">
                    <span>3 preview records</span>
                    <span>Most recent first</span>
                  </div>
                </section>
                <div className="mt-4 flex gap-3 rounded-xl border border-[#d8eaf0] bg-[#edf8fa] p-4">
                  <div className="mt-0.5 text-[#168999]"><ShieldCheck size={16} /></div>
                  <p className="text-[10px] leading-[1.65] text-[#64808f]"><span className="font-semibold text-[#315d70]">Preview data only.</span> References, dates and amounts are illustrative. Receipt downloads create a local demo CSV and do not represent tax invoices.</p>
                </div>
              </div>
            )}
            <footer className="mt-10 flex flex-col justify-between gap-2 border-t border-[#e2ebf0] pt-5 text-[9px] text-[#93a3af] sm:flex-row sm:items-center">
              <span>ZefoHR · People operations, made clearer.</span>
              <span>Static product preview · Data shown is illustrative</span>
            </footer>
          </div>
        </main>
      </div>
      {notice && (
        <div role="status" aria-live="polite" className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-[#173c59] px-4 py-3 text-[11px] font-medium text-white shadow-[0_12px_32px_rgba(20,49,72,.22)]">
          <Check size={15} className="text-[#65d9dd]" />{notice}
          <button type="button" aria-label="Dismiss notification" onClick={() => setNotice("")} className="ml-2 rounded p-0.5 text-white/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#51d8e5]"><X size={13} /></button>
        </div>
      )}
    </div>
  );
}

export default PlatformPortal;
