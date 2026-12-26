import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Page } from "./owner-admin-shell";
import { Badge, Card, Heading, Note, Split, Table, errorText, formatDate, statusTone, useLoad, words } from "./ui";

type RuleCode = "pf" | "esi" | "professional_tax" | "lwf" | "minimum_wage" | "bonus" | "gratuity";
type Jurisdiction = "all_india" | "state" | "zone";
type Rule = {
  id: string; rule_code: RuleCode; jurisdiction_type: Jurisdiction; state_code: string; zone_code: string; version: number;
  effective_from: string; effective_to: string | null; status: string; rule_data: Record<string, unknown>;
  source_title: string | null; source_reference: string | null; source_url: string | null; change_note: string; created_by: string;
};
type Family = { code: RuleCode; label: string; scope: Jurisdiction; numbers?: [string, string][]; template?: Record<string, unknown> };
const PATH = "/platform-admin/owner-admin/statutory-rule-sets";
const contribution: [string, string][] = [["employee_rate", "Employee rate (%)"], ["employer_rate", "Employer rate (%)"], ["wage_ceiling", "Wage ceiling (₹ per month)"]];
const families: Family[] = [
  { code: "pf", label: "Provident Fund", scope: "all_india", numbers: [...contribution, ["epf_rate", "EPF split (%)"], ["eps_rate", "EPS split (%)"]] },
  { code: "esi", label: "ESI", scope: "all_india", numbers: contribution },
  { code: "professional_tax", label: "Professional Tax slabs", scope: "state", template: { slabs: [] } },
  { code: "lwf", label: "Labour Welfare Fund", scope: "state", numbers: [["employee_amount", "Employee amount (₹)"], ["employer_amount", "Employer amount (₹)"]] },
  { code: "minimum_wage", label: "Minimum wage rates", scope: "zone", template: { rates: [] } },
  { code: "bonus", label: "Bonus", scope: "all_india", numbers: [["minimum_rate", "Minimum rate (%)"], ["maximum_rate", "Maximum rate (%)"], ["eligibility_wage_ceiling", "Eligibility wage ceiling (₹)"]] },
  { code: "gratuity", label: "Gratuity", scope: "all_india", numbers: [["minimum_service_years", "Minimum service (years)"], ["calculation_months_divisor", "Month divisor"], ["maximum_amount", "Maximum amount (₹)"]] },
];
const scopeText = { all_india: "All India", state: "By state", zone: "State and zone" };

function RuleEditor({ family, rule, onClose, onSaved }: { family: Family; rule?: Rule; onClose: () => void; onSaved: (rule: Rule) => void }) {
  const initial = rule?.rule_data ?? {};
  const [stateCode, setStateCode] = useState(rule?.state_code ?? "");
  const [zoneCode, setZoneCode] = useState(rule?.zone_code ?? "");
  const [from, setFrom] = useState(rule?.effective_from.slice(0, 10) ?? "");
  const [to, setTo] = useState(rule?.effective_to?.slice(0, 10) ?? "");
  const [numbers, setNumbers] = useState<Record<string, string>>(() =>
    Object.fromEntries((family.numbers ?? []).map(([key]) => [key, initial[key] == null ? "" : String(initial[key])])));
  const [months, setMonths] = useState(Array.isArray(initial.contribution_months) ? initial.contribution_months.join(", ") : "");
  const [json, setJson] = useState(JSON.stringify(rule?.rule_data ?? family.template ?? {}, null, 2));
  const [title, setTitle] = useState(rule?.source_title ?? "");
  const [reference, setReference] = useState(rule?.source_reference ?? "");
  const [url, setUrl] = useState(rule?.source_url ?? "");
  const [note, setNote] = useState(rule?.change_note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function ruleData(): Record<string, unknown> {
    if (!family.numbers) {
      const parsed: unknown = JSON.parse(json);
      if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error("Rule values must be a JSON object.");
      return parsed as Record<string, unknown>;
    }
    const data: Record<string, unknown> = { ...initial };
    for (const [key] of family.numbers) data[key] = numbers[key]?.trim() ? Number(numbers[key]) : null;
    if (family.code === "lwf") data.contribution_months = months.split(",").map((part) => part.trim()).filter(Boolean).map(Number);
    return data;
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      const saved = await api<Rule>(rule ? `${PATH}/${rule.id}` : PATH, {
        method: rule ? "PATCH" : "POST",
        body: JSON.stringify({
          rule_code: family.code, jurisdiction_type: family.scope,
          state_code: family.scope === "all_india" ? "" : stateCode.trim().toUpperCase(),
          zone_code: family.scope === "zone" ? zoneCode.trim() : "",
          effective_from: from, effective_to: to || null, rule_data: ruleData(),
          source_title: title.trim() || null, source_reference: reference.trim() || null,
          source_url: url.trim() || null, change_note: note,
        }),
      });
      onSaved(saved);
    } catch (problem) { setError(errorText(problem, "Could not save the draft.")); setBusy(false); }
  }
  return <Card title={rule ? `Edit version · ${family.label} v${rule.version}` : `New version · ${family.label}`}>
    <form className="oa-card-body" onSubmit={(event) => void submit(event)}>
      {family.scope !== "all_india" && <div className="oa-pair">
        <label>State code<input required maxLength={3} value={stateCode} disabled={Boolean(rule)} onChange={(event) => setStateCode(event.target.value)} /></label>
        {family.scope === "zone" && <label>Zone code<input required maxLength={40} value={zoneCode} disabled={Boolean(rule)} onChange={(event) => setZoneCode(event.target.value)} /></label>}
      </div>}
      <div className="oa-pair">
        <label>Effective from<input required type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>Effective to<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
      </div>
      {family.numbers ? <div className="oa-pair">{family.numbers.map(([key, label]) => <label key={key}>{label}
        <input type="number" min={0} step="any" value={numbers[key]} onChange={(event) => setNumbers({ ...numbers, [key]: event.target.value })} /></label>)}
      </div> : <label>Rule values (JSON)<textarea rows={7} spellCheck={false} value={json} onChange={(event) => setJson(event.target.value)} /></label>}
      {family.code === "lwf" && <label>Contribution months (1 to 12)<input value={months} onChange={(event) => setMonths(event.target.value)} placeholder="6, 12" /></label>}
      <label>Source title<input maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Source reference<input maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} /></label>
      <label>Official source URL<input type="url" maxLength={1000} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" /></label>
      <label>Change note<textarea required minLength={8} maxLength={500} rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      {error && <Note tone="bad">{error}</Note>}
      <div className="oa-actions">
        <button type="button" className="oa-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="oa-btn primary" disabled={busy}>{busy ? "Saving…" : "Save as draft"}</button>
      </div>
    </form>
  </Card>;
}

export function OwnerAdminStatutoryRules() {
  const userId = useSession().user?.id ?? "";
  const { data, error, loading, reload } = useLoad<{ items: Rule[] }>(PATH);
  const [code, setCode] = useState<RuleCode>("pf");
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const items = data?.items ?? [];
  const family = families.find((item) => item.code === code)!;
  const versions = items.filter((item) => item.rule_code === code);
  const draft = versions.find((item) => item.id === editing);
  const close = () => setEditing(null);

  async function act(rule: Rule, action: "submit" | "approve" | "publish") {
    setBusy(true); setActionError(""); setNotice("");
    try {
      const result = await api<Rule>(`${PATH}/${rule.id}/${action}`, {
        method: "POST", ...(action === "approve" ? { body: JSON.stringify({ source_reviewed: true }) } : {}),
      });
      setNotice(`${family.label} v${result.version} is now ${result.status.replaceAll("_", " ")}.`);
      reload();
    } catch (problem) { setActionError(errorText(problem, `Could not ${action} this version.`)); }
    finally { setBusy(false); }
  }

  return <Page title="System settings" crumb={`Statutory rule sets › ${family.label}`} shared>
    {(error || actionError) && <Note tone="bad">{error || actionError}</Note>}
    {notice && <Note tone="good">{notice}</Note>}
    <Heading title="Statutory rule sets">Rules that change by date. Each version has an effective-from date and a cited official source.</Heading>
    <Split side={<>
      {editing && <RuleEditor key={`${code}-${editing}`} family={family} rule={draft} onClose={close}
        onSaved={(saved) => { close(); setNotice(`Saved ${family.label} v${saved.version} as a draft.`); reload(); }} />}
      <Note>Publishing needs a second platform administrator to approve. Published versions cannot be edited.</Note>
      <Note tone="warn">No legal rates are filled in for you. Check every value against the official notification.</Note>
    </>}>
      <Card title="Rule sets" subtitle="Choose a rule set to see its versions">
        <Table head={["Rule set", "Scope", "Version", "Effective from", "Status"]} loading={loading}>
          {families.map((entry) => {
            const rows = items.filter((item) => item.rule_code === entry.code);
            const latest = [...rows].sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.version - a.version)[0];
            return <tr key={entry.code} className={code === entry.code ? "selected" : ""}>
              <td><button type="button" className="oa-link" onClick={() => { setCode(entry.code); setEditing(null); setNotice(""); }}>{entry.label}</button></td>
              <td>{scopeText[entry.scope]}</td>
              <td>{latest ? `v${latest.version}` : "—"}</td>
              <td>{formatDate(latest?.effective_from.slice(0, 10))}</td>
              <td>{latest ? <Badge tone={statusTone(latest.status)}>{words(latest.status)}</Badge> : <Badge>Not added</Badge>}</td>
            </tr>;
          })}
        </Table>
      </Card>
      <Card title={`${family.label} versions`} action={<button type="button" className="oa-btn primary" onClick={() => setEditing("new")}>+ New version</button>}>
        <Table head={["Version", "Scope", "Effective", "Source", "Status", "Actions"]} loading={loading} empty={!versions.length && "No versions yet."}>
          {versions.map((rule) => <tr key={rule.id} className={editing === rule.id ? "selected" : ""}>
            <td><strong>v{rule.version}</strong></td>
            <td>{rule.jurisdiction_type === "all_india" ? "All India" : [rule.state_code, rule.zone_code].filter(Boolean).join(" · ")}</td>
            <td>{formatDate(rule.effective_from.slice(0, 10))} to {rule.effective_to ? formatDate(rule.effective_to.slice(0, 10)) : "open"}</td>
            <td>{rule.source_url?.startsWith("https://") ? <a className="oa-link" href={rule.source_url} target="_blank" rel="noreferrer">{rule.source_title || "Open source"}</a> : rule.source_title || "Not added"}</td>
            <td><Badge tone={statusTone(rule.status)}>{words(rule.status)}</Badge></td>
            <td><div className="oa-inline">
              {rule.status === "draft" && <><button type="button" className="oa-link" onClick={() => setEditing(rule.id)}>Edit</button>
                <button type="button" className="oa-link" disabled={busy} onClick={() => void act(rule, "submit")}>Submit for approval</button></>}
              {rule.status === "pending_approval" && (rule.created_by === userId ? <span>Waiting for another administrator</span>
                : <button type="button" className="oa-link" disabled={busy} onClick={() => void act(rule, "approve")}>I reviewed the source · Approve</button>)}
              {rule.status === "approved" && <button type="button" className="oa-link" disabled={busy} onClick={() => void act(rule, "publish")}>Publish version</button>}
              {rule.status === "published" && <span>Read-only</span>}
            </div></td>
          </tr>)}
        </Table>
      </Card>
    </Split>
  </Page>;
}
