import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { Page } from "./owner-admin-shell";
import { Card, Heading, Note, Split, Switch, Table, Tabs, errorText, useLoad } from "./ui";

type Option = {
  id: string; master_key: string; code: string; name: string; description: string | null;
  sort_order: number; is_active: boolean; metadata: Record<string, unknown>;
};
type Master = { id: string; label: string; key?: string; fixed?: boolean; note?: string };

const PATH = "/platform-admin/owner-admin/system-options";
const payCycle: Master[] = [
  { id: "pay_period", label: "Pay period", key: "company-setup:pay-cycle:pay_period" },
  { id: "inputs_lock", label: "Inputs lock", key: "company-setup:pay-cycle:inputs_lock" },
  { id: "pay_day", label: "Pay day", key: "company-setup:pay-cycle:pay_day" },
  { id: "holiday_rule", label: "Pay day holiday rule", key: "company-setup:pay-cycle:pay_day_holiday_rule" },
  { id: "first_run", label: "First pay run", note: "This list is not stored. Choosing which months are offered for the first pay run is not available yet." },
];
const salary: Master[] = [
  { id: "component_type", label: "Component type", key: "company-setup:payroll:component_type", fixed: true },
  { id: "calculation_basis", label: "Calculation type", key: "company-setup:payroll:calculation_basis", fixed: true },
  { id: "template_method", label: "Template calculation", key: "company-setup:payroll:template_calculation_method", fixed: true },
  { id: "per_day_basis", label: "Per-day salary basis", key: "company-setup:pay-cycle:per_day_basis" },
  { id: "work_days", label: "Work days", key: "company-setup:pay-cycle:work_days", fixed: true },
];

function OptionEditor({ masterKey, option, fixed, onClose, onSaved }: {
  masterKey: string; option?: Option; fixed?: boolean; onClose: () => void; onSaved: () => void;
}) {
  const [code, setCode] = useState(option?.code ?? "");
  const [name, setName] = useState(option?.name ?? "");
  const [description, setDescription] = useState(option?.description ?? "");
  const [order, setOrder] = useState(String(option?.sort_order ?? 0));
  const [active, setActive] = useState(option?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!option && !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(code)) { setError("Use lowercase letters, numbers, hyphens or underscores for the code."); return; }
    const body = { name: name.trim(), description: description.trim() || null, metadata: option?.metadata ?? {}, sort_order: Number(order), is_active: active };
    setBusy(true);
    try {
      await api(option ? `${PATH}/${option.id}` : PATH, {
        method: option ? "PATCH" : "POST",
        body: JSON.stringify(option ? body : { master_key: masterKey, code, ...body }),
      });
      onSaved();
    } catch (problem) { setError(errorText(problem, "Could not save this option.")); setBusy(false); }
  }
  return <Card title={option ? `Edit option · ${option.name}` : "New option"}>
    <form className="oa-card-body" onSubmit={(event) => void submit(event)}>
      <label>Code<input required maxLength={80} value={code} disabled={Boolean(option)} onChange={(event) => setCode(event.target.value)} /></label>
      <label>Label shown to company<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>Description<input maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <label>Sort order<input required type="number" min={0} max={100000} step={1} value={order} onChange={(event) => setOrder(event.target.value)} /></label>
      <div className="oa-inline"><Switch label="Active, available to companies" checked={active} disabled={fixed} onChange={setActive} />
        <span>{fixed ? "Fixed option, always available" : "Active, available to companies"}</span></div>
      {error && <Note tone="bad">{error}</Note>}
      <div className="oa-actions">
        <button type="button" className="oa-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="oa-btn primary" disabled={busy}>{busy ? "Saving…" : "Save option"}</button>
      </div>
    </form>
  </Card>;
}

function Masters({ title, intro, masters }: { title: string; intro: string; masters: Master[] }) {
  const [tab, setTab] = useState(masters[0]!.id);
  const [editing, setEditing] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const master = masters.find((item) => item.id === tab)!;
  const { data, error, loading, reload } = useLoad<{ items: Option[] }>(PATH);
  const all = data?.items ?? [];
  const items = all.filter((item) => item.master_key === master.key)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const selected = items.find((item) => item.id === editing);
  const close = () => setEditing(null);

  async function toggle(option: Option, next: boolean) {
    if (!window.confirm(`${next ? "Activate" : "Deactivate"} "${option.name}" for all companies?`)) return;
    setActionError("");
    try {
      await api(`${PATH}/${option.id}`, { method: "PATCH", body: JSON.stringify({
        name: option.name, description: option.description, metadata: option.metadata, sort_order: option.sort_order, is_active: next,
      }) });
      reload();
    } catch (problem) { setActionError(errorText(problem, "Could not update this option.")); }
  }

  return <Page title="System settings" crumb={`${title} › ${master.label}`} shared>
    {(error || actionError) && <Note tone="bad">{error || actionError}</Note>}
    <Heading title={title}>{intro}</Heading>
    <Tabs label={title} value={tab} onChange={(value) => { setTab(value); setEditing(null); }}
      items={masters.map((item) => ({ value: item.id, label: item.label, count: item.key && data ? all.filter((option) => option.master_key === item.key).length : undefined }))} />
    {!master.key ? <Note>{master.note}</Note> : <Split side={<>
      {editing === "new" && <OptionEditor masterKey={master.key} onClose={close} onSaved={() => { close(); reload(); }} />}
      {selected && <OptionEditor key={selected.id} masterKey={master.key} option={selected} fixed={master.fixed} onClose={close} onSaved={() => { close(); reload(); }} />}
      {master.fixed && <Note>These codes are fixed because payroll depends on them. Labels can be changed, but rows cannot be added or switched off.</Note>}
      <Note tone="warn">Every change is written to the audit log with your name and time.</Note>
    </>}>
      <Card title={`${master.label} options`}
        action={!master.fixed && <button type="button" className="oa-btn primary" onClick={() => setEditing("new")}>+ Add option</button>}
        foot="Deactivating an option hides it for new choices. Companies already using it keep it.">
        <Table head={["Code", "Label shown to company", "Description", "Active", "Edit"]} loading={loading} empty={!items.length && "No options added yet."}>
          {items.map((option) => <tr key={option.id} className={editing === option.id ? "selected" : ""}>
            <td><strong>{option.code}</strong></td>
            <td>{option.name}</td>
            <td>{option.description || "—"}</td>
            <td><Switch label={`${option.name} active`} checked={option.is_active} disabled={master.fixed} onChange={(next) => void toggle(option, next)} /></td>
            <td><button type="button" className="oa-link" aria-label={`Edit ${option.name}`} onClick={() => setEditing(option.id)}>Edit</button></td>
          </tr>)}
        </Table>
      </Card>
    </Split>}
  </Page>;
}

export function OwnerAdminPayCycleMasters() {
  return <Masters key="pay" title="Pay cycle masters" masters={payCycle}
    intro="These lists fill the dropdowns on Company setup · Pay cycle. Companies pick one row; they cannot add or edit rows." />;
}
export function OwnerAdminSalaryMasters() {
  return <Masters key="salary" title="Salary masters" masters={salary}
    intro="These lists fill the dropdowns on salary components and templates. Companies cannot add or edit rows." />;
}
