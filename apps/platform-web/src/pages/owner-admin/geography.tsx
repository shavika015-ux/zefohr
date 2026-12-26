import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { Page } from "./owner-admin-shell";
import { Card, Heading, Note, Split, Switch, Table, Tabs, errorText, useLoad } from "./ui";

type Kind = "countries" | "states" | "cities" | "zones" | "time_zones";
type Geo = { id: string; code: string; name: string; status: "active" | "inactive"; cities_count?: number; zones_count?: number };
const PATH = "/platform-admin/owner-admin/geography";
const kinds: { value: Kind; label: string; one: string; codeLength: number }[] = [
  { value: "countries", label: "Countries", one: "country", codeLength: 2 },
  { value: "states", label: "States", one: "state", codeLength: 24 },
  { value: "cities", label: "Cities", one: "city", codeLength: 32 },
  { value: "zones", label: "Minimum wage zones", one: "zone", codeLength: 32 },
  { value: "time_zones", label: "Time zones", one: "time zone", codeLength: 80 },
];

function GeoEditor({ kind, record, parent, onClose, onSaved }: {
  kind: (typeof kinds)[number]; record?: Geo; parent: Record<string, string>; onClose: () => void; onSaved: () => void;
}) {
  const [code, setCode] = useState(record?.code ?? "");
  const [name, setName] = useState(record?.name ?? "");
  const [active, setActive] = useState((record?.status ?? "active") === "active");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    const status = active ? "active" : "inactive";
    try {
      await api(record ? `${PATH}/${kind.value}/${record.id}` : `${PATH}/${kind.value}`, {
        method: record ? "PATCH" : "POST",
        body: JSON.stringify(record ? { name: name.trim(), status } : { code: code.trim(), name: name.trim(), status, ...parent }),
      });
      onSaved();
    } catch (problem) { setError(errorText(problem, "Could not save this record.")); setBusy(false); }
  }
  return <Card title={record ? `Edit ${kind.one} · ${record.name}` : `New ${kind.one}`}>
    <form className="oa-card-body" onSubmit={(event) => void submit(event)}>
      <label>{kind.value === "time_zones" ? "IANA name" : "Code"}<input required maxLength={kind.codeLength} value={code} disabled={Boolean(record)}
        onChange={(event) => setCode(kind.value === "countries" ? event.target.value.toUpperCase() : event.target.value)} /></label>
      <label>Name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="oa-inline"><Switch label="Active" checked={active} onChange={setActive} /><span>Active, available to companies</span></div>
      {error && <Note tone="bad">{error}</Note>}
      <div className="oa-actions">
        <button type="button" className="oa-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="oa-btn primary" disabled={busy}>{busy ? "Saving…" : `Save ${kind.one}`}</button>
      </div>
    </form>
  </Card>;
}

export function OwnerAdminGeography() {
  const [value, setValue] = useState<Kind>("states");
  const [countryChoice, setCountry] = useState("");
  const [stateChoice, setState] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const kind = kinds.find((item) => item.value === value)!;
  const needsCountry = value === "states" || value === "cities" || value === "zones";
  const needsState = value === "cities" || value === "zones";

  const countries = useLoad<{ items: Geo[] }>(`${PATH}/countries`);
  const countryList = countries.data?.items ?? [];
  const country = countryList.some((item) => item.id === countryChoice) ? countryChoice : countryList[0]?.id ?? "";
  const states = useLoad<{ items: Geo[] }>(country ? `${PATH}/states?parent_id=${country}` : null);
  const stateList = states.data?.items ?? [];
  const state = stateList.some((item) => item.id === stateChoice) ? stateChoice : stateList[0]?.id ?? "";
  const listPath = value === "countries" || value === "states" ? null
    : value === "time_zones" ? `${PATH}/time_zones` : state ? `${PATH}/${value}?parent_id=${state}` : null;
  const list = useLoad<{ items: Geo[] }>(listPath);
  const source = value === "countries" ? countries : value === "states" ? states : list;
  const items = source.data?.items ?? [];
  const selected = items.find((item) => item.id === editing);
  const parent: Record<string, string> = value === "states" ? { country_id: country } : needsState ? { state_id: state } : {};
  const blocked = (value === "states" && !country) || (needsState && !state);
  const error = countries.error || states.error || list.error;
  const close = () => setEditing(null);
  const saved = () => { close(); source.reload(); };

  return <Page title="System settings" crumb={`States and zones › ${kind.label}`} shared>
    {error && <Note tone="bad">{error}</Note>}
    <Heading title="States and zones">These lists describe work locations: country, then state, then city and minimum wage zone.</Heading>
    <Tabs<Kind> label="Geography lists" value={value} onChange={(next) => { setValue(next); close(); }}
      items={kinds.map((item) => ({ value: item.value, label: item.label }))} />
    <Split side={<>
      {editing && (editing === "new" || selected) && <GeoEditor key={`${value}-${editing}`} kind={kind} record={selected} parent={parent} onClose={close} onSaved={saved} />}
      <Note>Deactivating a record hides it from new choices. Existing company records are not changed.</Note>
      <Note tone="warn">Add values only from a verified source. Nothing is preloaded.</Note>
    </>}>
      <Card title={kind.label} action={<button type="button" className="oa-btn primary" disabled={blocked} onClick={() => setEditing("new")}>+ Add {kind.one}</button>}>
        {needsCountry && <div className="oa-card-body"><div className="oa-pair">
          <label>Country<select value={country} onChange={(event) => { setCountry(event.target.value); setState(""); close(); }}>
            {!countryList.length && <option value="">Add a country first</option>}
            {countryList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          {needsState && <label>State<select value={state} onChange={(event) => { setState(event.target.value); close(); }}>
            {!stateList.length && <option value="">Add a state first</option>}
            {stateList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
        </div></div>}
        <Table head={["Name", "Code", ...(value === "states" ? ["Cities and zones"] : []), "Status", "Edit"]}
          loading={source.loading} empty={!items.length && `No ${kind.label.toLowerCase()} added yet.`}>
          {items.map((item) => <tr key={item.id} className={editing === item.id ? "selected" : ""}>
            <td><strong>{item.name}</strong></td><td>{item.code}</td>
            {value === "states" && <td>{item.cities_count ?? 0} cities · {item.zones_count ?? 0} zones</td>}
            <td>{item.status === "active" ? "Active" : "Inactive"}</td>
            <td><button type="button" className="oa-link" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item.id)}>Edit</button></td>
          </tr>)}
        </Table>
      </Card>
    </Split>
  </Page>;
}
