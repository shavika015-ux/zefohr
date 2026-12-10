import { useEffect, useMemo, useState } from "react";
import { Building2, Check, Search, ToggleLeft, ToggleRight } from "lucide-react";
import { api } from "../lib/api";
import { ErrorState, LoadingState } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";

interface ModuleAccess {
  code: string;
  name: string;
  enabled: boolean;
  depends_on: string[];
}

interface Organisation {
  id: string;
  name: string;
  slug: string;
  status: string;
  created_at: string;
  plan_code: string | null;
  plan_name: string | null;
  subscription_status: string | null;
  modules: ModuleAccess[];
}

interface OrganisationPage {
  items: Organisation[];
}

export function OrganisationFeaturesPage() {
  const [items, setItems] = useState<Organisation[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => {
    setError("");
    void api<OrganisationPage>("/platform-admin/organisations")
      .then((result) => setItems(result.items))
      .catch((problem: unknown) => setError(problem instanceof Error ? problem.message : "Could not load organisations."));
  };

  useEffect(() => { load(); }, []);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (items ?? []).filter((item) =>
      !query || `${item.name} ${item.slug} ${item.plan_name ?? ""}`.toLowerCase().includes(query),
    );
  }, [items, search]);

  const changeFeature = async (organisation: Organisation, feature: ModuleAccess) => {
    const enabled = !feature.enabled;
    if (!enabled && !window.confirm(
      `Disable ${feature.name} for ${organisation.name}? People will lose access to this feature, but existing data will be kept.`,
    )) return;
    const key = `${organisation.id}:${feature.code}`;
    setBusy(key);
    setError("");
    try {
      const result = await api<{ changed: Array<{ code: string; enabled: boolean }> }>(
        `/platform-admin/organisations/${organisation.id}/modules/${feature.code}`,
        { method: "PATCH", body: JSON.stringify({ enabled }) },
      );
      const changed = new Map(result.changed.map((entry) => [entry.code, entry.enabled]));
      setItems((current) => current?.map((item) =>
        item.id !== organisation.id ? item : {
          ...item,
          modules: item.modules.map((module) =>
            changed.has(module.code) ? { ...module, enabled: changed.get(module.code)! } : module,
          ),
        },
      ) ?? null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update this feature.");
    } finally {
      setBusy(null);
    }
  };

  if (items === null && error) return <ErrorState message={error} retry={load} />;
  if (items === null) return <LoadingState />;

  return <>
    <PageHeading
      title="Organisation features"
      description="Enable or disable available HRMS features for each organisation."
    />
    <section className="platform-admin-note">
      <Check size={18} />
      <p>Turning a feature off removes access, not data. Disabling HRMS Core also disables Attendance and Payroll; disabling Attendance also disables Payroll. Enabling a feature turns on its required modules.</p>
    </section>
    <section className="panel platform-admin-panel">
      <div className="platform-admin-toolbar">
        <div><h2>Organisations</h2><p>{items.length} organisations in the platform</p></div>
        <label className="platform-admin-search">
          <span>Search organisations</span>
          <span className="platform-admin-search-input"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, slug, or plan" /></span>
        </label>
      </div>
      {error && <p className="error-banner" role="alert">{error}</p>}
      {visible.length === 0
        ? <div className="platform-admin-empty"><Building2 size={25} /><h3>{items.length ? "No organisations match" : "No organisations yet"}</h3><p>{items.length ? "Try another search." : "New organisations will appear here."}</p></div>
        : <div className="organisation-feature-list">
          {visible.map((organisation) => <article className="organisation-feature-card" key={organisation.id}>
            <header className="organisation-feature-header">
              <div className="organisation-icon"><Building2 size={19} /></div>
              <div className="organisation-ident">
                <h3>{organisation.name}</h3>
                <p>{organisation.slug} · {organisation.plan_name ?? "No plan"} · {organisation.status.replaceAll("_", " ")}</p>
              </div>
              {organisation.subscription_status && <span className="status-badge green">{organisation.subscription_status.replaceAll("_", " ")}</span>}
            </header>
            <div className="organisation-module-grid">
              {organisation.modules.map((feature) => <div className="organisation-module-row" key={feature.code}>
                <div><strong>{feature.name}</strong><small>{feature.code}</small></div>
                <button
                  type="button"
                  className={`feature-toggle ${feature.enabled ? "is-enabled" : ""}`}
                  role="switch"
                  aria-checked={feature.enabled}
                  aria-label={`${feature.enabled ? "Disable" : "Enable"} ${feature.name} for ${organisation.name}`}
                  disabled={busy !== null}
                  onClick={() => void changeFeature(organisation, feature)}
                >
                  {busy === `${organisation.id}:${feature.code}` ? <span className="feature-toggle-loading">Saving…</span> : <>
                    <span>{feature.enabled ? "Enabled" : "Disabled"}</span>
                    {feature.enabled ? <ToggleRight size={21} /> : <ToggleLeft size={21} />}
                  </>}
                </button>
              </div>)}
            </div>
          </article>)}
        </div>}
    </section>
  </>;
}
