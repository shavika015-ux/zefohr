import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { useSession } from "../../../lib/session";
import { Link } from "wouter";
import { Download, RotateCcw } from "lucide-react";
import { apiResponse, downloadBlob } from "../../../lib/api";

type RunStatus = "draft" | "pending_review" | "changes_requested" | "approved" | "locked" | "reversed";
type PayrollRun = {
  id: string;
  period_start: string;
  period_end: string;
  status: RunStatus;
  created_by: string;
  submitted_by: string | null;
  reviewed_by: string | null;
  decision_note: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  locked_at: string | null;
  reversed_at?: string | null;
  reversed_by?: string | null;
  reversal_reason?: string | null;
  payment_not_sent_confirmed?: boolean | null;
  employee_count: number;
};
type PayrollEntry = {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  department_name: string | null;
  gross_amount: string;
  deductions_amount: string;
  net_amount: string;
  currency: "INR";
  note: string | null;
};
type PayrollDetail = PayrollRun & { entries: PayrollEntry[] };
type AttendanceEmployeeTotal = {
  employee_id: string; employee_code: string; full_name: string;
  payable_days: string | number; lop_days: string | number; overtime_hours: string | number;
};
type AttendanceMonth = {
  period: string;
  locked: boolean;
  closure?: { employee_count: number; payable_days: string | number; lop_days: string | number; overtime_hours: string | number };
  employees?: AttendanceEmployeeTotal[];
};
type EntryForm = { employee_id: string; gross_amount: string; deductions_amount: string; note: string };
type PayrollAdjustment={
  id:string;employee_id:string;adjustment_type:"advance_recovery"|"deduction";
  amount:string;description:string;
};
type PayrollBatchItem={
  employee_id:string;employee_code:string;full_name:string;department_name:string|null;
  employee_status:"active"|"on_leave";
  salary_structure:{code:string;name:string}|null;
  eligible:boolean;can_process:boolean;already_processed:boolean;reason:string|null;
  annual_ctc:string|null;monthly_ctc:string|null;scheduled_working_days:string;payable_working_days:string;lop_working_days:string;
  gross_amount:string|null;salary_deductions_amount:string|null;additional_deductions_amount:string|null;
  deductions_amount:string|null;net_amount:string|null;adjustments:PayrollAdjustment[];
  lines:Array<{component_code:string;component_name:string;component_type:"earning"|"deduction"|"employer_contribution"|"reimbursement";monthly_amount:string;payroll_amount:string}>;
};
type PayrollBatchPreview={period:string;basis:"working_days";eligible_count:number;items:PayrollBatchItem[]};
type AdjustmentForm={
  employee_id:string;
  adjustment_type:"advance_recovery"|"deduction";
  amount:string;
  description:string;
};

const statusLabel: Record<RunStatus, string> = {
  draft: "Draft",
  pending_review: "Awaiting review",
  changes_requested: "Changes requested",
  approved: "Approved",
  locked: "Locked",
  reversed: "Reversed",
};
const formatMonth = (value: string) => new Intl.DateTimeFormat("en-IN", {
  month: "long", year: "numeric", timeZone: "Asia/Kolkata",
}).format(new Date(`${value.slice(0, 7)}-01T12:00:00+05:30`));
const formatAmount = (value: string) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value));
const currentPeriod = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
  }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
};

export function PayrollPage() {
  const session = useSession();
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [detail, setDetail] = useState<PayrollDetail | null>(null);
  const [attendanceMonth, setAttendanceMonth] = useState<AttendanceMonth | null>(null);
  const [attendanceIssue, setAttendanceIssue] = useState("");
  const [batchPreview, setBatchPreview] = useState<PayrollBatchPreview|null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState("");
  const [batchSearch, setBatchSearch] = useState("");
  const [batchDepartment, setBatchDepartment] = useState("");
  const [batchStatus, setBatchStatus] = useState("all");
  const [batchSort, setBatchSort] = useState("name");
  const [batchPage, setBatchPage] = useState(1);
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
  const [selectionDirty, setSelectionDirty] = useState(false);
  const [adjustmentForm, setAdjustmentForm] = useState<AdjustmentForm|null>(null);
  const [editingAdjustmentId, setEditingAdjustmentId] = useState<string|null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [period, setPeriod] = useState(currentPeriod());
  const [entryForm, setEntryForm] = useState<EntryForm>({employee_id:"",gross_amount:"",deductions_amount:"0.00",note:""});
  const [editing, setEditing] = useState<PayrollEntry | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [showReversalForm, setShowReversalForm] = useState(false);
  const [reversalReason, setReversalReason] = useState("");
  const [paymentNotSentConfirmed, setPaymentNotSentConfirmed] = useState(false);
  const [showRunForm, setShowRunForm] = useState(false);
  const [showEntryForm, setShowEntryForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notEnabled, setNotEnabled] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadBatchPreview = async (runId:string,preserveSelection=false) => {
    setBatchLoading(true);
    setBatchError("");
    try {
      const result=await api<PayrollBatchPreview>(`/hrms/payroll/runs/${runId}/batch-preview`);
      setBatchPreview(result);
      const available=result.items.filter((item)=>item.can_process).map((item)=>item.employee_id);
      if(preserveSelection&&selectionDirty){
        setSelectedEmployeeIds((current)=>available.filter((id)=>current.includes(id)));
      }else{
        setSelectionDirty(false);
        setSelectedEmployeeIds(available);
      }
    } catch(problem) {
      setBatchPreview(null);
      setSelectedEmployeeIds([]);
      setBatchError(problem instanceof Error?problem.message:"Could not prepare the employee payroll list.");
    } finally {
      setBatchLoading(false);
    }
  };

  const load = async (preferredId = selectedId) => {
    setLoading(true);
    setError("");
    setNotEnabled(false);
    try {
      const result = await api<{ items: PayrollRun[] }>("/hrms/payroll/runs?limit=100");
      setRuns(result.items);
      const nextId = result.items.some((run) => run.id === preferredId)
        ? preferredId
        : result.items[0]?.id ?? "";
      setSelectedId(nextId);
      if (nextId) {
        const nextDetail = await api<PayrollDetail>(`/hrms/payroll/runs/${nextId}`);
        setDetail(nextDetail);
        if(nextDetail.status==="draft"||nextDetail.status==="changes_requested"){
          void loadBatchPreview(nextId);
        }else{
          setBatchPreview(null);
          setBatchError("");
          setSelectedEmployeeIds([]);
        }
        setAttendanceIssue("");
        try {
          const month = await api<AttendanceMonth>(
            `/hrms/attendance/payroll-month?period=${encodeURIComponent(nextDetail.period_start.slice(0, 7))}`,
          );
          setAttendanceMonth(month.locked ? month : null);
          if (!month.locked) setAttendanceIssue("No attendance month close exists for this payroll period yet.");
        } catch {
          setAttendanceMonth(null);
          setAttendanceIssue("Attendance close data is unavailable. Check that the attendance processing migration has been applied.");
        }
      } else {
        setDetail(null);
        setAttendanceMonth(null);
        setAttendanceIssue("");
        setBatchPreview(null);
        setBatchError("");
        setSelectedEmployeeIds([]);
      }
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "MODULE_NOT_ENABLED") {
        setNotEnabled(true);
      } else {
        setError(problem instanceof Error ? problem.message : "Could not load payroll.");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(""); }, []);

  const totals = useMemo(() => detail?.entries.reduce((sum, entry) => ({
    gross: sum.gross + Number(entry.gross_amount),
    deductions: sum.deductions + Number(entry.deductions_amount),
    net: sum.net + Number(entry.net_amount),
  }), { gross: 0, deductions: 0, net: 0 }) ?? { gross: 0, deductions: 0, net: 0 }, [detail]);
  const attendanceByEmployee = useMemo(
    () => new Map((attendanceMonth?.employees ?? []).map((item) => [item.employee_id, item])),
    [attendanceMonth],
  );
  const batchDepartments=useMemo(
    ()=>[...new Set((batchPreview?.items??[]).map(item=>item.department_name).filter((value):value is string=>Boolean(value)))].sort(),
    [batchPreview],
  );
  const filteredBatchItems=useMemo(()=>{
    const query=batchSearch.trim().toLocaleLowerCase();
    return [...(batchPreview?.items??[])].filter(item=>{
      const matchesText=!query||`${item.employee_code} ${item.full_name} ${item.department_name??""}`.toLocaleLowerCase().includes(query);
      const matchesDepartment=!batchDepartment||item.department_name===batchDepartment;
      const matchesStatus=batchStatus==="all"||
        (batchStatus==="eligible"&&item.can_process)||
        (batchStatus==="processed"&&item.already_processed)||
        (batchStatus==="blocked"&&!item.can_process&&!item.already_processed);
      return matchesText&&matchesDepartment&&matchesStatus;
    }).sort((left,right)=>{
      const direction=batchSort.startsWith("-")?-1:1;
      const key=batchSort.replace("-","");
      if(key==="gross"||key==="net"||key==="payable"){
        const value=key==="gross"?"gross_amount":key==="net"?"net_amount":"payable_working_days";
        return (Number(left[value]??0)-Number(right[value]??0))*direction;
      }
      const leftValue=key==="department"?(left.department_name??""):left.full_name;
      const rightValue=key==="department"?(right.department_name??""):right.full_name;
      return leftValue.localeCompare(rightValue,"en-IN",{numeric:true,sensitivity:"base"})*direction;
    });
  },[batchPreview,batchSearch,batchDepartment,batchStatus,batchSort]);
  const batchPageSize=25;
  const batchPageCount=Math.max(1,Math.ceil(filteredBatchItems.length/batchPageSize));
  const visibleBatchItems=filteredBatchItems.slice((batchPage-1)*batchPageSize,batchPage*batchPageSize);
  const selectedBatchNet=(batchPreview?.items??[]).filter(item=>selectedEmployeeIds.includes(item.employee_id))
    .reduce((total,item)=>total+Number(item.net_amount??0),0);

  const createRun = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const run = await api<PayrollRun>("/hrms/payroll/runs", {
        method: "POST", body: JSON.stringify({ period }),
      });
      setShowRunForm(false);
      setNotice(`${formatMonth(run.period_start)} payroll run created.`);
      await load(run.id);
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 409) {
        try {
          const existingRuns = await api<{items:PayrollRun[]}>("/hrms/payroll/runs?limit=100");
          const existing = existingRuns.items.find((run) => run.period_start.slice(0, 7) === period);
          if (existing) {
            setShowRunForm(false);
            await load(existing.id);
            setNotice(`${formatMonth(existing.period_start)} payroll run already exists. Opened the existing run.`);
            return;
          }
        } catch {
          // Preserve the original conflict message if the existing run cannot be loaded.
        }
      }
      setError(problem instanceof Error ? problem.message : "Could not create payroll run.");
    } finally { setBusy(false); }
  };

  const saveEntry = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail||!editing) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = {
        employee_id: entryForm.employee_id,
        gross_amount: entryForm.gross_amount.trim(),
        deductions_amount: entryForm.deductions_amount.trim(),
        note: entryForm.note.trim() || null,
      };
      await api(`/hrms/payroll/runs/${detail.id}/entries/${editing.id}`, {
        method:"PATCH",body:JSON.stringify(body),
      });
      setShowEntryForm(false); setEditing(null);
      setEntryForm({employee_id:"",gross_amount:"",deductions_amount:"0.00",note:""});
      setNotice("Payroll entry updated.");
      await load(detail.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save this payroll entry.");
    } finally { setBusy(false); }
  };

  const transition = async (action: "submit" | "review" | "lock", decision?: "approve" | "request_changes") => {
    if (!detail) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const path = `/hrms/payroll/runs/${detail.id}/${action}`;
      const body = action === "review"
        ? JSON.stringify({ decision, note: reviewNote.trim() || null })
        : undefined;
      await api(path, { method: "POST", ...(body ? { body } : {}) });
      setReviewNote("");
      setNotice(action === "submit" ? "Payroll run submitted for independent review."
        : action === "lock" ? "Payroll run locked."
        : decision === "approve" ? "Payroll run approved." : "Changes requested from the creator.");
      await load(detail.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update this payroll run.");
    } finally { setBusy(false); }
  };

  const reverseLockedRun = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail || detail.status !== "locked" || !paymentNotSentConfirmed) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/hrms/payroll/runs/${detail.id}/reverse`, {
        method: "POST",
        body: JSON.stringify({
          reason: reversalReason.trim(),
          payment_not_sent_confirmed: true,
        }),
      });
      setShowReversalForm(false);
      setReversalReason("");
      setPaymentNotSentConfirmed(false);
      setPeriod(detail.period_start.slice(0, 7));
      setNotice("Payroll run reversed. Its original entries remain in history; create a corrected run for this month if needed.");
      await load(detail.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not reverse this payroll run.");
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (entry:PayrollEntry) => {
    setEditing(entry);
    setEntryForm({
      employee_id: entry.employee_id,
      gross_amount: entry.gross_amount,
      deductions_amount: entry.deductions_amount,
      note: entry.note ?? "",
    });
    setShowEntryForm(true);
    setError(""); setNotice("");
  };

  const processSelectedEmployees=async()=>{
    if(!detail||!selectedEmployeeIds.length)return;
    setBusy(true);setError("");setNotice("");
    try {
      const result=await api<{processed_count:number}>(`/hrms/payroll/runs/${detail.id}/process`,{
        method:"POST",body:JSON.stringify({employee_ids:selectedEmployeeIds}),
      });
      setNotice(`${result.processed_count} employee${result.processed_count===1?"":"s"} added to this payroll run.`);
      await load(detail.id);
    }catch(problem){
      setError(problem instanceof Error?problem.message:"Could not process selected employees.");
    }finally{
      setBusy(false);
    }
  };

  const openAdjustment=(employeeId?:string)=>{
    const fallback=batchPreview?.items.find(item=>item.can_process)?.employee_id??"";
    setEditingAdjustmentId(null);
    setAdjustmentForm({
      employee_id:employeeId??fallback,
      adjustment_type:"deduction",
      amount:"",
      description:"",
    });
  };

  const editAdjustment=(adjustment:PayrollAdjustment)=>{
    setEditingAdjustmentId(adjustment.id);
    setAdjustmentForm({
      employee_id:adjustment.employee_id,
      adjustment_type:adjustment.adjustment_type,
      amount:adjustment.amount,
      description:adjustment.description,
    });
  };

  const saveAdjustment=async(event:FormEvent)=>{
    event.preventDefault();
    if(!detail||!adjustmentForm)return;
    setBusy(true);setError("");setNotice("");
    try{
      const path=editingAdjustmentId
        ?`/hrms/payroll/runs/${detail.id}/adjustments/${editingAdjustmentId}`
        :`/hrms/payroll/runs/${detail.id}/adjustments`;
      await api(path,{
        method:editingAdjustmentId?"PATCH":"POST",
        body:JSON.stringify({...adjustmentForm,amount:adjustmentForm.amount.trim(),description:adjustmentForm.description.trim()}),
      });
      setAdjustmentForm(null);setEditingAdjustmentId(null);
      setNotice(editingAdjustmentId?"Payroll adjustment updated.":"Payroll adjustment added.");
      await loadBatchPreview(detail.id,true);
    }catch(problem){
      setError(problem instanceof Error?problem.message:"Could not save this payroll adjustment.");
    }finally{setBusy(false);}
  };

  const voidAdjustment=async(adjustment:PayrollAdjustment)=>{
    if(!detail)return;
    setBusy(true);setError("");setNotice("");
    try{
      await api(`/hrms/payroll/runs/${detail.id}/adjustments/${adjustment.id}`,{method:"DELETE"});
      setNotice("Payroll adjustment removed from this run.");
      await loadBatchPreview(detail.id,true);
    }catch(problem){
      setError(problem instanceof Error?problem.message:"Could not remove this payroll adjustment.");
    }finally{setBusy(false);}
  };

  const downloadStatement=async()=>{
    if(!detail||!["locked","reversed"].includes(detail.status))return;
    setBusy(true);setError("");setNotice("");
    try{
      const response=await apiResponse(`/hrms/payroll/runs/${detail.id}/statement`);
      downloadBlob(await response.blob(),`zefohr-payroll-${detail.period_start.slice(0,7)}-statement.csv`);
      setNotice(detail.status==="reversed"?"Original reversed payroll statement downloaded.":"Locked payroll statement downloaded.");
    }catch(problem){
      setError(problem instanceof Error?problem.message:"Could not download the locked payroll statement.");
    }finally{setBusy(false);}
  };

  if (notEnabled) {
    return <><PageHeading title="Payroll" description="Prepare, review and lock payroll inputs for your workspace." />
      <section className="state-panel"><span className="state-icon">₹</span><h2>Payroll isn’t enabled</h2>
        <p>Payroll requires the HRMS Core and Attendance modules. Ask the account owner to review the available plans.</p>
      </section>
    </>;
  }

  const editable = detail && ["draft", "changes_requested"].includes(detail.status);
  const isSuperAdmin = session.user?.activeRoleCode === "super_admin" || session.user?.role === "owner";
  const canReview = detail?.status === "pending_review" &&
    session.user?.permissionCodes?.includes("hrms.payroll.approve") &&
    (detail.submitted_by !== session.user?.id || isSuperAdmin);
  const canLock = detail?.status === "approved" &&
    session.user?.permissionCodes?.includes("hrms.payroll.lock") &&
    (detail.reviewed_by === session.user?.id || isSuperAdmin);
  const canReverse = detail?.status === "locked" &&
    session.user?.activeRoleCode === "super_admin" &&
    session.user?.permissionCodes?.includes("hrms.payroll.lock");

  return <>
    <PageHeading title="Payroll" description="Prepare encrypted payroll inputs, request review, then lock the approved run."
      action={<div className="leave-header-actions"><Link className="secondary-button" href="/payroll-settings">Payroll setup</Link><button className="primary-button" onClick={() => { setShowRunForm(true); setError(""); setNotice(""); }}>Create payroll run</button></div>} />
    <div className="warning-banner payroll-scope-note">
      Payroll uses each employee’s CTC and salary structure, locked working-day attendance, and recorded run adjustments. Statutory obligations, filings, and bank transfers are not calculated or performed here.
    </div>
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {showRunForm && <section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>Start a payroll run</h2><p>One run per calendar month.</p></div>
        <button className="icon-button" aria-label="Close payroll form" onClick={() => setShowRunForm(false)}>×</button>
      </div>
      <form className="hr-form-grid" onSubmit={(event) => void createRun(event)}>
        <label>Payroll month<input required type="month" value={period} onChange={(event) => setPeriod(event.target.value)} /></label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Create draft</button>
          <button type="button" className="secondary-button" onClick={() => setShowRunForm(false)}>Cancel</button></div>
      </form>
    </section>}

    <div className="payroll-layout">
      <section className="panel payroll-run-panel">
        <div className="section-heading"><div><h2>Payroll runs</h2><p>Monthly preparation history</p></div></div>
        {loading ? <LoadingState label="Loading payroll runs…" /> : runs.length === 0
          ? <EmptyState title="No payroll runs yet">Create a monthly run to enter secure payroll inputs.</EmptyState>
          : <div className="payroll-run-list">{runs.map((run) => <button key={run.id}
            className={`payroll-run-choice ${run.id === selectedId ? "selected" : ""}`}
            onClick={() => {
              setShowReversalForm(false); setReversalReason(""); setPaymentNotSentConfirmed(false);
              setSelectedId(run.id); setDetail(null); void load(run.id);
            }}>
            <span><strong>{formatMonth(run.period_start)}</strong><small>{run.employee_count} employees</small></span>
            <span className={`hr-status ${run.status}`}>{statusLabel[run.status]}</span>
          </button>)}</div>}
      </section>

      <section className="panel payroll-detail-panel">
        {!detail ? <EmptyState title={runs.length ? "Select a payroll run" : "Your secure workspace is ready"}>Select a run to view its employee entries and approval status.</EmptyState> : <>
          <div className="section-heading"><div><span className={`hr-status ${detail.status}`}>{statusLabel[detail.status]}</span>
            <h2>{formatMonth(detail.period_start)}</h2><p>Run period: {detail.period_start.slice(0, 10)} to {detail.period_end.slice(0, 10)}</p>
          </div><div className="payroll-actions-inline">
            {(detail.status==="locked"||detail.status==="reversed")&&<button className="secondary-button" disabled={busy} onClick={()=>void downloadStatement()}><Download size={14}/>{detail.status==="reversed"?"Download original CSV":"Download locked CSV"}</button>}
            {canReverse&&<button className="secondary-button payroll-reverse-button" disabled={busy} onClick={()=>{setShowReversalForm(value=>!value);setError("");setNotice("");}}><RotateCcw size={14}/>Reverse locked run</button>}
            {editable&&<button className="secondary-button" disabled={busy||batchLoading} onClick={()=>void loadBatchPreview(detail.id,true)}>Refresh employee list</button>}
          </div></div>
          {detail.decision_note && <p className="payroll-decision-note">Reviewer note: {detail.decision_note}</p>}
          {detail.status === "reversed" && <div className="warning-banner payroll-reversed-banner">
            <div><strong>This locked payroll run was reversed.</strong>
              <p>Its original entries are retained for audit and excluded from employee payslips. Reason: {detail.reversal_reason || "Not recorded."}</p>
            </div>
            <button className="secondary-button" onClick={() => {
              setPeriod(detail.period_start.slice(0, 7));
              setShowRunForm(true);
              window.scrollTo({top:0,behavior:"smooth"});
            }}>
              Create corrected run
            </button>
          </div>}
          {showReversalForm && canReverse && <form className="panel payroll-reversal-form" onSubmit={(event) => void reverseLockedRun(event)}>
            <div className="section-heading"><div><h3>Reverse this locked payroll?</h3>
              <p>This keeps the original statement in history and removes it from employee payslips. Reversal cannot be undone.</p>
            </div></div>
            <label>Reason<textarea required minLength={10} maxLength={500} value={reversalReason}
              onChange={(event) => setReversalReason(event.target.value)} placeholder="Explain why this payroll run must be reversed." /></label>
            <label className="payroll-reversal-confirm">
              <input type="checkbox" checked={paymentNotSentConfirmed} onChange={(event) => setPaymentNotSentConfirmed(event.target.checked)} />
              I confirm no bank transfer was sent for this payroll run.
            </label>
            <div className="payroll-actions-inline">
              <button className="primary-button" disabled={busy || reversalReason.trim().length < 10 || !paymentNotSentConfirmed}>
                {busy ? "Reversing…" : "Confirm reversal"}
              </button>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => {setShowReversalForm(false);setReversalReason("");setPaymentNotSentConfirmed(false);}}>Cancel</button>
            </div>
          </form>}
          <div className="hr-stat-grid payroll-totals">
            <div className="hr-stat-card"><span>Gross total</span><strong>{formatAmount(totals.gross.toFixed(2))}</strong></div>
            <div className="hr-stat-card"><span>Deductions</span><strong>{formatAmount(totals.deductions.toFixed(2))}</strong></div>
            <div className="hr-stat-card"><span>Net total</span><strong>{formatAmount(totals.net.toFixed(2))}</strong></div>
          </div>
          {attendanceMonth?.locked && attendanceMonth.closure
            ? <section className="panel payroll-attendance-summary">
              <div className="section-heading"><div><h3>Locked attendance inputs</h3><p>Read-only totals from the approved attendance month close.</p></div></div>
              <div className="hr-stat-grid attendance-stats">
                <div className="hr-stat-card"><span>Employees</span><strong>{attendanceMonth.closure.employee_count}</strong></div>
                <div className="hr-stat-card"><span>Payable days</span><strong>{Number(attendanceMonth.closure.payable_days).toFixed(2)}</strong></div>
                <div className="hr-stat-card"><span>LOP days</span><strong>{Number(attendanceMonth.closure.lop_days).toFixed(2)}</strong></div>
                <div className="hr-stat-card"><span>OT hours</span><strong>{Number(attendanceMonth.closure.overtime_hours).toFixed(2)}</strong></div>
              </div>
            </section>
            : <p className="policy-help">{attendanceIssue || "Attendance totals will appear after HR locks this month."}</p>}
          {editable&&<section className="panel payroll-batch-panel">
            <div className="section-heading"><div><h3>Employees eligible for payroll</h3>
              <p>All eligible employees start selected. Clear the checkbox to exclude someone from this run.</p>
            </div><div className="payroll-actions-inline">
              <button type="button" className="secondary-button" disabled={!batchPreview||batchLoading||busy} onClick={()=>openAdjustment()}>
                Record advance or deduction
              </button>
            </div></div>
            {batchError&&<p className="warning-banner" role="status">{batchError}</p>}
            {batchLoading&&!batchPreview?<LoadingState label="Preparing employee payroll calculations…" />:batchPreview&&<>
              <div className="payroll-batch-summary">
                <span><strong>{batchPreview.eligible_count}</strong> eligible employee{batchPreview.eligible_count===1?"":"s"}</span>
                <span><strong>{selectedEmployeeIds.length}</strong> selected</span>
                <span>Selected net total: <strong>{formatAmount(selectedBatchNet.toFixed(2))}</strong></span>
                <div className="payroll-actions-inline">
                  <button type="button" className="secondary-button" onClick={()=>{
                    setSelectedEmployeeIds(batchPreview.items.filter(item=>item.can_process).map(item=>item.employee_id));
                    setSelectionDirty(true);
                  }}>Select all eligible</button>
                  <button type="button" className="secondary-button" onClick={()=>{setSelectedEmployeeIds([]);setSelectionDirty(true);}}>Clear selection</button>
                  <button type="button" className="primary-button" disabled={busy||batchLoading||!selectedEmployeeIds.length}
                    onClick={()=>void processSelectedEmployees()}>Process selected ({selectedEmployeeIds.length})</button>
                </div>
              </div>
              <div className="payroll-batch-filters">
                <label>Search employee<input value={batchSearch} placeholder="Name or employee code" onChange={event=>{setBatchSearch(event.target.value);setBatchPage(1);}} /></label>
                <label>Department<select value={batchDepartment} onChange={event=>{setBatchDepartment(event.target.value);setBatchPage(1);}}>
                  <option value="">All departments</option>{batchDepartments.map(department=><option key={department}>{department}</option>)}
                </select></label>
                <label>Show<select value={batchStatus} onChange={event=>{setBatchStatus(event.target.value);setBatchPage(1);}}>
                  <option value="all">All employees</option><option value="eligible">Eligible</option>
                  <option value="processed">Already processed</option><option value="blocked">Needs setup</option>
                </select></label>
                <label>Sort by<select value={batchSort} onChange={event=>setBatchSort(event.target.value)}>
                  <option value="name">Name A–Z</option><option value="-name">Name Z–A</option>
                  <option value="department">Department</option><option value="-gross">Gross pay high–low</option>
                  <option value="net">Net pay low–high</option><option value="-net">Net pay high–low</option>
                  <option value="-payable">Payable days high–low</option>
                </select></label>
              </div>
              <div className="payroll-entry-table-wrap payroll-batch-table-wrap"><table className="hr-table payroll-batch-table">
                <thead><tr><th>Include</th><th>Employee</th><th>Annual CTC / structure</th><th>Working days</th><th>Gross</th><th>Deductions</th><th>Net pay</th><th>Adjustments</th><th>Status</th></tr></thead>
                <tbody>{visibleBatchItems.map(item=><tr key={item.employee_id}>
                  <td><input type="checkbox" aria-label={`Include ${item.full_name}`} disabled={!item.can_process||busy}
                    checked={selectedEmployeeIds.includes(item.employee_id)}
                    onChange={event=>{
                      setSelectionDirty(true);
                      setSelectedEmployeeIds(current=>event.target.checked
                        ?[...current,item.employee_id]
                        :current.filter(id=>id!==item.employee_id));
                    }} /></td>
                  <td><strong>{item.full_name}</strong><span>{item.employee_code}{item.department_name?` · ${item.department_name}`:""}</span></td>
                  <td>{item.annual_ctc?formatAmount(item.annual_ctc):"—"}<span>{item.monthly_ctc?`Monthly ${formatAmount(item.monthly_ctc)} · `:""}{item.salary_structure?`${item.salary_structure.code} · ${item.salary_structure.name}`:"No active structure"}</span></td>
                  <td>{item.payable_working_days} / {item.scheduled_working_days}<span>{item.lop_working_days} LOP</span></td>
                  <td>{item.gross_amount?formatAmount(item.gross_amount):"—"}</td>
                  <td>{item.deductions_amount?formatAmount(item.deductions_amount):"—"}<span>Salary {item.salary_deductions_amount?formatAmount(item.salary_deductions_amount):"—"} · Extra {item.additional_deductions_amount?formatAmount(item.additional_deductions_amount):"—"}</span></td>
                  <td><strong>{item.net_amount?formatAmount(item.net_amount):"—"}</strong></td>
                  <td><details className="payroll-adjustment-details">
                    <summary>{item.adjustments.length} record{item.adjustments.length===1?"":"s"}</summary>
                    {item.adjustments.length===0?<p>No advance recovery or deduction recorded.</p>:item.adjustments.map(adjustment=><div className="payroll-adjustment-item" key={adjustment.id}>
                      <span><strong>{adjustment.adjustment_type==="advance_recovery"?"Advance recovery":"Deduction"}</strong>
                        <small>{adjustment.description} · {formatAmount(adjustment.amount)}</small></span>
                      {item.can_process&&<span className="payroll-adjustment-actions">
                        <button type="button" className="text-button" onClick={()=>editAdjustment(adjustment)}>Edit</button>
                        <button type="button" className="text-button danger" disabled={busy} onClick={()=>void voidAdjustment(adjustment)}>Remove</button>
                      </span>}
                    </div>)}
                  </details></td>
                  <td>{item.can_process?<span className="hr-status approved">Eligible</span>
                    :item.already_processed?<span className="hr-status locked">Processed</span>
                    :<span className="payroll-batch-reason">{item.reason??"Not eligible"}</span>}</td>
                </tr>)}</tbody>
              </table></div>
              {visibleBatchItems.length===0&&<EmptyState title="No matching employees">Try changing the search or filters.</EmptyState>}
              <div className="payroll-batch-pagination">
                <span>Showing {filteredBatchItems.length?((batchPage-1)*batchPageSize+1):0}–{Math.min(batchPage*batchPageSize,filteredBatchItems.length)} of {filteredBatchItems.length}</span>
                <div className="payroll-actions-inline">
                  <button type="button" className="secondary-button" disabled={batchPage<=1} onClick={()=>setBatchPage(page=>page-1)}>Previous</button>
                  <span>Page {Math.min(batchPage,batchPageCount)} of {batchPageCount}</span>
                  <button type="button" className="secondary-button" disabled={batchPage>=batchPageCount} onClick={()=>setBatchPage(page=>page+1)}>Next</button>
                </div>
              </div>
            </>}
          </section>}
          {adjustmentForm&&editable&&<section className="panel payroll-adjustment-form-panel">
            <div className="section-heading"><div><h3>{editingAdjustmentId?"Edit adjustment":"Record an advance or deduction"}</h3>
              <p>Amounts are encrypted and apply only to this employee in this payroll run.</p></div></div>
            <form className="hr-form-grid" onSubmit={event=>void saveAdjustment(event)}>
              <label>Employee<select required value={adjustmentForm.employee_id} disabled={Boolean(editingAdjustmentId)}
                onChange={event=>setAdjustmentForm({...adjustmentForm,employee_id:event.target.value})}>
                <option value="">Select employee</option>{(batchPreview?.items??[]).filter(item=>!item.already_processed).map(item=>
                  <option key={item.employee_id} value={item.employee_id}>{item.full_name} · {item.employee_code}</option>)}
              </select></label>
              <label>Adjustment type<select value={adjustmentForm.adjustment_type}
                onChange={event=>setAdjustmentForm({...adjustmentForm,adjustment_type:event.target.value as AdjustmentForm["adjustment_type"]})}>
                <option value="deduction">Other deduction</option><option value="advance_recovery">Advance recovery</option>
              </select></label>
              <label>Amount (₹)<input required inputMode="decimal" value={adjustmentForm.amount}
                onChange={event=>setAdjustmentForm({...adjustmentForm,amount:event.target.value})} /></label>
              <label>Description<input required maxLength={240} value={adjustmentForm.description}
                onChange={event=>setAdjustmentForm({...adjustmentForm,description:event.target.value})} /></label>
              <div className="hr-form-actions"><button className="primary-button" disabled={busy||!adjustmentForm.employee_id}>
                {editingAdjustmentId?"Save adjustment":"Record adjustment"}
              </button><button type="button" className="secondary-button" onClick={()=>{setAdjustmentForm(null);setEditingAdjustmentId(null);}}>Cancel</button></div>
            </form>
          </section>}
          {showEntryForm && editable && <form className="hr-form-grid payroll-entry-form" onSubmit={(event) => void saveEntry(event)}>
            <label>Employee<input readOnly value={`${editing?.full_name??""} · ${editing?.employee_code??""}`} /></label>
            <label>Gross pay (₹)<input required inputMode="decimal" value={entryForm.gross_amount}
              onChange={(event) => setEntryForm({ ...entryForm, gross_amount: event.target.value })} /></label>
            <label>Deductions (₹)<input required inputMode="decimal" value={entryForm.deductions_amount}
              onChange={(event) => setEntryForm({ ...entryForm, deductions_amount: event.target.value })} /></label>
            <label className="hr-full-field">Private note<textarea rows={2} maxLength={500} value={entryForm.note} onChange={(event) => setEntryForm({ ...entryForm, note: event.target.value })} /></label>
            <p className="hr-form-hint hr-full-field">Pay values and private notes are encrypted. This edit changes the selected payroll entry only.</p>
            <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Save entry</button>
              <button type="button" className="secondary-button" onClick={() => { setShowEntryForm(false); setEditing(null); }}>Cancel</button></div>
          </form>}
          {detail.entries.length === 0 ? <EmptyState title="No payroll entries processed">Process eligible employees above to create payroll entries. Review them before submitting this run.</EmptyState> : <>
            <div className="payroll-entry-table-wrap"><table className="hr-table payroll-entry-table">
               <thead><tr><th>Employee</th>{attendanceMonth?.locked && <><th>Payable days</th><th>LOP days</th><th>OT hours</th></>}<th>Gross</th><th>Deductions</th><th>Net</th>{editable && <th>Action</th>}</tr></thead>
              <tbody>{detail.entries.map((entry) => <tr key={entry.id}>
                <td><strong>{entry.full_name}</strong><span>{entry.employee_code}{entry.department_name ? ` · ${entry.department_name}` : ""}</span></td>
                 {attendanceMonth?.locked && (() => {
                   const attendance = attendanceByEmployee.get(entry.employee_id);
                   return <><td>{attendance ? Number(attendance.payable_days).toFixed(2) : "—"}</td>
                     <td>{attendance ? Number(attendance.lop_days).toFixed(2) : "—"}</td>
                     <td>{attendance ? Number(attendance.overtime_hours).toFixed(2) : "—"}</td></>;
                 })()}
                <td>{formatAmount(entry.gross_amount)}</td><td>{formatAmount(entry.deductions_amount)}</td><td><strong>{formatAmount(entry.net_amount)}</strong></td>
                {editable && <td><button className="secondary-button compact-button" onClick={() => startEdit(entry)}>Edit</button></td>}
              </tr>)}</tbody>
            </table></div>
            <div className="payroll-mobile-list">{detail.entries.map((entry) => <article className="payroll-entry-card" key={entry.id}>
              <strong>{entry.full_name}</strong><small>{entry.employee_code}</small>
             {attendanceMonth?.locked && (() => {
               const attendance = attendanceByEmployee.get(entry.employee_id);
               return attendance ? <dl><div><dt>Payable days</dt><dd>{Number(attendance.payable_days).toFixed(2)}</dd></div><div><dt>LOP days</dt><dd>{Number(attendance.lop_days).toFixed(2)}</dd></div><div><dt>OT hours</dt><dd>{Number(attendance.overtime_hours).toFixed(2)}</dd></div></dl> : null;
             })()}
              <dl><div><dt>Gross</dt><dd>{formatAmount(entry.gross_amount)}</dd></div><div><dt>Deductions</dt><dd>{formatAmount(entry.deductions_amount)}</dd></div><div><dt>Net</dt><dd>{formatAmount(entry.net_amount)}</dd></div></dl>
              {editable && <button className="secondary-button compact-button" onClick={() => startEdit(entry)}>Edit entry</button>}
            </article>)}</div>
          </>}
          {editable && <div className="payroll-actions">
            <p>Process the selected employees and check every amount before submitting. Submitting freezes changes until review is complete.</p>
            <button className="primary-button" disabled={busy || detail.entries.length === 0} onClick={() => void transition("submit")}>Submit for review</button>
          </div>}
          {detail.status === "pending_review" && (canReview
            ? <div className="payroll-review-box"><div>
                <h3>{detail.submitted_by === session.user?.id ? "Super Admin review" : "Independent review"}</h3>
                <p>{detail.submitted_by === session.user?.id
                  ? "Super Admin may review this submission. Your approval will be recorded under your account."
                  : "Review the payroll entries and totals before approving or requesting changes."}</p>
              </div>
              <label>Reviewer note<textarea rows={2} maxLength={500} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Required when requesting changes" /></label>
              <div className="payroll-actions-inline"><button className="secondary-button" disabled={busy || !reviewNote.trim()} onClick={() => void transition("review", "request_changes")}>Request changes</button>
                <button className="primary-button" disabled={busy} onClick={() => void transition("review", "approve")}>Approve run</button></div>
            </div>
            : <p className="payroll-form-hint">{detail.submitted_by === session.user?.id && !isSuperAdmin
              ? "The submitter cannot approve their own run. A Super Admin may use the audited override, or another reviewer can approve it."
              : "Your active role does not have permission to review this run."}</p>)}
          {detail.status === "approved" && <div className="payroll-review-box"><h3>Approved for locking</h3>
            <p>{canLock
              ? isSuperAdmin ? "As Super Admin, you can lock this approved run. The action will be audited."
                : "As the reviewer, lock this run to freeze its payroll inputs."
              : "Only the approving reviewer or a Super Admin can lock this run."}</p>
            {canLock && <button className="primary-button" disabled={busy} onClick={() => void transition("lock")}>Lock payroll run</button>}
          </div>}
          {detail.status === "locked" && <p className="success-banner">This payroll run is locked. Its entries can no longer be changed.</p>}
        </>}
      </section>
    </div>
  </>;
}
