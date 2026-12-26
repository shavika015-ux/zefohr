import { useState } from "react";
import { Page } from "./owner-admin-shell";
import { Badge, Card, Heading, Note, Rows, Split, Switch, Table, formatDate, money, useLoad, words } from "./ui";

type Audit = {
  id: string; created_at: string; action: string; entity: string; entity_id: string | null;
  actor_name: string | null; company_name: string | null;
};
type Plan = {
  code: string; name: string; description: string; trial_days: number; currency: string; is_active: boolean;
  monthly_amount_minor: string | number | null; annual_amount_minor: string | number | null; tax_basis_points: number | null;
  modules: string[]; subscribed_companies: number; trials: number; past_due: number;
};
const noFilter = { from: "", to: "", who: "", area: "" };

function csvCell(value: string) {
  // Prefix spreadsheet formula characters so exported names cannot run as formulas.
  return `"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
}
function localDay(value: string) {
  return new Date(value).toLocaleDateString("en-CA");
}

export function OwnerAdminAuditLog() {
  const { data, error, loading } = useLoad<{ items: Audit[] }>("/platform-admin/owner-admin/audit-log?limit=500");
  const [draft, setDraft] = useState(noFilter);
  const [filter, setFilter] = useState(noFilter);
  const items = data?.items ?? [];
  const people = [...new Set(items.map((item) => item.actor_name ?? "System"))].sort();
  const areas = [...new Set(items.map((item) => item.entity))].sort();
  const visible = items.filter((item) =>
    (!filter.from || localDay(item.created_at) >= filter.from) && (!filter.to || localDay(item.created_at) <= filter.to) &&
    (!filter.who || (item.actor_name ?? "System") === filter.who) && (!filter.area || item.entity === filter.area));

  function exportCsv() {
    const rows = [["When", "Who", "Action", "Area", "Company"], ...visible.map((item) =>
      [item.created_at, item.actor_name ?? "System", item.action, item.entity, item.company_name ?? "Platform-wide"])];
    const url = URL.createObjectURL(new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url; link.download = "zefohr-audit-log.csv"; link.click();
    URL.revokeObjectURL(url);
  }

  return <Page title="Audit log" crumb="Every change to masters, rules and tenant access">
    {error && <Note tone="bad">{error}</Note>}
    <Heading title="Audit log">Every change to masters, rules and tenant access.</Heading>
    <Split side={<>
      <Card title="Filter"><form className="oa-card-body" onSubmit={(event) => { event.preventDefault(); setFilter(draft); }}>
        <div className="oa-pair">
          <label>From<input type="date" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
          <label>To<input type="date" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
        </div>
        <label>Who<select value={draft.who} onChange={(event) => setDraft({ ...draft, who: event.target.value })}>
          <option value="">Everyone</option>{people.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>Area<select value={draft.area} onChange={(event) => setDraft({ ...draft, area: event.target.value })}>
          <option value="">All</option>{areas.map((area) => <option key={area} value={area}>{words(area)}</option>)}
        </select></label>
        <div className="oa-actions">
          <button type="button" className="oa-btn" onClick={() => { setDraft(noFilter); setFilter(noFilter); }}>Reset</button>
          <button type="submit" className="oa-btn primary">Apply filter</button>
        </div>
      </form></Card>
      <Note><strong>{visible.length} entries</strong> match. The latest 500 records are loaded.</Note>
    </>}>
      <Card title="Audit log" action={<button type="button" className="oa-btn primary" disabled={!visible.length} onClick={exportCsv}>Export</button>}
        foot="Entries cannot be edited or deleted.">
        <Table head={["When", "Who", "Action", "Item", "Company"]} loading={loading} empty={!visible.length && "No matching entries."}>
          {visible.map((item) => <tr key={item.id}>
            <td>{formatDate(item.created_at, true)}</td><td>{item.actor_name ?? "System"}</td>
            <td>{words(item.action)}</td><td>{words(item.entity)}</td><td>{item.company_name ?? "Platform-wide"}</td>
          </tr>)}
        </Table>
      </Card>
    </Split>
  </Page>;
}

export function OwnerAdminPlans() {
  const { data, error, loading } = useLoad<{ items: Plan[] }>("/platform-admin/owner-admin/plans");
  const [code, setCode] = useState("");
  const items = data?.items ?? [];
  const selected = items.find((item) => item.code === code) ?? items[0];
  return <Page title="Plans and billing" crumb="Plans, prices and what each includes">
    {error && <Note tone="bad">{error}</Note>}
    <Heading title="Plans and billing">Plans, prices and what each includes.</Heading>
    <Split side={<>
      {selected && <Card title={`Plan · ${selected.name}`}><div className="oa-card-body">
        {selected.description && <p>{selected.description}</p>}
        <Rows items={[
          ["Monthly price", money(selected.monthly_amount_minor, selected.currency)],
          ["Annual price", money(selected.annual_amount_minor, selected.currency)],
          ["Tax", selected.tax_basis_points === null ? "Not set" : `${(selected.tax_basis_points / 100).toFixed(2)}%`],
          ["Trial length", `${selected.trial_days} days`],
          ["On trial", selected.trials],
          ["Past due", selected.past_due],
        ]} />
        <strong>Includes</strong>
        <p>{selected.modules.length ? selected.modules.join(", ") : "No modules configured."}</p>
      </div></Card>}
      <Note>Pricing is read-only here. Prices come from the website pricing list.</Note>
    </>}>
      <Card title="Plans">
        <Table head={["Plan", "Monthly price", "Companies", "Active"]} loading={loading} empty={!items.length && "No plans found."}>
          {items.map((plan) => <tr key={plan.code} className={selected?.code === plan.code ? "selected" : ""}>
            <td><button type="button" className="oa-link" onClick={() => setCode(plan.code)}>{plan.name}</button></td>
            <td>{money(plan.monthly_amount_minor, plan.currency)}</td><td>{plan.subscribed_companies}</td>
            <td><Switch label={`${plan.name} active`} checked={plan.is_active} disabled /></td>
          </tr>)}
        </Table>
      </Card>
    </Split>
  </Page>;
}

export function OwnerAdminSupportAccess() {
  return <Page title="Support access" crumb="Time-limited, read-only access to a company">
    <Heading title="Support access">Time-limited, read-only access to a company, with the company’s approval.</Heading>
    <Split side={<Card title="How access is planned to work"><ul className="oa-card-body">
      <li>Read-only by default. Write access needs a second approver.</li>
      <li>The company admin approves each request.</li>
      <li>Access ends on its own after 24 or 72 hours.</li>
      <li>Salary figures stay hidden unless the company turns them on.</li>
    </ul></Card>}>
      <Card title="Requests" action={<><Badge tone="warn">Not available yet</Badge><button type="button" className="oa-btn primary" disabled>+ Request access</button></>}>
        <Table head={["Request", "Company", "Requested by", "Reason", "Expires", "Status"]}
          empty="Support access requests are not built yet. No one can open a company workspace from here.">{null}</Table>
      </Card>
    </Split>
  </Page>;
}

export function OwnerAdminReleases() {
  return <Page title="Release and versions" crumb="Rule-set and app releases">
    <Heading title="Release and versions">Rule-set and app releases, and which version each company is on.</Heading>
    <Card title="Releases" action={<><Badge tone="warn">Not available yet</Badge><button type="button" className="oa-btn primary" disabled>+ New release</button></>}>
      <Table head={["Version", "Date", "Type", "Contents", "Status"]}
        empty="Releases are not tracked yet, so there is nothing to publish or roll back here.">{null}</Table>
    </Card>
  </Page>;
}
