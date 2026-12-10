import { useEffect, useState, type FormEvent } from "react";
import { Archive, CirclePlus, RotateCcw, Save, Settings2, WalletCards, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { Link } from "wouter";
import { StatutoryContributionsPanel } from "./statutory-contributions";
import { PayrollAdditionalMastersPanel } from "./payroll-additional-masters";

type PayGroup={id:string;code:string;name:string;description:string|null;currency_code:string;pay_frequency:"monthly"|"weekly"|"biweekly"|"semi_monthly";archived_at:string|null};
type PayComponent={id:string;code:string;name:string;description:string|null;component_type:"earning"|"deduction"|"employer_contribution";calculation_basis:"manual"|"fixed_amount"|"percent_of_gross"|"formula";taxable:boolean|null;pf_wage:boolean|null;esi_wage:boolean|null;archived_at:string|null};
type GroupForm={code:string;name:string;description:string;currency_code:string;pay_frequency:PayGroup["pay_frequency"]};
type ComponentForm={code:string;name:string;description:string;component_type:PayComponent["component_type"];calculation_basis:PayComponent["calculation_basis"];taxable:boolean|null;pf_wage:boolean|null;esi_wage:boolean|null};
const emptyGroup:GroupForm={code:"",name:"",description:"",currency_code:"INR",pay_frequency:"monthly"};
const emptyComponent:ComponentForm={code:"",name:"",description:"",component_type:"earning",calculation_basis:"manual",taxable:null,pf_wage:null,esi_wage:null};
const frequencyLabel:Record<PayGroup["pay_frequency"],string>={monthly:"Monthly",weekly:"Weekly",biweekly:"Every two weeks",semi_monthly:"Twice monthly"};
const componentLabel:Record<PayComponent["component_type"],string>={earning:"Earning",deduction:"Deduction",employer_contribution:"Employer contribution"};
const basisLabel:Record<PayComponent["calculation_basis"],string>={manual:"Manual entry",fixed_amount:"Fixed amount",percent_of_gross:"Percentage of gross",formula:"Formula (configured on template)"};
const flagLabel=(value:boolean|null)=>value===null?"Not configured":value?"Yes":"No";
const formFlag=(value:string):boolean|null=>value==="yes"?true:value==="no"?false:null;

export function PayrollSetupPage(){
  const [tab,setTab]=useState<"groups"|"components"|"contributions"|"additional">("groups");
  const [groups,setGroups]=useState<PayGroup[]>([]);
  const [components,setComponents]=useState<PayComponent[]>([]);
  const [groupForm,setGroupForm]=useState<GroupForm>(emptyGroup);
  const [componentForm,setComponentForm]=useState<ComponentForm>(emptyComponent);
  const [editing,setEditing]=useState("");
  const [showForm,setShowForm]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notEnabled,setNotEnabled]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const load=async()=>{
    setLoading(true);setError("");setNotEnabled(false);
    try{
      const [groupList,componentList]=await Promise.all([
        api<{items:PayGroup[]}>("/hrms/payroll/setup/pay-groups"),
        api<{items:PayComponent[]}>("/hrms/payroll/setup/components"),
      ]);
      setGroups(groupList.items);setComponents(componentList.items);
    }catch(problem){
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load payroll setup.");
    }finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[]);

  const beginGroup=(group?:PayGroup)=>{
    setEditing(group?.id||"");
    setGroupForm(group?{
      code:group.code,name:group.name,description:group.description||"",
      currency_code:group.currency_code,pay_frequency:group.pay_frequency,
    }:emptyGroup);
    setShowForm(true);setError("");setNotice("");
  };
  const beginComponent=(component?:PayComponent)=>{
    setEditing(component?.id||"");
    setComponentForm(component?{
      code:component.code,name:component.name,description:component.description||"",
      component_type:component.component_type,calculation_basis:component.calculation_basis,
      taxable:component.taxable??null,pf_wage:component.pf_wage??null,esi_wage:component.esi_wage??null,
    }:emptyComponent);
    setShowForm(true);setError("");setNotice("");
  };

  const saveGroup=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    const {code,...updates}=groupForm;
    const path=editing?`/hrms/payroll/setup/pay-groups/${editing}`:"/hrms/payroll/setup/pay-groups";
    try{
      await api(path,{method:editing?"PATCH":"POST",body:JSON.stringify(editing?{
        name:updates.name,description:updates.description.trim()||null,
        currency_code:updates.currency_code.trim().toUpperCase(),pay_frequency:updates.pay_frequency,
      }:{...groupForm,code:code.trim().toLowerCase(),name:updates.name.trim(),
        description:updates.description.trim()||null,currency_code:updates.currency_code.trim().toUpperCase()})});
      setShowForm(false);setEditing("");setNotice(editing?"Pay group updated.":"Pay group created.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save the pay group.");}
    finally{setBusy(false);}
  };

  const saveComponent=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    const {code,...updates}=componentForm;
    const path=editing?`/hrms/payroll/setup/components/${editing}`:"/hrms/payroll/setup/components";
    try{
      await api(path,{method:editing?"PATCH":"POST",body:JSON.stringify(editing?{
        name:updates.name,description:updates.description.trim()||null,
        component_type:updates.component_type,calculation_basis:updates.calculation_basis,
        taxable:updates.taxable,pf_wage:updates.pf_wage,esi_wage:updates.esi_wage,
      }:{...componentForm,code:code.trim().toLowerCase(),name:updates.name.trim(),
        description:updates.description.trim()||null})});
      setShowForm(false);setEditing("");setNotice(editing?"Pay component updated.":"Pay component created.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save the pay component.");}
    finally{setBusy(false);}
  };

  const toggleArchived=async(kind:"pay-groups"|"components",item:PayGroup|PayComponent)=>{
    setBusy(true);setError("");setNotice("");
    try{
      const action=item.archived_at?"restore":"archive";
      await api(`/hrms/payroll/setup/${kind}/${item.id}/${action}`,{method:"POST"});
      setNotice(item.archived_at?"Configuration restored.":"Configuration archived.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update the payroll configuration.");}
    finally{setBusy(false);}
  };

  return <div className="hrms-page">
    <PageHeading title="Payroll setup" description="Configure pay groups, components, statutory settings, and salary templates." action={<div className="salary-page-actions"><Link className="secondary-button" href="/payroll/salary-structures">Salary structures</Link><Link className="secondary-button" href="/payroll">Back to payroll</Link></div>}/>
    {error&&<div className="hr-alert error" role="alert">{error}</div>}
    {notice&&<div className="hr-alert success" role="status">{notice}</div>}
    {notEnabled?<section className="panel"><EmptyState title="Payroll is not enabled">Pay setup is part of the Payroll module, which also requires Core HRMS and Attendance.</EmptyState></section>:
    <section className="panel payroll-setup-panel">
      <div className="warning-banner payroll-scope-note">These are employer-defined payroll labels and settings. Employee pay is calculated from CTC, assigned salary structures, locked attendance, and explicit run adjustments; statutory obligations and filings are not calculated here.</div>
      <div className="policy-tabs payroll-setup-tabs" role="tablist" aria-label="Payroll setup">
        <button role="tab" aria-selected={tab==="groups"} className={tab==="groups"?"active":""} onClick={()=>{setTab("groups");setShowForm(false);setEditing("");}}><WalletCards size={14}/>Pay groups <span>{groups.length}</span></button>
        <button role="tab" aria-selected={tab==="components"} className={tab==="components"?"active":""} onClick={()=>{setTab("components");setShowForm(false);setEditing("");}}><Settings2 size={14}/>Pay components <span>{components.length}</span></button>
        <button role="tab" aria-selected={tab==="contributions"} className={tab==="contributions"?"active":""} onClick={()=>{setTab("contributions");setShowForm(false);setEditing("");}}>PF and ESI</button>
        <button role="tab" aria-selected={tab==="additional"} className={tab==="additional"?"active":""} onClick={()=>{setTab("additional");setShowForm(false);setEditing("");}}>More masters</button>
      </div>
      {tab==="groups"?<div className="payroll-setup-section">
        <div className="payroll-setup-heading"><div><h2>Pay groups</h2><p>Group employees by currency and expected pay frequency.</p></div><button className="primary-button" disabled={busy} onClick={()=>beginGroup()}><CirclePlus size={15}/>Add pay group</button></div>
        {showForm&&<form className="hr-form-grid payroll-setup-form" onSubmit={event=>void saveGroup(event)}>
          <label>Code<input required minLength={2} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{1,39}" disabled={Boolean(editing)} value={groupForm.code} onChange={event=>setGroupForm({...groupForm,code:event.target.value})}/></label>
          <label>Name<input required minLength={2} maxLength={100} value={groupForm.name} onChange={event=>setGroupForm({...groupForm,name:event.target.value})}/></label>
          <label>Currency code<input required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" value={groupForm.currency_code} onChange={event=>setGroupForm({...groupForm,currency_code:event.target.value.toUpperCase()})}/></label>
          <label>Pay frequency<select value={groupForm.pay_frequency} onChange={event=>setGroupForm({...groupForm,pay_frequency:event.target.value as PayGroup["pay_frequency"]})}>{Object.entries(frequencyLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label className="hr-full-field">Description<textarea rows={2} maxLength={500} value={groupForm.description} onChange={event=>setGroupForm({...groupForm,description:event.target.value})}/></label>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Save size={14}/>{busy?"Saving…":editing?"Save changes":"Create pay group"}</button><button type="button" className="secondary-button" onClick={()=>{setShowForm(false);setEditing("");}}>Cancel</button><button type="button" className="icon-button" aria-label="Close form" onClick={()=>{setShowForm(false);setEditing("");}}><X size={15}/></button></div>
        </form>}
        {loading?<LoadingState label="Loading pay groups…"/>:groups.length===0?<EmptyState title="No pay groups configured">Add a pay group when your payroll setup is ready. No pay groups are prefilled.</EmptyState>:
          <div className="payroll-setup-list">{groups.map(group=><article key={group.id} className={`payroll-setup-card ${group.archived_at?"archived":""}`}>
            <div><div className="payroll-setup-card-title"><strong>{group.name}</strong><code>{group.code}</code>{group.archived_at&&<span className="hr-status cancelled">Archived</span>}</div>
              <p>{group.currency_code} · {frequencyLabel[group.pay_frequency]}{group.description?` · ${group.description}`:""}</p></div>
            <div className="payroll-setup-actions"><button className="secondary-button" disabled={busy||Boolean(group.archived_at)} onClick={()=>beginGroup(group)}>Edit</button><button className="icon-button" aria-label={`${group.archived_at?"Restore":"Archive"} ${group.name}`} disabled={busy} onClick={()=>void toggleArchived("pay-groups",group)}>{group.archived_at?<RotateCcw size={14}/>:<Archive size={14}/>}</button></div>
          </article>)}</div>}
      </div>:tab==="components"?<div className="payroll-setup-section">
        <div className="payroll-setup-heading"><div><h2>Pay components</h2><p>Define the earning, deduction, and employer-contribution labels used by your organization.</p></div><button className="primary-button" disabled={busy} onClick={()=>beginComponent()}><CirclePlus size={15}/>Add component</button></div>
        {showForm&&<form className="hr-form-grid payroll-setup-form" onSubmit={event=>void saveComponent(event)}>
          <label>Code<input required minLength={2} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{1,39}" disabled={Boolean(editing)} value={componentForm.code} onChange={event=>setComponentForm({...componentForm,code:event.target.value})}/></label>
          <label>Name<input required minLength={2} maxLength={100} value={componentForm.name} onChange={event=>setComponentForm({...componentForm,name:event.target.value})}/></label>
          <label>Component type<select value={componentForm.component_type} onChange={event=>setComponentForm({...componentForm,component_type:event.target.value as PayComponent["component_type"]})}>{Object.entries(componentLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>Calculation basis<select value={componentForm.calculation_basis} onChange={event=>setComponentForm({...componentForm,calculation_basis:event.target.value as PayComponent["calculation_basis"]})}>{Object.entries(basisLabel).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label>Taxable?<select value={componentForm.taxable===null?"unset":componentForm.taxable?"yes":"no"} onChange={event=>setComponentForm({...componentForm,taxable:formFlag(event.target.value)})}><option value="unset">Not configured</option><option value="yes">Yes</option><option value="no">No</option></select></label>
          <label>Part of PF wage?<select value={componentForm.pf_wage===null?"unset":componentForm.pf_wage?"yes":"no"} onChange={event=>setComponentForm({...componentForm,pf_wage:formFlag(event.target.value)})}><option value="unset">Not configured</option><option value="yes">Yes</option><option value="no">No</option></select></label>
          <label>Part of ESI wage?<select value={componentForm.esi_wage===null?"unset":componentForm.esi_wage?"yes":"no"} onChange={event=>setComponentForm({...componentForm,esi_wage:formFlag(event.target.value)})}><option value="unset">Not configured</option><option value="yes">Yes</option><option value="no">No</option></select></label>
          <label className="hr-full-field">Description<textarea rows={2} maxLength={500} value={componentForm.description} onChange={event=>setComponentForm({...componentForm,description:event.target.value})}/></label>
          <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Save size={14}/>{busy?"Saving…":editing?"Save changes":"Create component"}</button><button type="button" className="secondary-button" onClick={()=>{setShowForm(false);setEditing("");}}>Cancel</button><button type="button" className="icon-button" aria-label="Close form" onClick={()=>{setShowForm(false);setEditing("");}}><X size={15}/></button></div>
        </form>}
        {loading?<LoadingState label="Loading pay components…"/>:components.length===0?<EmptyState title="No pay components configured">Add only the components your organization uses. No statutory or sample items are prefilled.</EmptyState>:
          <div className="payroll-setup-list">{components.map(component=><article key={component.id} className={`payroll-setup-card ${component.archived_at?"archived":""}`}>
            <div><div className="payroll-setup-card-title"><strong>{component.name}</strong><code>{component.code}</code>{component.archived_at&&<span className="hr-status cancelled">Archived</span>}</div>
              <p>{componentLabel[component.component_type]} · {basisLabel[component.calculation_basis]} · Taxable: {flagLabel(component.taxable)} · PF wage: {flagLabel(component.pf_wage)} · ESI wage: {flagLabel(component.esi_wage)}{component.description?` · ${component.description}`:""}</p></div>
            <div className="payroll-setup-actions"><button className="secondary-button" disabled={busy||Boolean(component.archived_at)} onClick={()=>beginComponent(component)}>Edit</button><button className="icon-button" aria-label={`${component.archived_at?"Restore":"Archive"} ${component.name}`} disabled={busy} onClick={()=>void toggleArchived("components",component)}>{component.archived_at?<RotateCcw size={14}/>:<Archive size={14}/>}</button></div>
          </article>)}</div>}
      </div>:tab==="contributions"?<StatutoryContributionsPanel/>:<PayrollAdditionalMastersPanel/>}
    </section>}
  </div>;
}
