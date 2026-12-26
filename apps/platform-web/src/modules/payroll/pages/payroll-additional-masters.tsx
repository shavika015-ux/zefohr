import { useEffect, useState, type FormEvent } from "react";
import { Activity, CalendarDays, CirclePlus, ExternalLink, Pencil, Save, ShieldCheck, X } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { Link } from "wouter";

type MasterType="professional_tax"|"lwf"|"income_tax"|"gratuity"|"bonus"|"loan_advance"|"payment_mode"|"tax_declaration";
type Slab={id?:string;range_from:string;range_to:string|null;fixed_amount:string|null;rate_percent:string|null};
type Master={
  id:string;master_type:MasterType;code:string;name:string;description:string|null;state_code:string|null;regime:"old"|"new"|null;
  effective_from:string|null;effective_to:string|null;status:"draft"|"active"|"inactive";
  wage_ceiling:string|null;employee_rate:string|null;employer_rate:string|null;epf_rate:string|null;eps_rate:string|null;
  standard_deduction:string|null;minimum_service_years:string|null;calculation_months_divisor:string|null;
  maximum_amount:string|null;eligibility_wage_ceiling:string|null;minimum_bonus_rate:string|null;maximum_bonus_rate:string|null;
  annual_limit:string|null;requires_bank:boolean|null;contribution_months:number[]|null;slabs:Slab[];
};
type MasterForm=Omit<Master,"id">;
type PayGroup={id:string;code:string;name:string;archived_at:string|null};
type Period={
  id:string;pay_group_id:string;pay_group_code:string;pay_group_name:string;period_code:string;name:string;
  period_start:string;period_end:string;cutoff_date:string|null;status:"active"|"inactive";
};
type PeriodForm=Omit<Period,"id"|"pay_group_code"|"pay_group_name">;
type AuditEntry={id:string;action:string;actor_user_id:string;changed_fields:string[];before_value:unknown;after_value:unknown;created_at:string};
type MasterGroup="periods"|"statutory"|"loans"|"tax";

const groupOptions:Record<MasterGroup,{label:string;types:MasterType[]}> = {
  periods:{label:"Payroll calendar",types:[]},
  statutory:{label:"Statutory rules",types:["professional_tax","lwf","income_tax","gratuity","bonus"]},
  loans:{label:"Loans & payment",types:["loan_advance","payment_mode"]},
  tax:{label:"Tax sections",types:["tax_declaration"]},
};
const typeLabels:Record<MasterType,string>={
  professional_tax:"Professional Tax",lwf:"Labour Welfare Fund",income_tax:"Income tax",
  gratuity:"Gratuity",bonus:"Bonus",loan_advance:"Loan / advance types",
  payment_mode:"Payment modes",tax_declaration:"Tax declaration sections",
};
const blankSlab=():Slab=>({range_from:"",range_to:null,fixed_amount:null,rate_percent:null});
const blankMaster=(master_type:MasterType):MasterForm=>({
  master_type,code:"",name:"",description:null,state_code:null,regime:null,
  effective_from:null,effective_to:null,status:"draft",wage_ceiling:null,
  employee_rate:null,employer_rate:null,epf_rate:null,eps_rate:null,standard_deduction:null,
  minimum_service_years:null,calculation_months_divisor:null,maximum_amount:null,
  eligibility_wage_ceiling:null,minimum_bonus_rate:null,maximum_bonus_rate:null,annual_limit:null,
  requires_bank:null,contribution_months:null,slabs:[],
});
const blankPeriod=():PeriodForm=>({
  pay_group_id:"",period_code:"",name:"",period_start:"",period_end:"",cutoff_date:null,status:"active",
});
const dateOnly=(value:string|null|undefined)=>value?value.slice(0,10):"";
const dateLabel=(value:string|null|undefined)=>value?new Intl.DateTimeFormat("en-IN",{dateStyle:"medium"}).format(new Date(`${value.slice(0,10)}T00:00:00`)):"Not set";
const nullable=(value:string)=>value.trim()||null;

function masterSummary(item:Master){
  const parts:string[]=[];
  if(item.state_code)parts.push(item.state_code);
  if(item.regime)parts.push(`${item.regime} regime`);
  if(item.effective_from)parts.push(`${dateLabel(item.effective_from)} – ${dateLabel(item.effective_to)}`);
  if(item.slabs?.length)parts.push(`${item.slabs.length} slab${item.slabs.length===1?"":"s"}`);
  if(item.employee_rate)parts.push(`Employee ${item.employee_rate}%`);
  if(item.employer_rate)parts.push(`Employer ${item.employer_rate}%`);
  if(item.standard_deduction)parts.push(`Standard deduction ${item.standard_deduction}`);
  if(item.annual_limit)parts.push(`Limit ${item.annual_limit}`);
  return parts.join(" · ")||"Configuration details not entered";
}

export function PayrollAdditionalMastersPanel({initialGroup="periods",initialType="professional_tax"}:{initialGroup?:MasterGroup;initialType?:MasterType}={}){
  const [group,setGroup]=useState<MasterGroup>(initialGroup);
  const [type,setType]=useState<MasterType>(initialType);
  const [groups,setGroups]=useState<PayGroup[]>([]);
  const [periods,setPeriods]=useState<Period[]>([]);
  const [masters,setMasters]=useState<Master[]>([]);
  const [periodForm,setPeriodForm]=useState<PeriodForm>(blankPeriod());
  const [masterForm,setMasterForm]=useState<MasterForm>(blankMaster("professional_tax"));
  const [editingPeriod,setEditingPeriod]=useState("");
  const [editingMaster,setEditingMaster]=useState("");
  const [periodOpen,setPeriodOpen]=useState(false);
  const [masterOpen,setMasterOpen]=useState(false);
  const [periodLoading,setPeriodLoading]=useState(true);
  const [masterLoading,setMasterLoading]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [auditId,setAuditId]=useState("");
  const [auditEntries,setAuditEntries]=useState<AuditEntry[]>([]);
  const [auditLoading,setAuditLoading]=useState(false);
  const [monthsText,setMonthsText]=useState("");

  const loadPeriods=async()=>{
    setPeriodLoading(true);setError("");
    try{
      const [periodResult,groupResult]=await Promise.all([
        api<{items:Period[]}>("/hrms/payroll/setup/periods"),
        api<{items:PayGroup[]}>("/hrms/payroll/setup/pay-groups"),
      ]);
      setPeriods(periodResult.items);
      setGroups(groupResult.items);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load Payroll calendar settings.");}
    finally{setPeriodLoading(false);}
  };
  const loadMasters=async(nextType=type)=>{
    setMasterLoading(true);setError("");
    try{
      const result=await api<{items:Master[]}>(`/hrms/payroll/setup/masters/${nextType}`);
      setMasters(result.items);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load Payroll masters.");}
    finally{setMasterLoading(false);}
  };
  useEffect(()=>{setGroup(initialGroup);setType(initialType);},[initialGroup,initialType]);
  useEffect(()=>{void loadPeriods();},[]);
  useEffect(()=>{if(group!=="periods")void loadMasters(type);},[group,type]);

  const selectGroup=(next:MasterGroup)=>{
    setGroup(next);setPeriodOpen(false);setMasterOpen(false);setEditingPeriod("");setEditingMaster("");
    setAuditId("");setAuditEntries([]);setError("");setNotice("");
    if(next!=="periods"&&groupOptions[next].types.length){
      const nextType=groupOptions[next].types[0]!;
      setType(nextType);setMasterForm(blankMaster(nextType));
    }
  };
  const selectType=(next:MasterType)=>{
    setType(next);setMasterOpen(false);setEditingMaster("");setAuditId("");setAuditEntries([]);
    setMasterForm(blankMaster(next));setError("");setNotice("");
  };
  const openPeriod=(item?:Period)=>{
    setEditingPeriod(item?.id??"");
    setPeriodForm(item?{
      pay_group_id:item.pay_group_id,period_code:item.period_code,name:item.name,
      period_start:dateOnly(item.period_start),period_end:dateOnly(item.period_end),
      cutoff_date:dateOnly(item.cutoff_date)||null,status:item.status,
    }:blankPeriod());
    setPeriodOpen(true);setError("");setNotice("");
  };
  const openMaster=(item?:Master)=>{
    setEditingMaster(item?.id??"");
    setMasterForm(item?{
      master_type:item.master_type,code:item.code,name:item.name,description:item.description,
      state_code:item.state_code,regime:item.regime,effective_from:dateOnly(item.effective_from)||null,
      effective_to:dateOnly(item.effective_to)||null,status:item.status,wage_ceiling:item.wage_ceiling,
      employee_rate:item.employee_rate,employer_rate:item.employer_rate,epf_rate:item.epf_rate,eps_rate:item.eps_rate,
      standard_deduction:item.standard_deduction,minimum_service_years:item.minimum_service_years,
      calculation_months_divisor:item.calculation_months_divisor,maximum_amount:item.maximum_amount,
      eligibility_wage_ceiling:item.eligibility_wage_ceiling,minimum_bonus_rate:item.minimum_bonus_rate,
      maximum_bonus_rate:item.maximum_bonus_rate,annual_limit:item.annual_limit,requires_bank:item.requires_bank,
      contribution_months:item.contribution_months,slabs:(item.slabs??[]).map(slab=>({...slab,range_from:String(slab.range_from),range_to:slab.range_to==null?null:String(slab.range_to),fixed_amount:slab.fixed_amount==null?null:String(slab.fixed_amount),rate_percent:slab.rate_percent==null?null:String(slab.rate_percent)})),
    }:blankMaster(type));
    setMonthsText(item?.contribution_months?.join(", ")??"");
    setMasterOpen(true);setError("");setNotice("");
  };
  const savePeriod=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      await api(editingPeriod?`/hrms/payroll/setup/periods/${editingPeriod}`:"/hrms/payroll/setup/periods",{
        method:editingPeriod?"PUT":"POST",body:JSON.stringify({...periodForm,cutoff_date:periodForm.cutoff_date||null}),
      });
      setNotice(editingPeriod?"Payroll period updated.":"Payroll period created.");
      setPeriodOpen(false);setEditingPeriod("");await loadPeriods();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save this payroll period.");}
    finally{setBusy(false);}
  };
  const saveMaster=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    const payload:MasterForm={
      ...masterForm,code:masterForm.code.trim().toLowerCase(),name:masterForm.name.trim(),
      description:nullable(masterForm.description??""),state_code:nullable(masterForm.state_code??"")?.toUpperCase()??null,
      effective_from:masterForm.effective_from||null,effective_to:masterForm.effective_to||null,
      wage_ceiling:nullable(masterForm.wage_ceiling??""),employee_rate:nullable(masterForm.employee_rate??""),
      employer_rate:nullable(masterForm.employer_rate??""),epf_rate:nullable(masterForm.epf_rate??""),
      eps_rate:nullable(masterForm.eps_rate??""),standard_deduction:nullable(masterForm.standard_deduction??""),
      minimum_service_years:nullable(masterForm.minimum_service_years??""),
      calculation_months_divisor:nullable(masterForm.calculation_months_divisor??""),
      maximum_amount:nullable(masterForm.maximum_amount??""),eligibility_wage_ceiling:nullable(masterForm.eligibility_wage_ceiling??""),
      minimum_bonus_rate:nullable(masterForm.minimum_bonus_rate??""),maximum_bonus_rate:nullable(masterForm.maximum_bonus_rate??""),
      annual_limit:nullable(masterForm.annual_limit??""),
      contribution_months:monthsText.trim()?monthsText.split(",").map(value=>Number(value.trim())).filter(Number.isInteger):null,
      slabs:masterForm.slabs.filter(slab=>slab.range_from.trim()).map(slab=>({
        range_from:slab.range_from.trim(),range_to:nullable(slab.range_to??""),
        fixed_amount:nullable(slab.fixed_amount??""),rate_percent:nullable(slab.rate_percent??""),
      })),
    };
    try{
      await api(editingMaster?`/hrms/payroll/setup/masters/${type}/${editingMaster}`:`/hrms/payroll/setup/masters/${type}`,{
        method:editingMaster?"PUT":"POST",body:JSON.stringify(payload),
      });
      setNotice(editingMaster?"Payroll master updated.":"Payroll master created.");
      setMasterOpen(false);setEditingMaster("");await loadMasters(type);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save this Payroll master.");}
    finally{setBusy(false);}
  };
  const openAudit=async(id:string,period=false)=>{
    setAuditId(id);setAuditEntries([]);setAuditLoading(true);setError("");
    try{
      const result=await api<{items:AuditEntry[]}>(period
        ?`/hrms/payroll/setup/periods/${id}/audit`
        :`/hrms/payroll/setup/masters/${type}/${id}/audit`);
      setAuditEntries(result.items);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load audit history.");}
    finally{setAuditLoading(false);}
  };
  const updateMasterField=<K extends keyof MasterForm>(key:K,value:MasterForm[K])=>{
    setMasterForm(current=>({...current,[key]:value}));
  };
  const textField=(key:Exclude<keyof MasterForm,"master_type"|"status"|"slabs"|"contribution_months"|"requires_bank">,label:string,type="text")=>
    <label key={key}>{label}<input type={type} value={String(masterForm[key]??"")} onChange={event=>updateMasterField(key,event.target.value as never)}/></label>;
  const flagSelect=(key:"requires_bank",label:string)=><label key={key}>{label}<select value={masterForm[key]===null?"unset":masterForm[key]?"yes":"no"} onChange={event=>updateMasterField(key,event.target.value==="unset"?null:event.target.value==="yes")}><option value="unset">Not configured</option><option value="yes">Yes</option><option value="no">No</option></select></label>;
  const migrationPending=error.toLowerCase().includes("migration")||error.toLowerCase().includes("schema");

  return <section className="payroll-additional">
    <div className="warning-banner payroll-scope-note"><ShieldCheck size={14}/>Setup values only. No rates are prefilled, and these masters do not calculate statutory amounts or change payroll runs.</div>
    <div className="payroll-extra-nav" role="tablist" aria-label="Additional Payroll setup">
      {(Object.keys(groupOptions) as MasterGroup[]).map(item=><button type="button" key={item} role="tab"
        aria-selected={group===item} className={group===item?"active":""} onClick={()=>selectGroup(item)}>
        {item==="periods"&&<CalendarDays size={14}/ >}{groupOptions[item].label}
      </button>)}
    </div>
    {error&&<div className="hr-alert error" role="alert">{error}{migrationPending&&<span> The schema is staged; the workspace migration must be approved and applied before these screens can load records.</span>}</div>}
    {notice&&<div className="hr-alert success" role="status">{notice}</div>}

    {group==="periods"?<>
      <div className="payroll-setup-heading"><div><h2>Pay periods and cut-off dates</h2><p>Define periods per pay group. Dates are configuration only and do not create or lock payroll runs.</p></div>
        <button className="primary-button" disabled={busy} onClick={()=>openPeriod()}><CirclePlus size={14}/>Add pay period</button></div>
      {periodOpen&&<form className="hr-form-grid payroll-setup-form" onSubmit={event=>void savePeriod(event)}>
        <label>Pay group<select required disabled={Boolean(editingPeriod)} value={periodForm.pay_group_id} onChange={event=>setPeriodForm(current=>({...current,pay_group_id:event.target.value}))}><option value="">Choose pay group</option>{groups.filter(item=>!item.archived_at).map(item=><option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}</select></label>
        <label>Period code<input required minLength={2} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9._/-]{1,39}" disabled={Boolean(editingPeriod)} value={periodForm.period_code} onChange={event=>setPeriodForm(current=>({...current,period_code:event.target.value.toLowerCase()}))}/></label>
        <label>Period name<input required minLength={2} maxLength={120} value={periodForm.name} onChange={event=>setPeriodForm(current=>({...current,name:event.target.value}))}/></label>
        <label>Period starts<input required type="date" value={periodForm.period_start} onChange={event=>setPeriodForm(current=>({...current,period_start:event.target.value}))}/></label>
        <label>Period ends<input required type="date" min={periodForm.period_start||undefined} value={periodForm.period_end} onChange={event=>setPeriodForm(current=>({...current,period_end:event.target.value}))}/></label>
        <label>Cut-off date<input type="date" value={periodForm.cutoff_date??""} onChange={event=>setPeriodForm(current=>({...current,cutoff_date:event.target.value||null}))}/></label>
        <label>Status<select value={periodForm.status} onChange={event=>setPeriodForm(current=>({...current,status:event.target.value as PeriodForm["status"]}))}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy||!groups.some(item=>!item.archived_at)}><Save size={14}/>{busy?"Saving…":editingPeriod?"Save changes":"Create period"}</button><button type="button" className="secondary-button" onClick={()=>setPeriodOpen(false)}>Cancel</button></div>
      </form>}
      {periodLoading?<LoadingState label="Loading payroll periods…"/>:periods.length===0?<EmptyState title="No payroll periods configured">Create a period for a pay group when your calendar is ready. No dates are assumed.</EmptyState>:
        <div className="payroll-setup-list">{periods.map(item=><article key={item.id} className={`payroll-setup-card ${item.status==="inactive"?"archived":""}`}>
          <div><div className="payroll-setup-card-title"><strong>{item.name}</strong><code>{item.period_code}</code><span className={`hr-status ${item.status}`}>{item.status}</span></div>
            <p>{item.pay_group_name} · {dateLabel(item.period_start)} – {dateLabel(item.period_end)} · Cut-off: {dateLabel(item.cutoff_date)}</p></div>
          <div className="payroll-setup-actions"><button className="secondary-button" disabled={busy} onClick={()=>openPeriod(item)}>Edit</button><button className="icon-button" aria-label={`Audit ${item.name}`} onClick={()=>void openAudit(item.id,true)}><Activity size={14}/></button></div>
        </article>)}</div>}
      <BankMasterLink/>
    </>:<>
      <div className="payroll-extra-types" role="tablist" aria-label={`${groupOptions[group].label} types`}>
        {groupOptions[group].types.map(item=><button type="button" role="tab" aria-selected={type===item}
          className={type===item?"active":""} key={item} onClick={()=>selectType(item)}>{typeLabels[item]}</button>)}
      </div>
      <div className="payroll-setup-heading"><div><h2>{typeLabels[type]}</h2><p>{type==="income_tax"?"Configure old and new regime values by effective date.":type==="professional_tax"||type==="lwf"?"Configure state-specific values and effective dates.":"Maintain employer-defined setup records. Enter only values confirmed by your organization."}</p></div>
        <button className="primary-button" disabled={busy} onClick={()=>openMaster()}><CirclePlus size={14}/>Add {type==="tax_declaration"?"section":"record"}</button></div>
      {masterOpen&&<form className="hr-form-grid payroll-setup-form" onSubmit={event=>void saveMaster(event)}>
        <label>Code<input required minLength={2} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9._/-]{1,39}" disabled={Boolean(editingMaster)} value={masterForm.code} onChange={event=>updateMasterField("code",event.target.value)}/></label>
        <label>Name<input required minLength={2} maxLength={120} value={masterForm.name} onChange={event=>updateMasterField("name",event.target.value)}/></label>
        {(type==="professional_tax"||type==="lwf")&&textField("state_code","State code")}
        {type==="income_tax"&&<label>Tax regime<select value={masterForm.regime??""} onChange={event=>updateMasterField("regime",event.target.value?event.target.value as "old"|"new":null)}><option value="">Not selected</option><option value="old">Old regime</option><option value="new">New regime</option></select></label>}
        {["professional_tax","lwf","income_tax","gratuity","bonus"].includes(type)&&<>
          {textField("effective_from","Effective from","date")}{textField("effective_to","Effective to","date")}
        </>}
        {type==="professional_tax"&&<>{textField("wage_ceiling","Wage ceiling","number")}</>}
        {type==="lwf"&&<>
          {textField("employee_rate","Employee contribution rate (%)","number")}
          {textField("employer_rate","Employer contribution rate (%)","number")}
          <label>Contribution months <small>Enter month numbers separated by commas; no months are preselected.</small><input value={monthsText} onChange={event=>setMonthsText(event.target.value)} placeholder="Example: 6, 12"/></label>
        </>}
        {type==="income_tax"&&<>
          {textField("standard_deduction","Standard deduction","number")}
          <div className="hr-full-field payroll-slabs"><div className="payroll-setup-heading"><div><h3>Income ranges</h3><p>Enter slab ranges and rates from a verified source.</p></div><button type="button" className="secondary-button" onClick={()=>updateMasterField("slabs",[...masterForm.slabs,blankSlab()])}><CirclePlus size={13}/>Add slab</button></div>
            {masterForm.slabs.map((slab,index)=><SlabRow key={index} slab={slab} label={`Income slab ${index+1}`} onChange={next=>updateMasterField("slabs",masterForm.slabs.map((item,i)=>i===index?next:item))} onRemove={()=>updateMasterField("slabs",masterForm.slabs.filter((_,i)=>i!==index))} showRate/> )}</div>
        </>}
        {type==="professional_tax"&&<div className="hr-full-field payroll-slabs"><div className="payroll-setup-heading"><div><h3>Salary ranges</h3><p>Enter state-specific salary ranges and fixed amounts.</p></div><button type="button" className="secondary-button" onClick={()=>updateMasterField("slabs",[...masterForm.slabs,blankSlab()])}><CirclePlus size={13}/>Add slab</button></div>
          {masterForm.slabs.map((slab,index)=><SlabRow key={index} slab={slab} label={`Salary slab ${index+1}`} onChange={next=>updateMasterField("slabs",masterForm.slabs.map((item,i)=>i===index?next:item))} onRemove={()=>updateMasterField("slabs",masterForm.slabs.filter((_,i)=>i!==index))}/>)}</div>}
        {type==="gratuity"&&<>
          {textField("minimum_service_years","Minimum service years","number")}
          {textField("calculation_months_divisor","Calculation divisor","number")}
          {textField("maximum_amount","Maximum amount","number")}
        </>}
        {type==="bonus"&&<>
          {textField("eligibility_wage_ceiling","Eligibility wage ceiling","number")}
          {textField("minimum_bonus_rate","Minimum rate (%)","number")}
          {textField("maximum_bonus_rate","Maximum rate (%)","number")}
          {textField("maximum_amount","Maximum amount","number")}
        </>}
        {type==="tax_declaration"&&textField("annual_limit","Annual limit (optional)","number")}
        {type==="payment_mode"&&flagSelect("requires_bank","Requires bank details?")}
        {type==="loan_advance"&&<>
          {textField("maximum_amount","Maximum amount (optional)","number")}
          {textField("annual_limit","Annual limit (optional)","number")}
          {flagSelect("requires_bank","Requires bank details?")}
        </>}
        <label>Status<select value={masterForm.status} onChange={event=>updateMasterField("status",event.target.value as MasterForm["status"])}><option value="draft">Draft</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <label className="hr-full-field">Description<textarea rows={2} maxLength={1000} value={masterForm.description??""} onChange={event=>updateMasterField("description",event.target.value||null)}/></label>
        <div className="hr-full-field"><p className="payroll-configuration-note">All amounts, rates and thresholds are stored as entered. Saving does not calculate or apply payroll values.</p></div>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}><Save size={14}/>{busy?"Saving…":editingMaster?"Save changes":"Create record"}</button><button type="button" className="secondary-button" disabled={busy} onClick={()=>setMasterOpen(false)}>Cancel</button></div>
      </form>}
      {masterLoading?<LoadingState label={`Loading ${typeLabels[type].toLowerCase()}…`}/>:masters.length===0?<EmptyState title={`No ${typeLabels[type].toLowerCase()} configured`}>Add only records that apply to your organization. No legal values or sample rules are prefilled.</EmptyState>:
        <div className="payroll-setup-list">{masters.map(item=><article key={item.id} className={`payroll-setup-card ${item.status==="inactive"?"archived":""}`}>
          <div><div className="payroll-setup-card-title"><strong>{item.name}</strong><code>{item.code}</code><span className={`hr-status ${item.status}`}>{item.status}</span></div>
            <p>{masterSummary(item)}{item.description?` · ${item.description}`:""}</p></div>
          <div className="payroll-setup-actions"><button className="secondary-button" disabled={busy} onClick={()=>openMaster(item)}>Edit</button><button className="icon-button" aria-label={`Audit ${item.name}`} onClick={()=>void openAudit(item.id)}><Activity size={14}/></button>
            {item.status!=="inactive"&&<button className="secondary-button" disabled={busy} onClick={()=>openMaster({...item,status:"inactive"})}>Deactivate</button>}</div>
        </article>)}</div>}
      {group==="loans"&&<BankMasterLink/>}
    </>}
    {auditId&&<section className="payroll-audit-panel"><div className="section-heading"><div><h3>Payroll setup audit history</h3><p>Changes are recorded in the same tenant transaction as each master update.</p></div><button type="button" className="icon-button" aria-label="Close audit history" onClick={()=>{setAuditId("");setAuditEntries([]);}}><X size={14}/></button></div>
      {auditLoading?<LoadingState label="Loading audit history…"/>:auditEntries.length===0?<p>No audit entries found.</p>:<div className="payroll-audit-list">{auditEntries.map(entry=><article key={entry.id}><strong>{entry.action}</strong><small>{entry.actor_user_id} · {new Date(entry.created_at).toLocaleString()}</small><details><summary>Before and after</summary><pre>{JSON.stringify({changed_fields:entry.changed_fields,before:entry.before_value,after:entry.after_value},null,2)}</pre></details></article>)}</div>}
    </section>}
  </section>;
}

function SlabRow({slab,label,onChange,onRemove,showRate=false}:{slab:Slab;label:string;onChange:(next:Slab)=>void;onRemove:()=>void;showRate?:boolean}){
  return <div className="payroll-slab-row">
    <label>{label} from<input required type="number" min="0" step="0.01" value={slab.range_from} onChange={event=>onChange({...slab,range_from:event.target.value})}/></label>
    <label>To<input type="number" min={slab.range_from||"0"} step="0.01" value={slab.range_to??""} onChange={event=>onChange({...slab,range_to:event.target.value||null})} placeholder="No upper bound"/></label>
    {!showRate&&<label>Fixed amount<input type="number" min="0" step="0.01" value={slab.fixed_amount??""} onChange={event=>onChange({...slab,fixed_amount:event.target.value||null})}/></label>}
    {showRate&&<label>Rate (%)<input type="number" min="0" max="100" step="0.0001" value={slab.rate_percent??""} onChange={event=>onChange({...slab,rate_percent:event.target.value||null})}/></label>}
    <button type="button" className="icon-button danger" aria-label={`Remove ${label}`} onClick={onRemove}><X size={13}/></button>
  </div>;
}

function BankMasterLink(){
  return <div className="payroll-existing-bank"><div><strong>Bank master</strong><p>Payroll reuses the existing shared bank reference list. No duplicate bank catalogue is created here.</p></div>
    <Link className="secondary-button" href="/masters/reference-data/banks"><ExternalLink size={13}/>Open bank master</Link>
  </div>;
}
