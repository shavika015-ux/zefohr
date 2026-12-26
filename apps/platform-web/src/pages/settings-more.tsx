import { useMemo, useState, type CSSProperties } from "react";
import { ArrowRight, Search, SlidersHorizontal, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link } from "wouter";
import "./settings-more.css";

export type ServiceCategory = "People" | "Time" | "Pay" | "Talent" | "Admin";

export type Service = {
  id: string;
  title: string;
  description: string;
  category: ServiceCategory;
  href?: string;
  unavailableReason?: string;
  icon: LucideIcon;
};

export type SettingsMoreProps = {
  services: Service[];
  workspaceName: string;
  fullName: string;
  role: string;
  licenseUsage?: { activeUsers: number; userLimit: number | null };
  setupHref?: string;
};

const categories: ServiceCategory[] = ["People", "Time", "Pay", "Talent", "Admin"];

export function SettingsMorePage({
  services,
  workspaceName,
  fullName,
  role,
  licenseUsage,
  setupHref,
}: SettingsMoreProps) {
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<ServiceCategory | "All">("All");
  const [unavailableOnly, setUnavailableOnly] = useState(false);
  const normalizedQuery = query.trim().toLocaleLowerCase();

  const categoryTotals = useMemo(() => services.reduce<Record<ServiceCategory, number>>(
    (totals, service) => {
      totals[service.category] += 1;
      return totals;
    },
    { People: 0, Time: 0, Pay: 0, Talent: 0, Admin: 0 },
  ), [services]);

  const visibleServices = useMemo(() => services.filter((service) => {
    const matchesCategory = activeCategory === "All" || service.category === activeCategory;
    const matchesQuery = !normalizedQuery ||
      `${service.title} ${service.description} ${service.category}`.toLocaleLowerCase().includes(normalizedQuery);
    const matchesAvailability = !unavailableOnly || !service.href;
    return matchesCategory && matchesQuery && matchesAvailability;
  }), [services, activeCategory, normalizedQuery, unavailableOnly]);

  const resetFilters = () => {
    setQuery("");
    setActiveCategory("All");
    setUnavailableOnly(false);
  };
  const accountInitials = fullName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

  return (
    <section className="settings-more" aria-labelledby="settings-more-title">
      <section className="sm-workspace-summary" aria-label="Workspace and account">
        <div className="sm-workspace-brand">
          <span className="sm-workspace-mark"><img src="/platform/brand/zefohr-logo.svg" alt="ZefoHR" /></span>
          <div className="sm-workspace-name">
            <span className="sm-summary-label">Workspace</span>
            <strong>{workspaceName}</strong>
          </div>
        </div>
        {licenseUsage && (
          <div className="sm-license-usage" aria-label={licenseUsage.userLimit === null
            ? `${licenseUsage.activeUsers} active users`
            : `${licenseUsage.activeUsers} of ${licenseUsage.userLimit} user licenses in use`}>
            <span className="sm-license-indicator" aria-hidden="true"><span /></span>
            <span className="sm-license-label">User license usage</span>
            <strong>{licenseUsage.activeUsers}{licenseUsage.userLimit !== null && <> <span>/</span> {licenseUsage.userLimit}</>}</strong>
          </div>
        )}
        {setupHref && (
          <Link href={setupHref} className="sm-setup-link">
            Continue setup <ArrowRight size={14} aria-hidden="true" />
          </Link>
        )}
        <div className="sm-account">
          <span className="sm-account-avatar" aria-hidden="true">{accountInitials || "—"}</span>
          <span className="sm-account-copy"><strong>{fullName}</strong><span>{role}</span></span>
        </div>
      </section>

      <div className="sm-catalog">
        <div className="sm-catalog-top">
          <div className="sm-catalog-title">
            <h1 id="settings-more-title">Services</h1>
            <span className="sm-total" aria-label={`${services.length} services`}>{services.length} <span>modules</span></span>
          </div>
          <div className="sm-search">
            <Search size={17} aria-hidden="true" />
            <input
              aria-label="Search services"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search services"
              aria-controls="sm-service-grid"
            />
            {query && <button type="button" className="sm-clear-search" onClick={() => setQuery("")} aria-label="Clear search"><X size={15} /></button>}
            <button
              type="button"
              className={`sm-search-filter ${unavailableOnly ? "is-active" : ""}`}
              aria-label={unavailableOnly ? "Show all services" : "Show unavailable services only"}
              aria-pressed={unavailableOnly}
              title={unavailableOnly ? "Show all services" : "Show unavailable services only"}
              onClick={() => setUnavailableOnly((current) => !current)}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <nav className="sm-filters" aria-label="Filter services by category">
          <button
            type="button"
            className={`sm-filter ${activeCategory === "All" ? "is-active" : ""}`}
            aria-pressed={activeCategory === "All"}
            onClick={() => setActiveCategory("All")}
          >
            <span className="sm-filter-dot all" />All <span className="sm-filter-count">{services.length}</span>
          </button>
          {categories.map((category) => (
            <button
              type="button"
              className={`sm-filter ${activeCategory === category ? "is-active" : ""}`}
              aria-pressed={activeCategory === category}
              key={category}
              onClick={() => setActiveCategory(category)}
            >
              <span className={`sm-filter-dot ${category.toLowerCase()}`} />{category}
              <span className="sm-filter-count">{categoryTotals[category]}</span>
            </button>
          ))}
          {(query || activeCategory !== "All" || unavailableOnly) && (
            <button type="button" className="sm-reset" onClick={resetFilters}>Reset filters</button>
          )}
        </nav>

        <div className="sm-results-line" aria-live="polite">
          <span>{visibleServices.length === services.length
            ? `All ${services.length} services`
            : `${visibleServices.length} of ${services.length} services`}</span>
          <span className="sm-results-rule" />
          <span>{unavailableOnly ? "Unavailable only" : activeCategory === "All" ? "All areas" : activeCategory}</span>
        </div>

        {visibleServices.length ? (
          <div className="sm-service-grid" id="sm-service-grid">
            {visibleServices.map((service, index) => {
              const Icon = service.icon;
              const reason = service.unavailableReason?.trim() || "Unavailable";
              const contents = <>
                <span className={`sm-service-icon ${service.category.toLowerCase()}`}><Icon size={20} strokeWidth={1.8} aria-hidden="true" /></span>
                <span className="sm-service-copy">
                  <span className="sm-service-title">{service.title}</span>
                  <span className="sm-service-description">{service.description}</span>
                </span>
                {service.href
                  ? <span className="sm-service-arrow" aria-hidden="true"><ArrowRight size={16} /></span>
                  : <span className="sm-unavailable-tag" aria-hidden="true">Unavailable</span>}
              </>;

              return service.href ? (
                <Link
                  href={service.href}
                  key={service.id}
                  className="sm-service-card"
                  style={{ "--sm-card-order": index } as CSSProperties}
                >
                  {contents}
                </Link>
              ) : (
                <div
                  key={service.id}
                  className="sm-service-card is-disabled"
                  aria-disabled="true"
                  aria-label={`${service.title}. ${service.description}. Unavailable: ${reason}`}
                  title={reason}
                  style={{ "--sm-card-order": index } as CSSProperties}
                >
                  {contents}
                  <span className="sm-sr-only">{reason}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="sm-empty" role="status">
            <span className="sm-empty-icon"><Search size={20} /></span>
            <h3>No matching services</h3>
            <p>Try a different search or choose another category.</p>
            <button type="button" className="sm-empty-reset" onClick={resetFilters}>Show all services</button>
          </div>
        )}
      </div>
    </section>
  );
}

export default SettingsMorePage;
