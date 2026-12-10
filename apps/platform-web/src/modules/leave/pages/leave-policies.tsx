import { useEffect, useState, type FormEvent } from "react";
import { Archive, CalendarDays, CirclePlus, RotateCcw, Save, Settings2, Wallet, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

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
const dateLabel = (value: string) => new Intl.DateTimeFormat("en-IN", {
  year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
}).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
const amountLabel = (value: number | string | null) => value == null ? "—" : Number(value).toFixed(2);
const scopeLabel=(item:LeaveType,options:SetupOptions)=>{
  const parts:string[]=[];
  if(item.employee_types?.length)parts.push(`Employment: ${item.employee_types.map(value=>value.replace("_"," ")).join(", ")}`);
  if(item.grade_ids?.length)parts.push(`Grades: ${item.grade_ids.map(id=>options.grades.find(value=>value.id===id)?.name??"Unknown grade").join(", ")}`);
  if(item.location_ids?.length)parts.push(`Locations: ${item.location_ids.map(id=>options.locations.find(value=>value.id===id)?.name??"Unknown location").join(", ")}`);
  return parts.length?parts.join(" · "):"Available to all employees";
};

export function LeavePoliciesPage() {
  const [tab, setTab] = useState<"types" | "balances">("types");
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [setupOptions,setSetupOptions]=useState<SetupOptions>({ready:false,grades:[],locations:[]});
  const [selectedType, setSelectedType] = useState("");
  const [balances, setBalances] = useState<BalancesResponse | null>(null);
  const [form, setForm] = useState<PolicyForm>(emptyPolicy);
  const [editing, setEditing] = useState("");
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
    } finally { setLoading(false); }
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
      setSelectedType(result.id); setForm(emptyPolicy); setEditing("");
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

  if (notEnabled) return <>
    <PageHeading title="Leave policies" description="Configure workspace leave types, accrual rules, and employee balances." />
    <section className="state-panel"><span className="state-icon"><CalendarDays size={25} /></span><h2>Leave isn’t enabled</h2><p>Ask your workspace owner to enable the Leave module.</p></section>
  </>;

  return <>
    <PageHeading title="Leave policies" description="Create leave types and configure monthly or annual accrual without prefilled company rules." />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    <div className="policy-tabs" role="tablist" aria-label="Leave policy sections">
      <button role="tab" aria-selected={tab === "types"} className={tab === "types" ? "active" : ""} onClick={() => setTab("types")}><Settings2 size={14} />Leave types</button>
      <button role="tab" aria-selected={tab === "balances"} className={tab === "balances" ? "active" : ""} onClick={() => setTab("balances")}><Wallet size={14} />Balances</button>
    </div>

    {tab === "types" && <>
      <section className="panel leave-policy-form">
        <div className="section-heading"><div><h2>{editing ? "Edit leave type" : "Add a leave type"}</h2><p>Accrual rates and carry-forward limits are not prefilled. Saved carry-forward and encashment rules are configuration only; year-end processing and payroll payout remain manual.</p></div>{editing ? <button className="icon-button" aria-label="Cancel editing" onClick={() => { setEditing(""); setForm(emptyPolicy); }}><X size={16} /></button> : <CirclePlus size={18} />}</div>
        <form className="hr-form-grid" onSubmit={(event) => void saveType(event)}>
          {!editing&&<div className="hr-full-field leave-type-templates"><span>Start from a common leave type</span>{[
            ["cl","Casual Leave (CL)","monthly"],["sl","Sick Leave (SL)","monthly"],["el","Earned / Privilege Leave (EL / PL)","monthly"],
            ["maternity","Maternity Leave (ML)","manual"],["comp_off","Comp-off","manual"],["lop","Loss of Pay (LOP)","none"],
          ].map(([code,name,mode])=><button className="secondary-button compact-button" key={code} type="button" onClick={()=>useTemplate(code,name,mode as LeaveType["accrual_mode"])}>{name}</button>)}</div>}
          <label>Code<input required minLength={2} maxLength={40} pattern="[a-z0-9][a-z0-9_-]{1,39}" disabled={Boolean(editing)} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toLowerCase().replace(/\s+/g, "_") })} placeholder="e.g. annual_leave" /></label>
          <label>Display name<input required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Accrual mode<select value={form.accrual_mode} onChange={(event) => {const mode=event.target.value as PolicyForm["accrual_mode"];setForm({ ...form, accrual_mode: mode, accrual_amount: ["none","manual"].includes(mode)?"0":"" });}}><option value="none">No accrual</option><option value="manual">Manual balance credits</option><option value="monthly">Monthly accrual</option><option value="annual">Annual grant</option></select></label>
          {["monthly","annual"].includes(form.accrual_mode)
            ? <label>Days per interval<input required type="number" min="0.01" max="500" step="0.01" value={form.accrual_amount} onChange={(event) => setForm({ ...form, accrual_amount: event.target.value })} /></label>
            : <p className="policy-note">This type does not accrue automatically. Balance is zero unless HR adds a manual credit.</p>}
          <label>Maximum carry-forward days<input type="number" min="0" max="3650" step="0.5" value={form.carry_forward_limit} onChange={(event) => setForm({ ...form, carry_forward_limit: event.target.value })} placeholder="No carry-forward limit" /></label>
          <label>Carry-forward expiry (months)<input type="number" min="1" max="60" value={form.carry_forward_expiry_months} onChange={(event) => setForm({ ...form, carry_forward_expiry_months: event.target.value })} placeholder="No expiry configured" /></label>
          <label>Encashment timing<select value={form.encashment_timing} onChange={(event) => setForm({ ...form, encashment_timing: event.target.value as PolicyForm["encashment_timing"] })}><option value="never">Not allowed</option><option value="year_end">Year end</option><option value="exit">On exit</option><option value="both">Year end and exit</option></select></label>
          <label>Encashment limit (days)<input type="number" min="0.5" max="3650" step="0.5" value={form.encashment_limit} onChange={(event) => setForm({ ...form, encashment_limit: event.target.value })} placeholder="No limit configured" /></label>
          <label>Encashment salary basis<select value={form.encashment_basis} onChange={(event) => setForm({ ...form, encashment_basis: event.target.value as PolicyForm["encashment_basis"] })}><option value="">Not set</option><option value="basic">Basic</option><option value="basic_plus_da">Basic + DA</option><option value="gross">Gross</option></select></label>
           <div className="hr-full-field leave-scope-fields">
             <strong>Who can use this leave type?</strong>
             {!setupOptions.ready&&<p className="policy-note">Employee-group assignments are waiting for the approved database migration. Leave these blank to keep the existing workspace-wide behavior.</p>}
              <button className="secondary-button compact-button" type="button" onClick={() => setForm({...form,employee_types:[],grade_ids:[],location_ids:[]})}>
                Clear all eligibility filters
              </button>
             <div className="hr-form-grid">
               <label>Employment types<select multiple size={4} disabled={!setupOptions.ready} value={form.employee_types} onChange={event=>setForm({...form,employee_types:Array.from(event.target.selectedOptions,item=>item.value)})}>
                 <option value="full_time">Full time</option><option value="part_time">Part time</option><option value="contractor">Contractor</option><option value="intern">Intern</option>
               </select></label>
               <label>Grades<select multiple size={4} disabled={!setupOptions.ready} value={form.grade_ids} onChange={event=>setForm({...form,grade_ids:Array.from(event.target.selectedOptions,item=>item.value)})}>
                 {setupOptions.grades.map(item=><option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
               </select></label>
               <label>Locations<select multiple size={4} disabled={!setupOptions.ready} value={form.location_ids} onChange={event=>setForm({...form,location_ids:Array.from(event.target.selectedOptions,item=>item.value)})}>
                 {setupOptions.locations.map(item=><option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
               </select></label>
             </div>
              <p className="policy-help">Leave all three selections empty to make the leave type available to everyone. Any selected value within a list matches; when multiple lists are set, the employee must match each list.</p>
           </div>
          <label className="hr-full-field">Description (optional)<textarea rows={2} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
          <label className="policy-checkbox"><input type="checkbox" checked={form.prorate_partial_periods} onChange={(event) => setForm({ ...form, prorate_partial_periods: event.target.checked })} />Prorate an incomplete interval</label>
          <p className="policy-help hr-full-field">Each employee’s accrual interval starts on the date set in their balance. No sample rates or expiry rules are assumed.</p>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Save size={14} />{busy ? "Saving…" : editing ? "Save changes" : "Create leave type"}</button></div>
        </form>
      </section>
      <section className="panel leave-policy-list">
        <div className="section-heading"><div><h2>Configured leave types</h2><p>{types.filter((item) => !item.archived_at).length} active · {types.filter((item) => item.archived_at).length} archived</p></div></div>
        {loading ? <LoadingState label="Loading leave types…" /> : types.length === 0
          ? <EmptyState title="No leave types configured">Create a leave type to set its monthly or annual accrual rule.</EmptyState>
          : <div className="policy-type-list">{types.map((item) => <article className={`policy-type-row ${item.archived_at ? "archived" : ""}`} key={item.id}>
             <div className="policy-type-copy"><strong>{item.name} <code>{item.code}</code></strong><small>{item.description || "No description"}</small><small>{scopeLabel(item,setupOptions)}</small></div>
            <div className="policy-type-meta"><span>{item.accrual_mode === "monthly" ? "Monthly" : item.accrual_mode === "annual" ? "Annual" : item.accrual_mode === "manual" ? "Manual" : "No accrual"}</span><strong>{["monthly","annual"].includes(item.accrual_mode) ? `${amountLabel(item.accrual_amount)} days / ${item.accrual_mode==="monthly"?"month":"year"}` : "Manual balance"}</strong><small>{item.carry_forward_limit==null?"No carry-forward cap":`Carry forward up to ${amountLabel(item.carry_forward_limit)} days`} · Encashment: {item.encashment_timing.replace("_"," ")}</small></div>
            <span className={`hr-status ${item.archived_at ? "archived" : "active"}`}>{item.archived_at ? "Archived" : "Active"}</span>
            <div className="policy-type-actions">{!item.archived_at && <button className="secondary-button" onClick={() => editType(item)}>Edit</button>}<button className="icon-button" aria-label={`${item.archived_at ? "Restore" : "Archive"} ${item.name}`} disabled={busy} onClick={() => void archiveType(item)}>{item.archived_at ? <RotateCcw size={14} /> : <Archive size={14} />}</button></div>
          </article>)}</div>}
      </section>
    </>}

    {tab === "balances" && <>
      <section className="panel leave-balance-toolbar">
        <label>Leave type<select aria-label="Balance leave type" value={selectedType} onChange={(event) => setSelectedType(event.target.value)}><option value="">Select leave type</option>{types.map((type) => <option key={type.id} value={type.id}>{type.name}{type.archived_at ? " (archived)" : ""}</option>)}</select></label>
        <span>{balances ? `As of ${dateLabel(balances.as_of)} · ${balances.timezone}` : "Opening balances are assigned per employee."}</span>
      </section>
      {balanceAction && balances && <section className="panel leave-balance-form">
        <div className="section-heading"><div><h2>{balanceAction === "setup" ? "Configure employee balance" : "Record a balance adjustment"}</h2><p>{balances.items.find((item) => item.employee_id === balanceForm.employee_id)?.full_name}</p></div><button className="icon-button" aria-label="Close balance form" onClick={() => setBalanceAction("")}><X size={16} /></button></div>
        <form className="hr-form-grid" onSubmit={(event) => void saveBalanceAction(event)}>
          {balanceAction === "setup" ? <>
            <label>Accrual starts on<input required type="date" value={balanceForm.accrual_start_on} onChange={(event) => setBalanceForm({ ...balanceForm, accrual_start_on: event.target.value })} /></label>
            <label>Opening balance (days)<input required type="number" min="-3650" max="3650" step="0.01" value={balanceForm.opening_balance} onChange={(event) => setBalanceForm({ ...balanceForm, opening_balance: event.target.value })} /></label>
          </> : <>
            <label>Adjustment (days)<input required type="number" min="-365" max="365" step="0.01" value={balanceForm.amount} onChange={(event) => setBalanceForm({ ...balanceForm, amount: event.target.value })} /></label>
            <label>Effective date<input required type="date" value={balanceForm.effective_on} onChange={(event) => setBalanceForm({ ...balanceForm, effective_on: event.target.value })} /></label>
            <label className="hr-full-field">Reason<textarea required maxLength={1000} rows={2} value={balanceForm.reason} onChange={(event) => setBalanceForm({ ...balanceForm, reason: event.target.value })} /></label>
          </>}
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Save size={14} />{busy ? "Saving…" : "Save balance"}</button></div>
        </form>
      </section>}
      {balanceLoading ? <LoadingState label="Calculating balances…" /> : !selectedType
        ? <section className="panel"><EmptyState title="Choose a leave type">Balances are calculated separately for each leave policy.</EmptyState></section>
        : balances && <section className="panel leave-balance-list">
          <div className="section-heading"><div><h2>{balances.type.name} balances</h2><p>Accrual is calculated from each employee’s configured start date.</p></div></div>
          <p className="policy-help">Running balance = opening balance + accrual + adjustments − approved working days. Workspace holidays and working days are respected; no expiry or cap is assumed.</p>
          {!balances.items.length ? <EmptyState title="No employees match this leave type">
            Review the leave type’s employment type, grade, and location filters. An employee must match every selected group.{" "}
            <button className="secondary-button compact-button" onClick={() => {
              const item=types.find(value=>value.id===balances.type.id);
              if(item){setTab("types");editType(item);}
            }}>Review eligibility filters</button>
          </EmptyState>
            : <div className="leave-balance-table-wrap"><table className="leave-balance-table"><thead><tr><th>Employee</th><th>Starts</th><th>Opening</th><th>Accrued</th><th>Used</th><th>Adjustments</th><th>Running balance</th><th>Actions</th></tr></thead><tbody>
              {balances.items.map((item) => <tr key={item.employee_id}>
                <td><strong>{item.full_name}</strong><small>{item.employee_code}{item.department_name ? ` · ${item.department_name}` : ""}</small></td>
                <td>{item.accrual_start_on ? dateLabel(item.accrual_start_on) : "Not set"}</td>
                <td>{item.configured ? amountLabel(item.opening_balance) : "—"}</td>
                <td>{item.configured ? amountLabel(item.accrued_days) : "—"}</td>
                <td>{amountLabel(item.used_days)}</td>
                <td>{item.configured ? amountLabel(item.adjustments) : "—"}</td>
                <td><strong>{item.available_days == null ? "Not configured" : amountLabel(item.available_days)}</strong></td>
                <td><div className="balance-actions">{!balances.type.archived_at && <><button className="secondary-button" onClick={() => openBalanceAction(item,"setup")}>{item.configured ? "Edit" : "Set up"}</button>{item.configured && <button className="icon-button" aria-label={`Adjust balance for ${item.full_name}`} onClick={() => openBalanceAction(item,"adjustment")}><Wallet size={14} /></button>}</>}</div></td>
              </tr>)}
            </tbody></table></div>}
        </section>}
    </>}
  </>;
}
