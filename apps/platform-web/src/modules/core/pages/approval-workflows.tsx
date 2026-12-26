import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, CircleAlert, Play, Plus, X } from "lucide-react";
import { api } from "../../../lib/api";
import { LoadingState } from "../../../components/ui";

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
type Draft=Omit<Workflow,"id"|"updated_at">;
const blankStep=(step:number):Step=>({step,approver_type:"reporting_manager",approver_reference:"",condition_field:"always",condition_operator:"gte",condition_value:""});
const blankDraft=():Draft=>({code:"",name:"",module_code:"leave",description:"",steps:[blankStep(1)],escalation_after_days:2,allow_delegation:false,auto_approve_when_no_match:false,status:"draft"});
const moduleLabels:Record<ModuleCode,string>={leave:"Leave requests",attendance:"Missed punches",on_duty:"On-duty requests",reimbursement:"Claims",loan:"Loan requests",resignation:"HR process",transfer:"Transfer requests",payroll:"Payroll run"};
const approverLabels:Record<string,string>={reporting_manager:"Reporting manager",skip_level:"Skip-level manager",hr_business_partner:"HR business partner",department_head:"Department head",role:"Role",user:"Specific user"};
const escalationOptions=["1 day","2 days","3 days","5 days","7 days","14 days"];
const asDraft=(item:Workflow):Draft=>({
  code:item.code,name:item.name,module_code:item.module_code,description:item.description??"",
  steps:Array.isArray(item.steps)?item.steps.map(step=>({...step,approver_reference:step.approver_reference??"",condition_operator:step.condition_operator??"gte",condition_value:step.condition_value??""})):[],
  escalation_after_days:item.escalation_after_days,allow_delegation:item.allow_delegation,
  auto_approve_when_no_match:item.auto_approve_when_no_match,status:item.status,
});

export function ApprovalWorkflowsPage({embedded=false}:{embedded?:boolean}){
  const [items,setItems]=useState<Workflow[]>([]);
  const [selected,setSelected]=useState<string|null>(null);
  const [draft,setDraft]=useState<Draft>(blankDraft());
  const [editing,setEditing]=useState<string|null>(null);
  const [activeStep,setActiveStep]=useState<number>(0);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [formMode,setFormMode]=useState<"view"|"new"|"edit">("view");

  const load=useCallback(async()=>{
    setLoading(true);setError("");
    try{const result=await api<{items:Workflow[]}>("/hrms/approval-workflows");setItems(result.items);if(!selected&&result.items.length)setSelected(result.items[0]!.id);}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not load approval workflows.");}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);

  const patchStep=(index:number,patch:Partial<Step>)=>setDraft(current=>({...current,steps:current.steps.map((step,i)=>i===index?{...step,...patch}:step)}));

  const startNew=()=>{setEditing(null);setFormMode("new");setDraft(blankDraft());setActiveStep(0);setError("");setNotice("");};
  const startEdit=(item:Workflow)=>{setEditing(item.id);setFormMode("edit");setDraft(asDraft(item));setActiveStep(0);setError("");setNotice("");};
  const selectWorkflow=(item:Workflow)=>{setSelected(item.id);setFormMode("view");setActiveStep(0);setError("");setNotice("");};

  const save=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      const result=await api<Workflow>(editing?`/hrms/approval-workflows/${editing}`:"/hrms/approval-workflows",{
        method:editing?"PATCH":"POST",body:JSON.stringify({...draft,description:draft.description||null,escalation_after_days:draft.escalation_after_days||null,
          steps:draft.steps.map(step=>({...step,approver_reference:step.approver_reference||null,condition_operator:step.condition_field==="always"?null:step.condition_operator,
            condition_value:step.condition_field==="always"?null:step.condition_value}))}),
      });
      setNotice(`${result.name} saved.`);setSelected(result.id);setFormMode("view");await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save this workflow.");}
    finally{setBusy(false);}
  };

  const current=items.find(item=>item.id===selected);
  const display=formMode==="view"?current?asDraft(current):null:draft;
  const displayName=formMode==="view"?(current?.name??""):(draft.name||"New workflow");
  const displayDesc=formMode==="view"?(current?`Runs when an employee applies for ${moduleLabels[current.module_code]?.toLowerCase()??"request"}`:(draft.description||"")):(draft.description||`Runs when an employee applies for ${moduleLabels[draft.module_code]?.toLowerCase()??"request"}`);
  const displayStatus=formMode==="view"?(current?.status??"draft"):draft.status;
  const displaySteps=display?.steps??[];
  const stepData=displaySteps[activeStep];

  const conditionText=(step:Step)=>{
    if(step.condition_field==="always")return null;
    const field=step.condition_field==="days"?"more than":"is";
    return `If ${step.condition_field} ${field} ${step.condition_value} ${step.condition_field==="days"?"days":""}`;
  };

  return <div className="wf-root">
    {/* Left sidebar: workflow list */}
    <aside className="wf-sidebar">
      <div className="wf-sidebar-head">
        <h2>Workflows</h2>
        <button className="wf-btn-new" onClick={startNew}><Plus size={13}/>New workflow</button>
      </div>
      {loading&&!items.length?<LoadingState label="Loading…"/>:items.map(item=><button key={item.id} className={`wf-sidebar-item${selected===item.id?" is-active":""}`} onClick={()=>selectWorkflow(item)}>
        <strong>{item.name}</strong>
        <small>{moduleLabels[item.module_code]??item.module_code} · {item.steps.length} step{item.steps.length!==1?"s":""} · {item.status.charAt(0).toUpperCase()+item.status.slice(1)}</small>
      </button>)}
    </aside>

    {/* Center: flow diagram */}
    <main className="wf-main">
      {error&&<p className="wf-error">{error}</p>}
      {notice&&<p className="wf-notice">{notice}</p>}
      {display?<form onSubmit={event=>void save(event)}>
        <header className="wf-flow-head">
          <div>
            {formMode!=="view"?<input className="wf-name-input" required maxLength={160} value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))} placeholder="Workflow name"/>:<h2>{displayName}</h2>}
            <p>{displayDesc}</p>
          </div>
          <span className={`wf-status is-${displayStatus}`}>{displayStatus.charAt(0).toUpperCase()+displayStatus.slice(1)}</span>
        </header>

        {formMode!=="view"&&<div className="wf-form-row">
          <label><span>Code</span><input required maxLength={40} value={draft.code} onChange={e=>setDraft(d=>({...d,code:e.target.value.toUpperCase()}))}/></label>
          <label><span>Request type</span><select value={draft.module_code} onChange={e=>setDraft(d=>({...d,module_code:e.target.value as ModuleCode}))}>{Object.entries(moduleLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
          <label><span>Status</span><select value={draft.status} onChange={e=>setDraft(d=>({...d,status:e.target.value as Draft["status"]}))}><option value="draft">Draft</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        </div>}

        <div className="wf-flow">
          {/* Trigger */}
          <div className="wf-node is-trigger"><span className="wf-node-icon is-blue"><Play size={14}/></span><div><strong>Trigger</strong><small>Employee applies for {moduleLabels[display.module_code]?.toLowerCase()??"request"} · all locations and departments</small></div></div>
          <div className="wf-connector"/>

          {/* Steps */}
          {displaySteps.map((step,index)=><div key={index}>
            {step.condition_field!=="always"&&<><div className="wf-node is-condition"><span className="wf-node-icon is-amber"><CircleAlert size={14}/></span><div><strong>Condition</strong><small>{conditionText(step)||"Custom condition"}{index<displaySteps.length-1?`, add step ${index+2}`:""}</small></div></div><div className="wf-connector"/></>}
            <button type="button" className={`wf-node is-step${activeStep===index?" is-selected":""}`} onClick={()=>setActiveStep(index)}>
              <span className="wf-node-icon is-navy">{step.step}</span>
              <div><strong>{approverLabels[step.approver_type]??step.approver_type} approves</strong><small>{step.approver_reference?`${approverLabels[step.approver_type]} · ${step.approver_reference}`:`Any one of the ${approverLabels[step.approver_type]?.toLowerCase()??"approver"} group`}</small></div>
            </button>
            <div className="wf-connector"/>
          </div>)}

          {/* Done */}
          <div className="wf-node is-done"><span className="wf-node-icon is-green"><CheckCircle2 size={14}/></span><div><strong>Done</strong><small>Update balance, calendar and muster. Notify employee.</small></div></div>

          {/* Add step */}
          {formMode!=="view"&&<><div className="wf-connector"/><button type="button" className="wf-add-step" disabled={displaySteps.length>=8} onClick={()=>setDraft(d=>({...d,steps:[...d.steps,blankStep(d.steps.length+1)]}))}><Plus size={13}/>Add step</button></>}
        </div>

        {/* Footer note + actions */}
        {formMode!=="view"&&<div className="wf-flow-foot">
          <p className="wf-requester-note">Requester can never approve their own request.</p>
          <div className="wf-flow-actions">
            <button type="button" className="wf-btn-outline" onClick={()=>{setFormMode("view");setDraft(blankDraft());}}>Cancel</button>
            <button type="submit" className="wf-btn-filled" disabled={busy}>{busy?"Saving…":"Save workflow"}</button>
          </div>
        </div>}
        {formMode==="view"&&<div className="wf-flow-foot">
          <p className="wf-requester-note">Requester can never approve their own request.</p>
          <div className="wf-flow-actions">
            <button type="button" className="wf-btn-outline" onClick={()=>current&&startEdit(current)}>Edit</button>
          </div>
        </div>}
      </form>:!loading&&<div className="wf-empty"><p>Select a workflow or create a new one.</p></div>}
    </main>

    {/* Right sidebar: step settings */}
    {display&&stepData&&<aside className="wf-settings">
      <h3>Step {activeStep+1} settings</h3>
      <label><span>Approver type</span><select value={stepData.approver_type} disabled={formMode==="view"} onChange={e=>patchStep(activeStep,{approver_type:e.target.value as Step["approver_type"]})}>
        {Object.entries(approverLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}
      </select></label>
      {["role","user"].includes(stepData.approver_type)&&<label><span>{stepData.approver_type==="role"?"Role reference":"User reference"}</span><input maxLength={160} disabled={formMode==="view"} value={stepData.approver_reference} onChange={e=>patchStep(activeStep,{approver_reference:e.target.value})}/></label>}
      <label><span>Applies to</span><select disabled={formMode==="view"} value={stepData.condition_field} onChange={e=>patchStep(activeStep,{condition_field:e.target.value as Step["condition_field"]})}>
        <option value="always">All employees</option><option value="days">By request days</option><option value="amount">By amount</option><option value="grade">By employee grade</option>
      </select></label>
      <label><span>Escalate after</span><select disabled={formMode==="view"} value={display.escalation_after_days?`${display.escalation_after_days} day${display.escalation_after_days!==1?"s":""}`:""} onChange={e=>{const v=parseInt(e.target.value);setDraft(d=>({...d,escalation_after_days:isNaN(v)?null:v}));}}>
        <option value="">No escalation</option>{escalationOptions.map(opt=><option key={opt} value={opt}>{opt}</option>)}
      </select></label>
      <div className="wf-toggles">
        <label className="wf-toggle-row"><span>Remind approver every day</span><span className={`wf-toggle${display.escalation_after_days?" is-on":""}`}><input type="checkbox" disabled={formMode==="view"} checked={Boolean(display.escalation_after_days)} onChange={e=>setDraft(d=>({...d,escalation_after_days:e.target.checked?2:null}))}/><i/></span></label>
        <label className="wf-toggle-row"><span>Auto-approve if no reply</span><span className={`wf-toggle${display.auto_approve_when_no_match?" is-on":""}`}><input type="checkbox" disabled={formMode==="view"} checked={display.auto_approve_when_no_match} onChange={e=>setDraft(d=>({...d,auto_approve_when_no_match:e.target.checked}))}/><i/></span></label>
        <label className="wf-toggle-row"><span>Approver on leave: use delegate</span><span className={`wf-toggle${display.allow_delegation?" is-on":""}`}><input type="checkbox" disabled={formMode==="view"} checked={display.allow_delegation} onChange={e=>setDraft(d=>({...d,allow_delegation:e.target.checked}))}/><i/></span></label>
      </div>
      {formMode!=="view"&&displaySteps.length>1&&<button type="button" className="wf-remove-step" onClick={()=>{setDraft(d=>({...d,steps:d.steps.filter((_,i)=>i!==activeStep).map((s,i)=>({...s,step:i+1}))}));setActiveStep(Math.max(0,activeStep-1));}}><X size={12}/>Remove this step</button>}
    </aside>}
  </div>;
}
