import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { api } from "../../lib/api";
import { stateCode, stateName, stateOptions, today } from "../../modules/payroll/pages/state-levy-rates";
import { useLocations } from "./steps-compliance";
import { loadGeography, type GeographyOption } from "./steps-company";
import { Checks, Radios, SavedOnlyNote, Section, Select, StepShell, errorText, useAction, useForm, type Row, type StepContext } from "./ui";

type Rate = {
  id: string; state_id: string; state_name: string; zone_name: string; skill_option_id: string; skill_name: string;
  basic_rate: string; vda_rate: string; effective_from_text: string; effective_to_text: string | null;
  status: "draft" | "active" | "inactive"; is_verified: boolean; source_reference: string | null;
};
type Amounts = Record<string, { basic: string; vda: string }>;
type Draft = { id: string; state: string; zone: string; per: "month" | "day"; from: string; to: string; source: string; verified: boolean; amounts: Amounts };
const RATES = "/hrms/company-setup/minimum-wage-rates";
/** Daily notified rates are turned into a month of 26 working days. */
const DAYS = 26;
const WHOLE_STATE = "Whole state";
const money = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const inForce = (rate: Rate) => rate.status === "active" && rate.effective_from_text <= today() && (!rate.effective_to_text || rate.effective_to_text >= today());
const total = (rate: Rate) => Number(rate.basic_rate) + Number(rate.vda_rate);
const stage = (rate: Rate) => rate.status !== "active" ? rate.status === "draft" ? "Draft" : "Inactive"
  : inForce(rate) ? "In force" : rate.effective_from_text > today() ? "Upcoming" : "Ended";
const dayBefore = (date: string) => { const previous = new Date(`${date}T00:00:00Z`); previous.setUTCDate(previous.getUTCDate() - 1); return previous.toISOString().slice(0, 10); };

/** Rules refer to the state master, so a state missing there is added from the standard list. */
async function stateId(code: string) {
  const countries = await loadGeography("countries");
  const india = countries.find((item) => item.code.toUpperCase() === "IN");
  if (!india) throw new Error("India is missing from the country master. Add it in Reference masters first.");
  const found = (await loadGeography("states", india.id)).find((item) => stateCode(item.name) === code);
  return (found ?? await api<GeographyOption>("/hrms/reference-masters/states", { method: "POST", body: JSON.stringify({ code, name: stateName(code), country_id: india.id, status: "active" }) })).id;
}

function RateForm({ initial, rates, skills, onClose, onSaved }: {
  initial: Draft; rates: Rate[]; skills: Array<{ id: string; name: string }>; onClose: () => void; onSaved: (message: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const { busy, error, run } = useAction();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "start" }); }, []);
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const factor = draft.per === "day" ? DAYS : 1;
  const monthly = (value: string) => (Math.round((Number(value) || 0) * factor * 100) / 100).toFixed(2);
  const shown = draft.id ? skills.filter((skill) => draft.amounts[skill.id]) : skills;
  const filled = shown.filter((skill) => draft.amounts[skill.id]?.basic || draft.amounts[skill.id]?.vda);
  const sum = (id: string) => Number(monthly(draft.amounts[id]?.basic ?? "")) + Number(monthly(draft.amounts[id]?.vda ?? ""));
  const zones = [...new Set(rates.filter((rate) => stateCode(rate.state_name) === draft.state).map((rate) => rate.zone_name))];
  const replaced = !draft.id && draft.verified && draft.from ? rates.filter((rate) => rate.status === "active" && !rate.effective_to_text && rate.effective_from_text < draft.from
    && stateCode(rate.state_name) === draft.state && same(rate.zone_name, draft.zone) && filled.some((skill) => skill.id === rate.skill_option_id)) : [];
  const falling = filled.find((skill, index) => index > 0 && sum(skill.id) < sum(filled[index - 1]!.id));
  const save = () => run(async () => {
    if (!draft.state) throw new Error("Choose a state.");
    if (!draft.zone.trim()) throw new Error("Enter the zone, or “Whole state” if the state has only one.");
    if (!filled.length) throw new Error("Enter the rate for at least one skill.");
    const empty = filled.find((skill) => !(Number(draft.amounts[skill.id]?.basic) > 0));
    if (empty) throw new Error(`Enter the basic rate for ${empty.name}.`);
    if (!draft.from) throw new Error("Enter the date the rates apply from.");
    if (draft.to && draft.to < draft.from) throw new Error("The end date must be on or after the start date.");
    if (draft.verified && !draft.source.trim()) throw new Error("Enter the notification number or link you checked these rates against.");
    const shared = { state_id: await stateId(draft.state), zone_name: draft.zone.trim(), effective_from: draft.from, effective_to: draft.to || null,
      is_verified: draft.verified, source_reference: draft.source.trim() || null };
    const list = filled.map((skill) => ({ skill_option_id: skill.id, basic_rate: monthly(draft.amounts[skill.id]!.basic), vda_rate: monthly(draft.amounts[skill.id]!.vda) }));
    if (draft.id) await api(`${RATES}/${draft.id}`, { method: "PUT", body: JSON.stringify({ ...shared, ...list[0], status: draft.verified ? "active" : "draft" }) });
    else await api(`${RATES}/set`, { method: "POST", body: JSON.stringify({ ...shared, rates: list }) });
    await onSaved(draft.verified ? "Rates saved." : "Saved as a draft. Tick “I checked” to bring the rates into force.");
  });
  return <div className="cs-wage-form" role="group" aria-label="Minimum wage rates form" ref={box} style={{ scrollMarginTop: 70 }}>
    <h4>{draft.id ? "Edit rate" : "Add rates"}{draft.state && ` · ${stateName(draft.state)}`}</h4>
    <div className="cs-grid cols-4">
      <label className="cs-field"><span>State</span><select value={draft.state} onChange={(event) => set({ state: event.target.value })}>
        <option value="">Select state</option>{stateOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
      <label className="cs-field"><span>Zone or area</span><input value={draft.zone} maxLength={120} list="cs-wage-zones" onChange={(event) => set({ zone: event.target.value })} /><small>For example Zone I or Area A</small></label>
      <datalist id="cs-wage-zones">{[...new Set([WHOLE_STATE, ...zones])].map((zone) => <option key={zone} value={zone} />)}</datalist>
      <label className="cs-field"><span>Applies from</span><input type="date" value={draft.from} onChange={(event) => set({ from: event.target.value })} /></label>
      <label className="cs-field"><span>Applies until</span><input type="date" min={draft.from || undefined} value={draft.to} onChange={(event) => set({ to: event.target.value })} /><small>Blank until the next revision</small></label>
      <label className="cs-field"><span>Rates are notified</span><select value={draft.per} onChange={(event) => set({ per: event.target.value as Draft["per"] })}>
        <option value="month">Per month</option><option value="day">Per day</option></select>{draft.per === "day" && <small>Saved as {DAYS} days a month</small>}</label>
      <label className="cs-field is-wide"><span>Notification number or link</span><input value={draft.source} maxLength={500} onChange={(event) => set({ source: event.target.value })} /></label>
    </div>
    <div className="cs-table-wrap"><table className="cs-table"><thead><tr><th>Skill</th><th>Basic a {draft.per} (₹)</th><th>VDA a {draft.per} (₹)</th><th>Total a month</th></tr></thead><tbody>
      {shown.map((skill) => <tr key={skill.id}><td>{skill.name}</td>
        {(["basic", "vda"] as const).map((key) => <td key={key}><input className="cs-cell" type="number" min="0" step="0.01" aria-label={`${skill.name} ${key === "vda" ? "VDA" : "basic"}`} value={draft.amounts[skill.id]?.[key] ?? ""}
          onChange={(event) => set({ amounts: { ...draft.amounts, [skill.id]: { ...(draft.amounts[skill.id] ?? { basic: "", vda: "" }), [key]: event.target.value } } })} /></td>)}
        <td>{sum(skill.id) ? money(sum(skill.id)) : "—"}</td></tr>)}
    </tbody></table></div>
    {falling && <p className="cs-note">{falling.name} is lower than the skill above it. Please check the amounts.</p>}
    {replaced.length > 0 && <p className="cs-note">The current {replaced.map((rate) => rate.skill_name).join(", ")} {replaced.length === 1 ? "rate" : "rates"} will end on {day(dayBefore(draft.from))}.</p>}
    <div className="cs-checks is-single"><label><input type="checkbox" checked={draft.verified} onChange={(event) => set({ verified: event.target.checked })} /><span>I checked these rates against the notification</span></label></div>
    {!draft.verified && <p className="cs-note">Without this they are kept as a draft and do not count.</p>}
    {error && <p className="cs-alert" role="alert">{error}</p>}
    <div className="cs-row-actions"><button type="button" className="cs-button is-primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : draft.id ? "Save changes" : "Save rates"}</button>
      <button type="button" className="cs-button" disabled={busy} onClick={onClose}>Cancel</button></div>
  </div>;
}

export function MinimumWagesStep({ ctx }: { ctx: StepContext }) {
  const form = useForm(ctx, "minimum-wages", { zone_from: "Work location", skill_from: "Employee's skill category", not_covered: "Managerial and supervisory", compare_with: "Basic + DA (Labour Code wages)", below_rate: "Add a “Minimum wage top-up” line and flag it", prorate: true, vda_arrears: true, vda_reminder: true, double_overtime: true });
  const legacyRates = (form.data.rates as Row[] | undefined) ?? [];
  const locations = useLocations();
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [withoutSkill, setWithoutSkill] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirming, setConfirming] = useState("");
  const [history, setHistory] = useState(false);
  const [notice, setNotice] = useState("");
  const [remaining, setRemaining] = useState(false);
  const [loadError, setLoadError] = useState("");
  const { busy, error, run } = useAction();
  const skills = form.optionList("skill");
  const loadRates = async () => {
    try {
      const result = await api<{ items: Rate[]; employees_without_skill?: number }>(RATES);
      setRates(result.items); setWithoutSkill(result.employees_without_skill ?? 0); setLoadError("");
    }
    catch (problem) { setLoadError(errorText(problem)); }
  };
  useEffect(() => { void loadRates(); }, []);

  const extras = (ctx.settings.locations?.by_location as Record<string, Row> | undefined) ?? {};
  const states = [...new Set(locations.map((item) => item.state?.trim()).filter(Boolean))].sort() as string[];
  const withoutState = locations.filter((item) => !item.state?.trim()).map((item) => item.name);
  const current = (rates ?? []).filter(inForce);
  const rows = states.map((state) => {
    const mine = current.filter((rate) => stateCode(rate.state_name) === stateCode(state));
    const zones = [...new Set(mine.map((rate) => rate.zone_name))];
    const places = locations.filter((item) => item.state?.trim() === state).map((item) => ({ name: item.name, zone: String(extras[item.id]?.zone || item.minimum_wage_zone || "") }));
    const wrong = places.filter((place) => place.zone && !zones.some((zone) => same(zone, place.zone)));
    const unset = zones.length > 1 ? places.filter((place) => !place.zone) : [];
    const gaps = zones.flatMap((zone) => {
      const missing = skills.filter((skill) => !mine.some((rate) => same(rate.zone_name, zone) && rate.skill_option_id === skill.id));
      return missing.length ? [`${zone}: no ${missing.map((skill) => skill.name).join(", ")} rate`] : [];
    });
    return { state, zones, places, wrong, unset, gaps };
  });
  const missing = rates ? rows.filter((row) => !row.zones.length).map((row) => row.state) : [];
  const open = (state: string) => { setNotice(""); setDraft({ id: "", state: state && stateCode(state), zone: WHOLE_STATE, per: "month", from: "", to: "", source: "", verified: false, amounts: {} }); };
  /** Starts from the zone's current basic rates, because a revision normally changes only the VDA. */
  const revise = (state: string, zone: string) => {
    const mine = current.filter((rate) => stateCode(rate.state_name) === stateCode(state) && same(rate.zone_name, zone));
    setNotice(""); setDraft({ id: "", state: stateCode(state), zone, per: "month", from: "", to: "", source: "", verified: false,
      amounts: Object.fromEntries(mine.map((rate) => [rate.skill_option_id, { basic: String(Number(rate.basic_rate)), vda: "" }])) });
  };
  const edit = (rate: Rate) => { setNotice(""); setDraft({ id: rate.id, state: stateCode(rate.state_name), zone: rate.zone_name, per: "month", from: rate.effective_from_text, to: rate.effective_to_text ?? "",
    source: rate.source_reference ?? "", verified: rate.is_verified, amounts: { [rate.skill_option_id]: { basic: String(Number(rate.basic_rate)), vda: String(Number(rate.vda_rate)) } } }); };
  const deactivate = (rate: Rate) => void run(async () => {
    await api(`${RATES}/${rate.id}/deactivate`, { method: "POST" });
    setConfirming(""); setNotice("Rate deactivated. Its history is kept."); await loadRates(); ctx.reload();
  });
  const submit = () => run(async () => {
    if (draft) throw new Error("Save or cancel the rates you are entering first.");
    await ctx.save("minimum-wages", form.data);
    if (states.length && rates && !missing.length) ctx.next();
    else { setRemaining(true); ctx.reload(); window.scrollTo({ top: 0 }); }
  });
  const old = (rate: Rate) => ["Inactive", "Ended"].includes(stage(rate));
  const listed = (rates ?? []).filter((rate) => history || !old(rate));

  return <StepShell ctx={ctx} title="Minimum wages" subtitle="Add the notified rates for every state you work in. States usually revise them twice a year." busy={busy} error={error || loadError} onSave={submit} aside={<div className="cs-card">
    <h3>Also uses these rates</h3><p><span className="cs-tag">Bonus eligibility</span> <span className="cs-tag">Overtime rate</span> <span className="cs-tag">Wage register</span></p>
  </div>}>
    {remaining && missing.length > 0 && <p className="cs-note" role="status">Your choices are saved. This step is complete once every state below has a rate in force. Use Skip to continue for now.</p>}
    {withoutState.length > 0 && <p className="cs-note">{withoutState.join(", ")} {withoutState.length === 1 ? "has" : "have"} no state, so no rate can apply. <Link href="/company-setup?step=3">Add the state in step 3</Link></p>}
    <Section letter="A" title="Rates by state, zone and skill" action={<button type="button" className="cs-button" onClick={() => open("")}>+ Add rates</button>}>
      {notice && <p className="cs-note" role="status">{notice}</p>}
      {missing.length > 0 && <p className="cs-alert" role="status">Rates still needed for {missing.join(", ")}.</p>}
      {draft && <RateForm key={`${draft.id}|${draft.state}|${draft.zone}`} initial={draft} rates={rates ?? []} skills={skills} onClose={() => setDraft(null)}
        onSaved={async (message) => { setDraft(null); setNotice(message); await loadRates(); ctx.reload(); }} />}
      <div className="cs-table-wrap"><table className="cs-table" aria-label="States covered"><thead><tr><th>State</th><th>Locations</th><th>Rates in force</th></tr></thead><tbody>
        {!states.length && <tr><td colSpan={3}>Add work locations with a state in <Link href="/company-setup?step=3">step 3</Link> first.</td></tr>}
        {rows.map((row) => <tr key={row.state}><td>{row.state}</td><td>{row.places.map((place) => place.zone ? `${place.name} (${place.zone})` : place.name).join(", ")}</td>
          <td><span className="cs-levy">
            {row.zones.map((zone) => <span key={zone}><small className="is-ok">✓ {zone}</small> <button type="button" className="cs-link" aria-label={`Revise ${row.state} ${zone}`} onClick={() => revise(row.state, zone)}>Revise</button></span>)}
            {row.gaps.map((gap) => <small key={gap}>{gap}</small>)}
            {row.unset.length > 0 && <small className="is-bad">Choose a zone for {row.unset.map((place) => place.name).join(", ")} in <Link href="/company-setup?step=3">step 3</Link></small>}
            {row.zones.length > 0 && row.wrong.map((place) => <small className="is-bad" key={place.name}>No rate for {place.name}'s zone, {place.zone}</small>)}
            <button type="button" className="cs-link" aria-label={`Add rates for ${row.state}`} onClick={() => open(row.state)}>{row.zones.length ? "Add another zone" : "Add rates"}</button>
          </span></td></tr>)}
      </tbody></table></div>
      {legacyRates.length > 0 && <p className="cs-note">Older saved rates are listed below but do not count. Add each one again after checking it.</p>}
      {(rates === null || rates.length > 0 || legacyRates.length > 0) && <div className="cs-table-wrap"><table className="cs-table" aria-label="All rates"><thead><tr><th>State · zone</th><th>Skill</th><th>Rate a month</th><th>Applies</th><th>Status</th><th>Notification</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
        {rates === null && <tr><td colSpan={7}>{loadError ? "Rates could not be loaded." : "Loading rates…"}</td></tr>}
        {legacyRates.map((rate, index) => <tr key={`legacy-${index}`}><td>{String(rate.state ?? "Unknown state")}</td><td>{String(rate.skill ?? "Unknown skill")}</td><td>{String(rate.basic ?? "—")} + {String(rate.vda ?? "—")} VDA</td><td>{String(rate.from ?? "—")}{rate.to ? ` to ${String(rate.to)}` : ""}</td><td><span className="cs-tag">Older entry</span></td><td>Needs review</td><td /></tr>)}
        {listed.map((rate) => <tr key={rate.id}><td>{rate.state_name} · {rate.zone_name}</td><td>{rate.skill_name}</td><td><span className="cs-levy">{money(total(rate))}<small>{money(Number(rate.basic_rate))} + {money(Number(rate.vda_rate))} VDA</small></span></td>
          <td><span className="cs-levy cs-nowrap">{day(rate.effective_from_text)}<small>{rate.effective_to_text ? `to ${day(rate.effective_to_text)}` : "until revised"}</small></span></td><td><span className={`cs-tag ${stage(rate) === "In force" ? "is-ok" : ""}`}>{stage(rate)}</span></td><td>{rate.source_reference ?? "Not checked"}</td>
          <td><div className="cs-row-actions">{confirming === rate.id ? <><button type="button" className="cs-link" disabled={busy} onClick={() => deactivate(rate)}>Confirm</button><button type="button" className="cs-link" onClick={() => setConfirming("")}>Keep</button></>
            : <><button type="button" className="cs-link" aria-label={`Edit ${rate.state_name} ${rate.zone_name} ${rate.skill_name}`} onClick={() => edit(rate)}>Edit</button>{rate.status !== "inactive" && <button type="button" className="cs-link" aria-label={`Deactivate ${rate.state_name} ${rate.zone_name} ${rate.skill_name}`} onClick={() => setConfirming(rate.id)}>Deactivate</button>}</>}</div></td></tr>)}
      </tbody></table></div>}
      {(rates ?? []).some(old) && <div className="cs-checks is-single"><label><input type="checkbox" checked={history} onChange={(event) => setHistory(event.target.checked)} /><span>Show ended and inactive rates</span></label></div>}
    </Section>
    <Section letter="B" title="Who is covered">
      <div className="cs-grid cols-3">
        <Select form={form} name="zone_from" label="Zone comes from" />
        <Select form={form} name="skill_from" label="Skill comes from" />
        <Select form={form} name="not_covered" label="Not covered" />
      </div>
      {withoutSkill > 0 && <p className="cs-note">{withoutSkill} {withoutSkill === 1 ? "employee has" : "employees have"} no skill category, so no rate can be matched to them. <Link href="/employees/skills">Set skill categories</Link></p>}
    </Section>
    <Section letter="C" title="Check and action">
      <div className="cs-grid cols-2">
        <Radios form={form} name="compare_with" label="Compare the rate with" />
        <Radios form={form} name="below_rate" label="When pay is below the rate" />
      </div>
      <Checks form={form} items={[["prorate", "Pro-rate the rate for paid days"], ["vda_arrears", "On a VDA revision, create arrears from its date"], ["vda_reminder", "Remind me when a state revises VDA"], ["double_overtime", "Overtime at twice the ordinary rate"]]} />
    </Section>
    <SavedOnlyNote />
  </StepShell>;
}
