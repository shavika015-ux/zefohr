import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CirclePlus, History, Pencil, PowerOff, Plus, RefreshCw, X } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type ModuleCode="leave"|"attendance"|"on_duty"|"reimbursement"|"loan"|"resignation"|"transfer"|"payroll";
type Step={
  step:number;approver_type:"reporting_manager"|"skip_level"|"hr_business_partner"|"department_head"|"role"|"user";
  approver_reference:string;condition_field:"always"|"days"|"amount"|"grade";
  condition_operator:"gt"|"gte"|"eq"|"lte"|"lt";condition_value:string;
};
type Workflow={
  id:string;code:string;name:string;module_code:ModuleCode;description:string|null;steps:Step[];
  escalation_after_days:number|null;allow_delegation:boolean;auto_approve_when_no_match:boolean;status:"draft"|"active"|"inactive";
  updated_at:string;
};
type Audit={id:string;action:string;changed_fields:string[];actor_user_id:string;created_at:string};
type Draft=Omit<Workflow,"id"|"updated_at">;
const blankStep=(step:number):Step=>({step,approver_type:"reporting_manager",approver_reference:"",condition_field:"always",condition_operator:"gte",condition_value:""});
const blankDraft=():Draft=>({code:"",name:"",module_code:"leave",description:"",steps:[blankStep(1)],escalation_after_days:null,allow_delegation:false,auto_approve_when_no_match:false,status:"draft"});
const modules:Array<{value:ModuleCode;label:string}>=[
  {value:"leave",label:"Leave"},{value:"attendance",label:"Attendance correction"},{value:"on_duty",label:"On-duty"},
  {value:"reimbursement",label:"Reimbursement"},{value:"loan",label:"Loan"},{value:"resignation",label:"Resignation"},
  {value:"transfer",label:"Transfer"},{value:"payroll",label:"Payroll"},
];
const approvers=[
  ["reporting_manager","Reporting manager"],["skip_level","Skip-level manager"],["hr_business_partner","HR business partner"],
  ["department_head","Department head"],["role","Role"],["user","Specific user"],
] as const;
const conditions=[["always","Always"],["days","Request days"],["amount","Amount"],["grade","Employee grade"]] as const;
const operators=[["gt",">"],["gte","≥"],["eq","="],["lte","≤"],["lt","<"]] as const;
const asDraft=(item:Workflow):Draft=>({
  code:item.code,name:item.name,module_code:item.module_code,description:item.description??"",
  steps:Array.isArray(item.steps)?item.steps.map(step=>({...step,approver_reference:step.approver_reference??"",condition_operator:step.condition_operator??"gte",condition_value:step.condition_value??""})):[],
  escalation_after_days:item.escalation_after_days,allow_delegation:item.allow_delegation,
  auto_approve_when_no_match:item.auto_approve_when_no_match,status:item.status,
});

export function ApprovalWorkflowsPage(){
  const [items,setItems]=useState<Workflow[]>([]);
  const [draft,setDraft]=useState<Draft>(blankDraft());
  const [editing,setEditing]=useState<string|null>(null);
  const [formOpen,setFormOpen]=useState(false);
  const [historyFor,setHistoryFor]=useState<string|null>(null);
  const [audit,setAudit]=useState<Audit[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [auditBusy,setAuditBusy]=useState(false);
  const load=useCallback(async()=>{
    setLoading(true);setError("");
    try{const result=await api<{items:Workflow[]}>("/hrms/approval-workflows");setItems(result.items);}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not load approval workflows.");}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);
  const patchStep=(index:number,patch:Partial<Step>)=>setDraft(current=>({...current,steps:current.steps.map((step,i)=>i===index?{...step,...patch}:step)}));
  const startNew=()=>{setEditing(null);setFormOpen(true);setDraft(blankDraft());setError("");setNotice("");};
  const startEdit=(item:Workflow)=>{setEditing(item.id);setFormOpen(true);setDraft(asDraft(item));setError("");setNotice("");};
  const save=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      const result=await api<Workflow>(editing?`/hrms/approval-workflows/${editing}`:"/hrms/approval-workflows",{
        method:editing?"PATCH":"POST",body:JSON.stringify({...draft,description:draft.description||null,escalation_after_days:draft.escalation_after_days||null,
          steps:draft.steps.map(step=>({...step,approver_reference:step.approver_reference||null,condition_operator:step.condition_field==="always"?null:step.condition_operator,
            condition_value:step.condition_field==="always"?null:step.condition_value}))}),
      });
      setNotice(`${result.name} ${editing?"updated":"created"}. It is saved as configuration only and does not change live approvals.`);
      setEditing(result.id);await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save this workflow.");}
    finally{setBusy(false);}
  };
  const deactivate=async(item:Workflow)=>{
    if(!window.confirm(`Deactivate "${item.name}"? Current approval behavior will not change.`))return;
    setBusy(true);setError("");
    try{await api(`/hrms/approval-workflows/${item.id}/deactivate`,{method:"POST",body:"{}"});setNotice(`${item.name} deactivated.`);await load();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not deactivate this workflow.");}
    finally{setBusy(false);}
  };
  const toggleHistory=async(item:Workflow)=>{
    if(historyFor===item.id){setHistoryFor(null);setAudit([]);return;}
    setHistoryFor(item.id);setAuditBusy(true);setError("");
    try{const result=await api<{items:Audit[]}>(`/hrms/approval-workflows/${item.id}/audit`);setAudit(result.items);}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not load workflow history.");}
    finally{setAuditBusy(false);}
  };
  return <div className="mp-root">
    <PageHeading title="Approval workflows" description="Draft the approval levels and conditions for each request type. These settings are not connected to live approvals yet." action={<button className="primary-button" onClick={startNew}><CirclePlus size={15}/>New workflow</button>}/>
    <div className="warning-banner">Configuration only: current leave, attendance, payroll and other approval behavior remains unchanged until separately connected and approved.</div>
    {notice&&<p className="success-banner" role="status">{notice}</p>}{error&&<p className="error-banner" role="alert">{error}</p>}
    {(formOpen||(!loading&&items.length===0))&&<section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>{editing?"Edit workflow":"Create workflow"}</h2><p>Define the request type, sequential approvers, and optional routing conditions.</p></div>
        {items.length>0&&<button type="button" className="icon-button" aria-label="Close workflow form" onClick={()=>{setFormOpen(false);setEditing(null);setDraft(blankDraft());}}><X size={16}/></button>}
      </div>
      <form className="hr-form-grid" onSubmit={event=>void save(event)}>
        <label>Workflow code<input required maxLength={40} value={draft.code} onChange={event=>setDraft(current=>({...current,code:event.target.value.toUpperCase()}))}/></label>
        <label>Workflow name<input required maxLength={160} value={draft.name} onChange={event=>setDraft(current=>({...current,name:event.target.value}))}/></label>
        <label>Request type<select value={draft.module_code} onChange={event=>setDraft(current=>({...current,module_code:event.target.value as ModuleCode}))}>{modules.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>Status<select value={draft.status} onChange={event=>setDraft(current=>({...current,status:event.target.value as Draft["status"]}))}><option value="draft">Draft</option><option value="active">Active reference</option><option value="inactive">Inactive</option></select></label>
        <label className="employee-detail-span">Description<textarea maxLength={2000} rows={2} value={draft.description??""} onChange={event=>setDraft(current=>({...current,description:event.target.value}))}/></label>
        <div className="workflow-steps employee-detail-span">
          <div className="section-heading"><div><h3>Approval levels</h3><p>Steps run in order. Use Role or Specific user to name a target; the reference is descriptive only until integration.</p></div>
            <button type="button" className="secondary-button compact-button" disabled={draft.steps.length>=8} onClick={()=>setDraft(current=>({...current,steps:[...current.steps,blankStep(current.steps.length+1)]}))}><Plus size={13}/>Add level</button></div>
          {draft.steps.map((step,index)=><div className="workflow-step" key={index}>
            <strong className="workflow-step-number">Level {index+1}</strong>
            <label>Approver<select value={step.approver_type} onChange={event=>patchStep(index,{approver_type:event.target.value as Step["approver_type"]})}>{approvers.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
            {["role","user"].includes(step.approver_type)&&<label>{step.approver_type==="role"?"Role reference":"User reference"}<input required maxLength={160} value={step.approver_reference} onChange={event=>patchStep(index,{approver_reference:event.target.value})} placeholder={step.approver_type==="role"?"e.g. hr_admin":"e.g. user email or ID"}/></label>}
            <label>Apply when<select value={step.condition_field} onChange={event=>patchStep(index,{condition_field:event.target.value as Step["condition_field"]})}>{conditions.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
            {step.condition_field!=="always"&&<><label>Operator<select value={step.condition_operator} onChange={event=>patchStep(index,{condition_operator:event.target.value as Step["condition_operator"]})}>{operators.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>Value<input required maxLength={80} value={step.condition_value} onChange={event=>patchStep(index,{condition_value:event.target.value})}/></label></>}
            <button type="button" className="icon-button workflow-remove" aria-label={`Remove level ${index+1}`} disabled={draft.steps.length<=1} onClick={()=>setDraft(current=>({...current,steps:current.steps.filter((_,i)=>i!==index).map((item,i)=>({...item,step:i+1}))}))}><X size={14}/></button>
          </div>)}
        </div>
        <label>Escalate after days<input type="number" min="1" max="365" value={draft.escalation_after_days??""} onChange={event=>setDraft(current=>({...current,escalation_after_days:event.target.value?Number(event.target.value):null}))}/></label>
        <label className="workflow-check"><input type="checkbox" checked={draft.allow_delegation} onChange={event=>setDraft(current=>({...current,allow_delegation:event.target.checked}))}/>Allow delegated approvals</label>
        <label className="workflow-check"><input type="checkbox" checked={draft.auto_approve_when_no_match} onChange={event=>setDraft(current=>({...current,auto_approve_when_no_match:event.target.checked}))}/>Auto-approve when no condition matches</label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{busy?"Saving…":editing?"Save changes":"Create workflow"}</button><button type="button" className="secondary-button" disabled={busy} onClick={()=>{setFormOpen(false);setEditing(null);setDraft(blankDraft());}}>Cancel</button></div>
      </form>
    </section>}
    {loading&&!items.length?<LoadingState label="Loading approval workflow definitions…"/>:items.length===0?<section className="panel"><EmptyState title="No workflow definitions yet">Create a draft to document approvers and conditions. This will not alter current approval behavior.</EmptyState></section>:
      <div className="workflow-list">{items.map(item=><section className="panel workflow-card" key={item.id}>
        <div className="workflow-card-head"><div><span className={`hr-status ${item.status}`}>{item.status}</span><h2>{item.name}</h2><p>{modules.find(entry=>entry.value===item.module_code)?.label} · {item.code}</p>{item.description&&<p>{item.description}</p>}</div>
          <div className="mp-row-actions"><button className="secondary-button compact-button" disabled={busy} onClick={()=>startEdit(item)}><Pencil size={13}/>Edit</button><button className="secondary-button compact-button" disabled={busy||item.status==="inactive"} onClick={()=>void deactivate(item)}><PowerOff size={13}/>Deactivate</button><button className="secondary-button compact-button" disabled={auditBusy} onClick={()=>void toggleHistory(item)}><History size={13}/>{historyFor===item.id?"Hide history":"Audit"}</button></div>
        </div>
        <ol className="workflow-level-list">{item.steps.map(step=><li key={step.step}><strong>Level {step.step}</strong><span>{approvers.find(([value])=>value===step.approver_type)?.[1]??step.approver_type}{step.approver_reference?` · ${step.approver_reference}`:""}</span><small>{step.condition_field==="always"?"Always":`${step.condition_field} ${step.condition_operator??"gte"} ${step.condition_value??""}`}</small></li>)}</ol>
        <div className="workflow-card-foot"><span>{item.escalation_after_days?`Escalation after ${item.escalation_after_days} days`:"No escalation configured"}</span><span>{item.allow_delegation?"Delegation allowed":"No delegation"}</span></div>
        {historyFor===item.id&&<div className="salary-audit-panel"><h3>Change history</h3>{auditBusy?<LoadingState label="Loading audit history…"/>:audit.length?<div className="salary-audit-list">{audit.map(entry=><article key={entry.id}><div><strong>{entry.action}</strong><span>{new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short"}).format(new Date(entry.created_at))}</span></div><small>Changed fields: {entry.changed_fields.join(", ")||"—"}</small></article>)}</div>:<p>No workflow changes recorded yet.</p>}</div>}
      </section>)}</div>}
    <button type="button" className="secondary-button" disabled={loading} onClick={()=>void load()}><RefreshCw size={14}/>Refresh workflows</button>
  </div>;
}
