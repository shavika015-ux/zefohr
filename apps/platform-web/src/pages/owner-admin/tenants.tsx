import { useState } from "react";
import { Link } from "wouter";
import { Page } from "./owner-admin-shell";
import type { Organisation } from "./dashboard";
import { Badge, Card, Heading, Note, Rows, Split, Table, formatDate, statusTone, useLoad, words } from "./ui";

function renewal(item: Organisation) {
  if (item.subscription_status === "trial") {
    if (!item.trial_ends_at) return "Trial";
    const ended = new Date(item.trial_ends_at).getTime() < Date.now();
    return `Trial ${ended ? "ended" : "ends"} ${formatDate(item.trial_ends_at)}`;
  }
  return formatDate(item.current_period_end);
}

export function OwnerAdminTenants() {
  const { data, error, loading } = useLoad<{ items: Organisation[] }>("/platform-admin/organisations");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const items = data?.items ?? [];
  const needle = query.trim().toLowerCase();
  const visible = items.filter((item) => `${item.name} ${item.slug} ${item.plan_name ?? ""} ${item.status}`.toLowerCase().includes(needle));
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0];

  return <Page title="Tenants" crumb="Every company on ZefoHR">
    {error && <Note tone="bad">{error}</Note>}
    <Heading title="Tenants">Every company on ZefoHR.</Heading>
    <Split side={<>
      {selected && <Card title={selected.name}><div className="oa-card-body">
        <Rows items={[
          ["Plan", selected.plan_name ?? "Not assigned"],
          ["Subscription", words(selected.subscription_status)],
          ["User accounts", selected.user_count ?? "—"],
          ["Owner", selected.owner_name || "—"],
          ["Created", formatDate(selected.created_at)],
          ["Modules on", `${selected.modules.filter((module) => module.enabled).length} of ${selected.modules.length}`],
        ]} />
        <div className="oa-actions"><Link className="oa-btn primary" href="/organisations/features">Manage features</Link></div>
      </div></Card>}
      <Note>Adding companies, changing plans and support access are not available from this screen yet.</Note>
    </>}>
      <Card title="Companies" foot={`${visible.length} of ${items.length} companies shown`}
        action={<input type="search" aria-label="Search companies" placeholder="Search companies" value={query} onChange={(event) => setQuery(event.target.value)} style={{ maxWidth: 220 }} />}>
        <Table head={["Company", "Plan", "Users", "Status", "Renewal"]} loading={loading} empty={!visible.length && "No companies found."}>
          {visible.map((item) => <tr key={item.id} className={selected?.id === item.id ? "selected" : ""}>
            <td><button type="button" className="oa-link" onClick={() => setSelectedId(item.id)}>{item.name}</button></td>
            <td>{item.plan_name ?? "—"}</td>
            <td>{item.user_count ?? "—"}</td>
            <td><Badge tone={statusTone(item.status)}>{words(item.status)}</Badge></td>
            <td>{renewal(item)}</td>
          </tr>)}
        </Table>
      </Card>
    </Split>
  </Page>;
}
