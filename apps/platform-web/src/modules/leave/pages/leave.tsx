import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CalendarDays, CirclePlus, ClipboardList, Search, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { Link } from "wouter";
import { LeaveHistory } from "./leave-history";

type Employee={id:string;employee_code:string;full_name:string;status:string;department_name:string|null};
type EmployeesPage={items:Employee[];next_cursor:string|null};
type LeaveStatus="pending"|"approved"|"rejected"|"cancelled";
type LeaveType={id:string;code:string;name:string;archived_at:string|null;employee_types?:string[];grade_ids?:string[];location_ids?:string[]};
type LeaveRequest={id:string;employee_id:string;employee_code:string;full_name:string;department_name:string|null;leave_type:string;starts_on:string;ends_on:string;reason:string;status:LeaveStatus;decision_note:string|null;created_at:string};
type Form={employee_id:string;leave_type:string;starts_on:string;ends_on:string;reason:string};
const statusName:Record<LeaveStatus,string>={pending:"Pending",approved:"Approved",rejected:"Declined",cancelled:"Cancelled"};
const formatDate=(value:string)=>new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"}).format(new Date(`${value.slice(0,10)}T12:00:00+05:30`));
const titleCase=(value:string)=>value.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());

export function LeavePage(){
  const [requests,setRequests]=useState<LeaveRequest[]>([]);const [employees,setEmployees]=useState<Employee[]>([]);const [leaveTypes,setLeaveTypes]=useState<LeaveType[]>([]);
  const [requestTypes,setRequestTypes]=useState<LeaveType[]>([]);const [typesLoading,setTypesLoading]=useState(false);
  const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);const [error,setError]=useState("");
  const [notEnabled,setNotEnabled]=useState(false);const [notice,setNotice]=useState("");
  const [showForm,setShowForm]=useState(false);const [statusFilter,setStatusFilter]=useState("");
  const [search,setSearch]=useState("");const [form,setForm]=useState<Form>({employee_id:"",leave_type:"",starts_on:"",ends_on:"",reason:""});
  const visible=useMemo(()=>requests.filter(item=>!search||`${item.full_name} ${item.employee_code} ${item.department_name??""}`.toLowerCase().includes(search.toLowerCase())),[requests,search]);
  const load=async()=>{
    setLoading(true);setError("");setNotEnabled(false);
    try{
      const params=new URLSearchParams({limit:"100"});if(statusFilter)params.set("status",statusFilter);
      const [list,team,policy]=await Promise.all([api<{items:LeaveRequest[]}>(`/hrms/leave/requests?${params}`),api<EmployeesPage>("/hrms/core/employees?limit=100"),api<{items:LeaveType[]}>("/hrms/leave/types")]);
      const activeTypes=policy.items.filter(item=>!item.archived_at);
      setRequests(list.items);setEmployees(team.items);setLeaveTypes(activeTypes);setRequestTypes(activeTypes);
      setForm(current=>({...current,leave_type:current.leave_type||activeTypes[0]?.code||""}));
    }catch(problem){
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load leave requests.");
    }finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[statusFilter]);
  const selectEmployee=async(employeeId:string)=>{
    setForm(current=>({...current,employee_id:employeeId,leave_type:""}));
    if(!employeeId){setRequestTypes(leaveTypes);return;}
    setTypesLoading(true);setError("");
    try{
      const result=await api<{items:LeaveType[]}>(`/hrms/leave/types?employee_id=${encodeURIComponent(employeeId)}`);
      const allowed=result.items.filter(item=>!item.archived_at);
      setRequestTypes(allowed);
      setForm(current=>({...current,employee_id:employeeId,leave_type:allowed[0]?.code??""}));
    }catch(problem){
      setRequestTypes([]);
      setError(problem instanceof Error?problem.message:"Could not load leave types for this employee.");
    }finally{setTypesLoading(false);}
  };
  const save=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");
    try{
      await api("/hrms/leave/requests",{method:"POST",body:JSON.stringify({...form,reason:form.reason.trim()})});
      setShowForm(false);setForm({employee_id:"",leave_type:leaveTypes[0]?.code||"",starts_on:"",ends_on:"",reason:""});
      setNotice("Leave request added.");await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not add the leave request.");}
    finally{setBusy(false);}
  };
  const decide=async(item:LeaveRequest,status:"approved"|"rejected")=>{
    setBusy(true);setError("");setNotice("");
    try{await api(`/hrms/leave/requests/${item.id}`,{method:"PATCH",body:JSON.stringify({status})});setNotice(`Request ${status==="approved"?"approved":"declined"}.`);await load();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not update the request.");}
    finally{setBusy(false);}
  };
  if(notEnabled)return <><PageHeading title="Leave" description="Review leave requests for your workspace."/><section className="state-panel"><span className="state-icon"><ClipboardList size={25}/></span><h2>Leave isn’t enabled</h2><p>Ask your workspace owner to enable the Leave module.</p></section></>;
  const pending=requests.filter(item=>item.status==="pending").length;
  const approved=requests.filter(item=>item.status==="approved").length;
  return <>
    <PageHeading title="Leave" description="Record requests and review team leave decisions." action={<div className="leave-header-actions"><Link className="secondary-button" href="/leave-policies">Leave policies</Link><button className="primary-button" disabled={!leaveTypes.length} onClick={()=>{setShowForm(true);setError("");setNotice("");}}><CirclePlus size={16}/>Add request</button></div>}/>
    {notice&&<p className="success-banner" role="status">{notice}</p>}{error&&<p className="error-banner" role="alert">{error}</p>}
    <div className="hr-stat-grid leave-stats"><div className="hr-stat-card"><span>Pending review</span><strong>{pending}</strong></div><div className="hr-stat-card"><span>Approved</span><strong>{approved}</strong></div><div className="hr-stat-card"><span>Requests shown</span><strong>{requests.length}</strong></div></div>
    {showForm&&<section className="panel hr-form-panel"><div className="section-heading"><div><h2>Record a leave request</h2><p>Workspace administrators manage requests and decisions.</p></div><button className="icon-button" aria-label="Close leave form" onClick={()=>setShowForm(false)}><X size={17}/></button></div>
       <form className="hr-form-grid" onSubmit={e=>void save(e)}>
         <label>Employee<select required value={form.employee_id} onChange={e=>void selectEmployee(e.target.value)}><option value="">Select employee</option>{employees.filter(item=>item.status!=="terminated").map(item=><option key={item.id} value={item.id}>{item.full_name} · {item.employee_code}</option>)}</select></label>
         <label>Leave type<select required disabled={!form.employee_id||typesLoading||!requestTypes.length} value={form.leave_type} onChange={e=>setForm({...form,leave_type:e.target.value})}><option value="">{typesLoading?"Loading eligible leave types…":"Select leave type"}</option>{requestTypes.map(value=><option key={value.id} value={value.code}>{value.name}</option>)}</select></label>
         {form.employee_id&&!typesLoading&&!requestTypes.length&&<p className="policy-note hr-full-field">No active leave type is assigned to this employee’s employment type, grade, or location.</p>}
        <label>From<input required type="date" value={form.starts_on} onChange={e=>setForm({...form,starts_on:e.target.value})}/></label>
        <label>Through<input required type="date" min={form.starts_on||undefined} value={form.ends_on} onChange={e=>setForm({...form,ends_on:e.target.value})}/></label>
        <label className="hr-full-field">Reason<textarea required maxLength={1000} rows={3} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label>
        <p className="hr-form-hint hr-full-field">Approved working days are deducted from the configured leave balance.</p>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>Submit request</button><button type="button" className="secondary-button" onClick={()=>setShowForm(false)}>Cancel</button></div>
      </form>
    </section>}
    <div className="hr-toolbar"><label className="hr-search"><Search size={16}/><input aria-label="Search leave requests" placeholder="Search employee" value={search} onChange={e=>setSearch(e.target.value)}/></label><label>Status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">All statuses</option>{(["pending","approved","rejected","cancelled"] as LeaveStatus[]).map(value=><option key={value} value={value}>{statusName[value]}</option>)}</select></label><button className="secondary-button" onClick={()=>void load()}>Refresh</button></div>
    {loading?<LoadingState label="Loading leave requests…"/>:error&&!requests.length?<section className="panel"><button className="secondary-button" onClick={()=>void load()}>Try again</button></section>:visible.length===0?<section className="panel"><EmptyState title={search||statusFilter?"No matching requests":leaveTypes.length?"No leave requests yet":"No leave types configured"}>{search||statusFilter?"Adjust the filters or record a request.":leaveTypes.length?"Leave requests recorded by the workspace team will appear here.":"Create a leave type and accrual policy before recording requests."}</EmptyState>{!search&&!statusFilter&&(leaveTypes.length?<button className="primary-button" onClick={()=>setShowForm(true)}><CirclePlus size={15}/>Add first request</button>:<Link className="primary-button" href="/leave-policies">Configure leave types</Link>)}</section>:<>
      <div className="hr-list-heading"><div><strong>{visible.length} requests</strong><span> shown</span></div></div>
      <div className="leave-list">{visible.map(item=><article className="leave-card" key={item.id}>
        <div className="leave-card-top"><div className="leave-person"><span className="module-icon lavender"><CalendarDays size={18}/></span><div><strong>{item.full_name}</strong><small>{item.employee_code}{item.department_name?` · ${item.department_name}`:""}</small></div></div><span className={`hr-status ${item.status}`}>{statusName[item.status]}</span></div>
         <div className="leave-card-dates"><strong>{formatDate(item.starts_on)}{item.starts_on.slice(0,10)!==item.ends_on.slice(0,10)?` – ${formatDate(item.ends_on)}`:""}</strong><span>{leaveTypes.find(type=>type.code===item.leave_type)?.name||titleCase(item.leave_type)} leave</span></div>
        <p className="leave-reason">{item.reason}</p>
        {item.decision_note&&<p className="leave-decision-note">Decision note: {item.decision_note}</p>}
         <div className="leave-actions"><LeaveHistory requestId={item.id}/>{item.status==="pending"&&<><button className="secondary-button" disabled={busy} onClick={()=>void decide(item,"rejected")}>Decline</button><button className="primary-button" disabled={busy} onClick={()=>void decide(item,"approved")}>Approve</button></>}</div>
      </article>)}</div>
    </>}
  </>;
}
