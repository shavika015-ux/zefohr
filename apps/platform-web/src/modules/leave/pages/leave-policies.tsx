import { useEffect, useState, type FormEvent } from "react";
import { Archive, CirclePlus, RotateCcw, Save, Wallet, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { dateLabel, LeaveCard, LeaveHeading, LeaveMessages, Person, StatusPill } from "./leave-ui";

type LeaveType = {
  id: string; code: string; name: string; description: string | null;
  accrual_mode: "none" | "manual" | "monthly" | "annual"; accrual_amount: number | string;
  prorate_partial_periods: boolean; carry_forward_limit: number | string | null;
  carry_forward_expiry_months: number | null;
  encashment_timing: "never" | "year_end" | "exit" | "both";
  encashment_limit: number | string | null;
  encashment_basis: "basic" | "basic_plus_da" | "gross" | null;
  employee_types:string[];grade_ids:string[];location_ids:string[];
  archived_at: string | null;
};
type TypesResponse = { items: LeaveType[] };
type SetupOptions={ready:boolean;grades:Array<{id:string;code:string;name:string}>;locations:Array<{id:string;code:string;name:string}>};
type LeaveBalance = {
  employee_id: string; employee_code: string; full_name: string; department_name: string | null;
  accrual_start_on: string | null; opening_balance: number; adjustments: number;
  used_days: number; accrued_days: number; configured: boolean; available_days: number | null;
};
type BalancesResponse = { type: LeaveType; as_of: string; timezone: string; items: LeaveBalance[] };
type PolicyForm = {
  code: string; name: string; description: string; accrual_mode: LeaveType["accrual_mode"];
  accrual_amount: string; prorate_partial_periods: boolean;
  carry_forward_limit: string; carry_forward_expiry_months: string;
  encashment_timing: LeaveType["encashment_timing"]; encashment_limit: string;
  encashment_basis: "" | "basic" | "basic_plus_da" | "gross";
  employee_types:string[];grade_ids:string[];location_ids:string[];
};
type BalanceForm = {
  employee_id: string; accrual_start_on: string; opening_balance: string;
  amount: string; effective_on: string; reason: string;
};
const emptyPolicy: PolicyForm = {
  code: "", name: "", description: "", accrual_mode: "monthly",
  accrual_amount: "", prorate_partial_periods: false,
  carry_forward_limit: "", carry_forward_expiry_months: "",
  encashment_timing: "never", encashment_limit: "", encashment_basis: "",
  employee_types:[],grade_ids:[],location_ids:[],
};
const emptyBalance: BalanceForm = {
  employee_id: "", accrual_start_on: "", opening_balance: "0",
  amount: "", effective_on: "", reason: "",
};
const amountLabel = (value: number | string | null) => value == null ? "—" : Number(value).toFixed(2);
const scopeLabel=(item:LeaveType,options:SetupOptions)=>{
  const parts:string[]=[];
  if(item.employee_types?.length)parts.push(`Employment: ${item.employee_types.map(value=>value.replace("_"," ")).join(", ")}`);
  if(item.grade_ids?.length)parts.push(`Grades: ${item.grade_ids.map(id=>options.grades.find(value=>value.id===id)?.name??"Unknown grade").join(", ")}`);
  if(item.location_ids?.length)parts.push(`Locations: ${item.location_ids.map(id=>options.locations.find(value=>value.id===id)?.name??"Unknown location").join(", ")}`);
  return parts.length?parts.join(" · "):"Available to all employees";
};

const employmentTypes = [["full_time", "Full time"], ["part_time", "Part time"], ["contractor", "Contractor"], ["intern", "Intern"]] as const;
const templates: Array<[string, string, LeaveType["accrual_mode"]]> = [
  ["cl", "Casual Leave (CL)", "monthly"], ["sl", "Sick Leave (SL)", "monthly"], ["el", "Earned / Privilege Leave (EL / PL)", "monthly"],
  ["maternity", "Maternity Leave (ML)", "manual"], ["comp_off", "Comp-off", "manual"], ["lop", "Loss of Pay (LOP)", "none"],
];

function ScopeChips({ label, options, value, disabled, onChange }: {
  label: string; options: Array<{ id: string; name: string }>; value: string[]; disabled: boolean; onChange: (value: string[]) => void;
}) {
  // A saved choice that is no longer in the list stays visible, so it can be removed.
  const missing = value.filter((id) => !options.some((option) => option.id === id)).map((id) => ({ id, name: "No longer available" }));
  return <div className="lv-chips" role="group" aria-label={label}><span>{label}</span><div>
    {[...options, ...missing].map((option) => <button type="button" key={option.id} disabled={disabled} aria-pressed={value.includes(option.id)}
      onClick={() => onChange(value.includes(option.id) ? value.filter((id) => id !== option.id) : [...value, option.id])}>{option.name}</button>)}
    {!options.length && !missing.length && <small>None set up yet</small>}
  </div></div>;
}

export function LeavePoliciesPage() {
  const [tab, setTab] = useState<"types" | "balances">("types");
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [setupOptions,setSetupOptions]=useState<SetupOptions>({ready:false,grades:[],locations:[]});
  const [selectedType, setSelectedType] = useState("");
  const [balances, setBalances] = useState<BalancesResponse | null>(null);
  const [form, setForm] = useState<PolicyForm>(emptyPolicy);
  const [editing, setEditing] = useState("");
  const [adding, setAdding] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [balanceAction, setBalanceAction] = useState<"setup" | "adjustment" | "">("");
  const [balanceForm, setBalanceForm] = useState<BalanceForm>(emptyBalance);
  const [loading, setLoading] = useState(true);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [notEnabled, setNotEnabled] = useState(false);

  const loadTypes = async () => {
    setLoading(true); setError(""); setNotEnabled(false);
    try {
      const [result,options] = await Promise.all([
        api<TypesResponse>("/hrms/leave/types"),
        api<SetupOptions>("/hrms/leave/setup-options"),
      ]);
      setTypes(result.items);
      setSetupOptions(options);
      if (!selectedType && result.items.length) setSelectedType(result.items[0].id);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") setNotEnabled(true);
      else setError(problem instanceof Error ? problem.message : "Could not load leave types.");
    } finally { setLoading(false); setLoaded(true); }
  };

  const loadBalances = async (typeId = selectedType) => {
    if (!typeId) { setBalances(null); return; }
    setBalanceLoading(true); setError("");
    try {
      const result = await api<BalancesResponse>(`/hrms/leave/balances?leave_type_id=${encodeURIComponent(typeId)}`);
      setBalances(result);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") setNotEnabled(true);
      else setError(problem instanceof Error ? problem.message : "Could not load leave balances.");
    } finally { setBalanceLoading(false); }
  };

  useEffect(() => { void loadTypes(); }, []);
  useEffect(() => { if (selectedType && tab === "balances") void loadBalances(selectedType); }, [selectedType, tab]);

  const saveType = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const payload = {
      ...form,
      code: form.code.trim().toLowerCase(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      accrual_amount: ["none","manual"].includes(form.accrual_mode) ? 0 : Number(form.accrual_amount),
      carry_forward_limit: form.carry_forward_limit === "" ? null : Number(form.carry_forward_limit),
      carry_forward_expiry_months: form.carry_forward_expiry_months === "" ? null : Number(form.carry_forward_expiry_months),
      encashment_limit: form.encashment_limit === "" ? null : Number(form.encashment_limit),
      encashment_basis: form.encashment_basis || null,
      employee_types:form.employee_types,
      grade_ids:form.grade_ids,
      location_ids:form.location_ids,
    };
    try {
      const result = editing
        ? await api<LeaveType>(`/hrms/leave/types/${editing}`, { method: "PATCH", body: JSON.stringify({
          name: payload.name, description: payload.description,
          accrual_mode: payload.accrual_mode, accrual_amount: payload.accrual_amount,
          prorate_partial_periods: payload.prorate_partial_periods,
          carry_forward_limit: payload.carry_forward_limit,
          carry_forward_expiry_months: payload.carry_forward_expiry_months,
          encashment_timing: payload.encashment_timing,
          encashment_limit: payload.encashment_limit,
          encashment_basis: payload.encashment_basis,
          employee_types:payload.employee_types,grade_ids:payload.grade_ids,location_ids:payload.location_ids,
        }) })
        : await api<LeaveType>("/hrms/leave/types", { method: "POST", body: JSON.stringify(payload) });
      setSelectedType(result.id); setForm(emptyPolicy); setEditing(""); setAdding(false);
      setNotice(editing ? "Leave policy updated." : "Leave type created.");
      await loadTypes();
      if (tab === "balances") await loadBalances(result.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the leave policy.");
    } finally { setBusy(false); }
  };

  const editType = (item: LeaveType) => {
    setEditing(item.id);
    setForm({
      code: item.code, name: item.name, description: item.description ?? "",
      accrual_mode: item.accrual_mode, accrual_amount: String(item.accrual_amount),
      prorate_partial_periods: item.prorate_partial_periods,
      carry_forward_limit: item.carry_forward_limit == null ? "" : String(item.carry_forward_limit),
      carry_forward_expiry_months: item.carry_forward_expiry_months == null ? "" : String(item.carry_forward_expiry_months),
      encashment_timing: item.encashment_timing,
      encashment_limit: item.encashment_limit == null ? "" : String(item.encashment_limit),
      encashment_basis: item.encashment_basis ?? "",
      employee_types:item.employee_types??[],grade_ids:item.grade_ids??[],location_ids:item.location_ids??[],
    });
    setError(""); setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const useTemplate = (code: string, name: string, accrual_mode: LeaveType["accrual_mode"]) => {
    setEditing("");
    setForm({
      ...emptyPolicy, code, name, accrual_mode,
      accrual_amount: ["none","manual"].includes(accrual_mode) ? "0" : "",
    });
    setError(""); setNotice("");
  };

  const archiveType = async (item: LeaveType) => {
    const action = item.archived_at ? "restore" : "archive";
    if (!window.confirm(`${action === "archive" ? "Archive" : "Restore"} ${item.name}?`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/hrms/leave/types/${item.id}/${action}`, { method: "POST" });
      setNotice(`Leave type ${action}d.`);
      await loadTypes();
      if (selectedType === item.id && tab === "balances") await loadBalances(item.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : `Could not ${action} this leave type.`);
    } finally { setBusy(false); }
  };

  const openBalanceAction = (item: LeaveBalance, action: "setup" | "adjustment") => {
    setBalanceAction(action);
    setBalanceForm({
      ...emptyBalance,
      employee_id: item.employee_id,
      accrual_start_on: item.accrual_start_on ?? "",
      opening_balance: String(item.opening_balance ?? 0),
      effective_on: balances?.as_of ?? "",
    });
    setError(""); setNotice("");
  };

  const saveBalanceAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!balances || !balanceForm.employee_id || !balanceAction) return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (balanceAction === "setup") {
        await api(`/hrms/leave/balances/${balanceForm.employee_id}/${balances.type.id}`, {
          method: "PUT",
          body: JSON.stringify({
            accrual_start_on: balanceForm.accrual_start_on,
            opening_balance: Number(balanceForm.opening_balance),
          }),
        });
        setNotice("Employee balance setup saved.");
      } else {
        await api(`/hrms/leave/balances/${balanceForm.employee_id}/${balances.type.id}/adjustments`, {
          method: "POST",
          body: JSON.stringify({
            amount: Number(balanceForm.amount), effective_on: balanceForm.effective_on,
            reason: balanceForm.reason.trim(),
          }),
        });
        setNotice("Balance adjustment recorded.");
      }
      setBalanceAction(""); setBalanceForm(emptyBalance);
      await loadBalances();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the balance change.");
    } finally { setBusy(false); }
  };

  if (notEnabled) return <div className="lv">
    <LeaveHeading title="Leave policies" description="Configure workspace leave types, accrual rules, and employee balances." />
    <section className="lv-card"><EmptyState title="Leave isn’t enabled">Ask your workspace owner to enable the Leave module.</EmptyState></section>
  </div>;

  const closeForm = () => { setAdding(false); setEditing(""); setForm(emptyPolicy); };
  // With no leave types yet, the form is the only thing to do here.
  const formOpen = adding || Boolean(editing) || (loaded && !types.length);
  return <div className="lv">
    <LeaveHeading title="Leave policies" description="Create leave types and set how they accrue. No company rules are prefilled.">
      {tab === "types" && !formOpen && loaded && <button className="lv-button is-primary" onClick={() => { closeForm(); setAdding(true); setError(""); setNotice(""); }}><CirclePlus size={15} />Add leave type</button>}
    </LeaveHeading>
    <LeaveMessages notice={notice} error={error} />
    <div className="lv-card lv-tabs" role="tablist" aria-label="Leave policy sections">
      <button role="tab" aria-selected={tab === "types"} onClick={() => setTab("types")}>Leave types</button>
      <button role="tab" aria-selected={tab === "balances"} onClick={() => setTab("balances")}>Balances</button>
    </div>

    {tab === "types" && <>
      {formOpen && <LeaveCard title={editing ? "Edit leave type" : "Add a leave type"} hint="Saved carry-forward and encashment rules are configuration only; year-end processing and payroll payout remain manual."
        action={types.length > 0 && <button className="lv-icon-button" aria-label={editing ? "Cancel editing" : "Close leave type form"} onClick={closeForm}><X size={16} /></button>}>
        <form className="lv-policy" onSubmit={(event) => void saveType(event)}>
          {!editing && <div className="lv-chips" role="group" aria-label="Start from a common leave type"><span>Start from a common leave type</span><div>{templates.map(([code, name, mode]) =>
            <button key={code} type="button" aria-pressed={form.code === code} onClick={() => useTemplate(code, name, mode)}>{name}</button>)}</div></div>}
          <h3>Leave type</h3>
          <div className="lv-fields">
            <label>Code<input required minLength={2} maxLength={40} pattern="[a-z0-9][a-z0-9_-]{1,39}" disabled={Boolean(editing)} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase().replace(/\s+/g, "_") })} placeholder="e.g. annual_leave" /></label>
            <label>Display name<input required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label className="is-wide">Description (optional)<textarea rows={2} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
          </div>
          <h3>Accrual</h3>
          <div className="lv-fields">
            <label>Accrual mode<select value={form.accrual_mode} onChange={(event) => { const mode = event.target.value as PolicyForm["accrual_mode"]; setForm({ ...form, accrual_mode: mode, accrual_amount: ["none", "manual"].includes(mode) ? "0" : "" }); }}><option value="none">No accrual</option><option value="manual">Manual balance credits</option><option value="monthly">Monthly accrual</option><option value="annual">Annual grant</option></select></label>
            {["monthly", "annual"].includes(form.accrual_mode)
              ? <label>Days per interval<input required type="number" min="0.01" max="500" step="0.01" value={form.accrual_amount} onChange={(event) => setForm({ ...form, accrual_amount: event.target.value })} /></label>
              : <p className="lv-note">This type does not accrue automatically. Balance is zero unless HR adds a manual credit.</p>}
            <label className="lv-check"><input type="checkbox" checked={form.prorate_partial_periods} onChange={(event) => setForm({ ...form, prorate_partial_periods: event.target.checked })} />Prorate an incomplete interval</label>
          </div>
          <p className="lv-note">Each employee’s accrual interval starts on the date set in their balance.</p>
          <h3>Carry forward and encashment</h3>
          <div className="lv-fields">
            <label>Maximum carry-forward days<input type="number" min="0" max="3650" step="0.5" value={form.carry_forward_limit} onChange={(event) => setForm({ ...form, carry_forward_limit: event.target.value })} placeholder="No carry-forward limit" /></label>
            <label>Carry-forward expiry (months)<input type="number" min="1" max="60" value={form.carry_forward_expiry_months} onChange={(event) => setForm({ ...form, carry_forward_expiry_months: event.target.value })} placeholder="No expiry configured" /></label>
            <label>Encashment timing<select value={form.encashment_timing} onChange={(event) => setForm({ ...form, encashment_timing: event.target.value as PolicyForm["encashment_timing"] })}><option value="never">Not allowed</option><option value="year_end">Year end</option><option value="exit">On exit</option><option value="both">Year end and exit</option></select></label>
            <label>Encashment limit (days)<input type="number" min="0.5" max="3650" step="0.5" value={form.encashment_limit} onChange={(event) => setForm({ ...form, encashment_limit: event.target.value })} placeholder="No limit configured" /></label>
            <label>Encashment salary basis<select value={form.encashment_basis} onChange={(event) => setForm({ ...form, encashment_basis: event.target.value as PolicyForm["encashment_basis"] })}><option value="">Not set</option><option value="basic">Basic</option><option value="basic_plus_da">Basic + DA</option><option value="gross">Gross</option></select></label>
          </div>
          <h3>Who can use this leave type?</h3>
          {!setupOptions.ready && <p className="lv-note">Employee-group assignments are waiting for the approved database migration. Leave these blank to keep the existing workspace-wide behavior.</p>}
          <ScopeChips label="Employment types" options={employmentTypes.map(([id, name]) => ({ id, name }))} value={form.employee_types} disabled={!setupOptions.ready} onChange={(employee_types) => setForm({ ...form, employee_types })} />
          <ScopeChips label="Grades" options={setupOptions.grades} value={form.grade_ids} disabled={!setupOptions.ready} onChange={(grade_ids) => setForm({ ...form, grade_ids })} />
          <ScopeChips label="Locations" options={setupOptions.locations} value={form.location_ids} disabled={!setupOptions.ready} onChange={(location_ids) => setForm({ ...form, location_ids })} />
          <p className="lv-note">Choose nothing to make the leave type available to everyone. Any choice within a group matches; when several groups are set, the employee must match each one.
            {[form.employee_types, form.grade_ids, form.location_ids].some((list) => list.length) && <button className="lv-link" type="button" onClick={() => setForm({ ...form, employee_types: [], grade_ids: [], location_ids: [] })}>Clear all eligibility filters</button>}</p>
          <div className="lv-form-foot"><div className="lv-actions">{types.length > 0 && <button type="button" className="lv-button" onClick={closeForm}>Cancel</button>}<button className="lv-button is-primary" disabled={busy}><Save size={14} />{busy ? "Saving…" : editing ? "Save changes" : "Create leave type"}</button></div></div>
        </form>
      </LeaveCard>}
      <LeaveCard title="Configured leave types" hint={`${types.filter((item) => !item.archived_at).length} active · ${types.filter((item) => item.archived_at).length} archived`}>
        {loading && !loaded ? <LoadingState label="Loading leave types…" /> : types.length === 0
          ? <EmptyState title="No leave types configured">Create a leave type to set its monthly or annual accrual rule.</EmptyState>
          : <div className="lv-table-wrap"><table className="lv-table"><thead><tr><th>Leave type</th><th>Accrual</th><th>Carry forward</th><th>Encashment</th><th>Available to</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            {types.map((item) => <tr key={item.id} className={item.archived_at ? "is-archived" : undefined}>
              <td><strong>{item.name}</strong><small>{item.code}{item.description ? ` · ${item.description}` : ""}</small></td>
              <td>{["monthly", "annual"].includes(item.accrual_mode) ? `${amountLabel(item.accrual_amount)} days / ${item.accrual_mode === "monthly" ? "month" : "year"}` : item.accrual_mode === "manual" ? "Manual credits" : "No accrual"}</td>
              <td>{item.carry_forward_limit == null ? "No cap" : `Up to ${amountLabel(item.carry_forward_limit)} days`}</td>
              <td>{{ never: "Not allowed", year_end: "Year end", exit: "On exit", both: "Year end and exit" }[item.encashment_timing] ?? "Not allowed"}</td>
              <td className="is-wrapping">{scopeLabel(item, setupOptions)}</td>
              <td><StatusPill status={item.archived_at ? "archived" : "active"} label={item.archived_at ? "Archived" : "Active"} /></td>
              <td><div className="lv-actions">{!item.archived_at && <button className="lv-button" onClick={() => editType(item)}>Edit</button>}<button className="lv-icon-button" title={item.archived_at ? "Restore" : "Archive"} aria-label={`${item.archived_at ? "Restore" : "Archive"} ${item.name}`} disabled={busy} onClick={() => void archiveType(item)}>{item.archived_at ? <RotateCcw size={14} /> : <Archive size={14} />}</button></div></td>
            </tr>)}
          </tbody></table></div>}
      </LeaveCard>
    </>}

    {tab === "balances" && <>
      <div className="lv-toolbar">
        <label className="lv-filter">Leave type<select aria-label="Balance leave type" value={selectedType} onChange={(event) => setSelectedType(event.target.value)}><option value="">Select leave type</option>{types.map((type) => <option key={type.id} value={type.id}>{type.name}{type.archived_at ? " (archived)" : ""}</option>)}</select></label>
        <span>{balances ? `As of ${dateLabel(balances.as_of)} · ${balances.timezone}` : "Opening balances are assigned per employee."}</span>
      </div>
      {balanceAction && balances && <LeaveCard title={balanceAction === "setup" ? "Configure employee balance" : "Record a balance adjustment"} hint={`For ${balances.items.find((item) => item.employee_id === balanceForm.employee_id)?.full_name ?? "this employee"}`}
        action={<button className="lv-icon-button" aria-label="Close balance form" onClick={() => setBalanceAction("")}><X size={16} /></button>}>
        <form className="lv-fields" onSubmit={(event) => void saveBalanceAction(event)}>
          {balanceAction === "setup" ? <>
            <label>Accrual starts on<input required type="date" value={balanceForm.accrual_start_on} onChange={(event) => setBalanceForm({ ...balanceForm, accrual_start_on: event.target.value })} /></label>
            <label>Opening balance (days)<input required type="number" min="-3650" max="3650" step="0.01" value={balanceForm.opening_balance} onChange={(event) => setBalanceForm({ ...balanceForm, opening_balance: event.target.value })} /></label>
          </> : <>
            <label>Adjustment (days)<input required type="number" min="-365" max="365" step="0.01" value={balanceForm.amount} onChange={(event) => setBalanceForm({ ...balanceForm, amount: event.target.value })} /></label>
            <label>Effective date<input required type="date" value={balanceForm.effective_on} onChange={(event) => setBalanceForm({ ...balanceForm, effective_on: event.target.value })} /></label>
            <label className="is-wide">Reason<textarea required maxLength={1000} rows={2} value={balanceForm.reason} onChange={(event) => setBalanceForm({ ...balanceForm, reason: event.target.value })} /></label>
          </>}
          <div className="lv-form-foot"><div className="lv-actions"><button type="button" className="lv-button" onClick={() => setBalanceAction("")}>Cancel</button><button className="lv-button is-primary" disabled={busy}><Save size={14} />{busy ? "Saving…" : "Save balance"}</button></div></div>
        </form>
      </LeaveCard>}
      {balanceLoading ? <LoadingState label="Calculating balances…" /> : !selectedType
        ? <section className="lv-card"><EmptyState title="Choose a leave type">Balances are calculated separately for each leave policy.</EmptyState></section>
        : balances && <LeaveCard title={`${balances.type.name} balances`} hint="Running balance = opening balance + accrual + adjustments − approved working days. Holidays and weekly offs are respected; no expiry or cap is assumed.">
          {!balances.items.length ? <EmptyState title="No employees match this leave type">
            Review the leave type’s employment type, grade, and location filters. An employee must match every selected group.{" "}
            <button className="lv-link" onClick={() => {
              const item = types.find((value) => value.id === balances.type.id);
              if (item) { setTab("types"); editType(item); }
            }}>Review eligibility filters</button>
          </EmptyState>
            : <div className="lv-table-wrap"><table className="lv-table"><thead><tr><th>Employee</th><th>Starts</th><th>Opening</th><th>Accrued</th><th>Used</th><th>Adjustments</th><th>Running balance</th><th>Actions</th></tr></thead><tbody>
              {balances.items.map((item) => <tr key={item.employee_id}>
                <td><Person name={item.full_name} detail={`${item.employee_code}${item.department_name ? ` · ${item.department_name}` : ""}`} /></td>
                <td>{item.accrual_start_on ? dateLabel(item.accrual_start_on) : "Not set"}</td>
                <td>{item.configured ? amountLabel(item.opening_balance) : "—"}</td>
                <td>{item.configured ? amountLabel(item.accrued_days) : "—"}</td>
                <td>{amountLabel(item.used_days)}</td>
                <td>{item.configured ? amountLabel(item.adjustments) : "—"}</td>
                <td><strong>{item.available_days == null ? "Not configured" : amountLabel(item.available_days)}</strong></td>
                <td>{!balances.type.archived_at && <div className="lv-actions"><button className="lv-button" onClick={() => openBalanceAction(item, "setup")}>{item.configured ? "Edit" : "Set up"}</button>{item.configured && <button className="lv-icon-button" title="Adjust balance" aria-label={`Adjust balance for ${item.full_name}`} onClick={() => openBalanceAction(item, "adjustment")}><Wallet size={14} /></button>}</div>}</td>
              </tr>)}
            </tbody></table></div>}
        </LeaveCard>}
    </>}
  </div>;
}
