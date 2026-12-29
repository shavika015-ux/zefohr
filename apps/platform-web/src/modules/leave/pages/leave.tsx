import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CirclePlus, RotateCcw, Search, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { Link } from "wouter";
import { LeaveHistory } from "./leave-history";
import { dateRange, LeaveCard, LeaveHeading, LeaveMessages, LeaveMetrics, LeaveRow, Person, statusName, typeLabel, type LeaveStatus } from "./leave-ui";

type Employee={id:string;employee_code:string;full_name:string;status:string;department_name:string|null};
type EmployeesPage={items:Employee[];next_cursor:string|null};
type LeaveType={id:string;code:string;name:string;archived_at:string|null;employee_types?:string[];grade_ids?:string[];location_ids?:string[]};
type LeaveRequest={id:string;employee_id:string;employee_code:string;full_name:string;department_name:string|null;leave_type:string;starts_on:string;ends_on:string;reason:string;status:LeaveStatus;decision_note:string|null;created_at:string};
type Form={employee_id:string;leave_type:string;starts_on:string;ends_on:string;reason:string};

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
  if(notEnabled)return <div className="lv"><LeaveHeading title="Leave" description="Review leave requests for your workspace."/><section className="lv-card"><EmptyState title="Leave isn’t enabled">Ask your workspace owner to enable the Leave module.</EmptyState></section></div>;
  const count=(status:LeaveStatus)=>requests.filter(item=>item.status===status).length;
  const filtered=Boolean(search||statusFilter);
  return <div className="lv">
    <LeaveHeading title="Leave" description="Record requests and review team leave decisions.">
      <Link className="lv-button" href="/leave-policies">Leave policies</Link>
      <button className="lv-button is-primary" disabled={!leaveTypes.length} onClick={()=>{setShowForm(true);setError("");setNotice("");}}><CirclePlus size={15}/>Add request</button>
    </LeaveHeading>
    <LeaveMessages notice={notice} error={error}/>
    <LeaveMetrics items={[
      {label:"Pending review",value:count("pending"),tone:"gold"},{label:"Approved",value:count("approved"),tone:"green"},
      {label:"Declined",value:count("rejected"),tone:"red"},{label:"Requests shown",value:requests.length},
    ]}/>
    {showForm&&<LeaveCard title="Record a leave request" hint="Workspace administrators manage requests and decisions." action={<button className="lv-icon-button" aria-label="Close leave form" onClick={()=>setShowForm(false)}><X size={16}/></button>}>
      <form className="lv-fields" onSubmit={e=>void save(e)}>
        <label>Employee<select required value={form.employee_id} onChange={e=>void selectEmployee(e.target.value)}><option value="">Select employee</option>{employees.filter(item=>item.status!=="terminated").map(item=><option key={item.id} value={item.id}>{item.full_name} · {item.employee_code}</option>)}</select></label>
        <label>Leave type<select required disabled={!form.employee_id||typesLoading||!requestTypes.length} value={form.leave_type} onChange={e=>setForm({...form,leave_type:e.target.value})}><option value="">{typesLoading?"Loading eligible leave types…":"Select leave type"}</option>{requestTypes.map(value=><option key={value.id} value={value.code}>{value.name}</option>)}</select></label>
        <label>From<input required type="date" value={form.starts_on} onChange={e=>setForm({...form,starts_on:e.target.value})}/></label>
        <label>Through<input required type="date" min={form.starts_on||undefined} value={form.ends_on} onChange={e=>setForm({...form,ends_on:e.target.value})}/></label>
        {form.employee_id&&!typesLoading&&!requestTypes.length&&<p className="lv-note is-wide">No active leave type is assigned to this employee’s employment type, grade, or location.</p>}
        <label className="is-wide">Reason<textarea required maxLength={1000} rows={3} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label>
        <div className="lv-form-foot"><p>Approved working days are deducted from the configured leave balance.</p><div className="lv-actions"><button type="button" className="lv-button" onClick={()=>setShowForm(false)}>Cancel</button><button className="lv-button is-primary" disabled={busy}>Submit request</button></div></div>
      </form>
    </LeaveCard>}
    <div className="lv-toolbar">
      <label className="lv-search"><Search size={15} aria-hidden="true"/><input aria-label="Search leave requests" placeholder="Search by name, ID or department" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <label className="lv-filter">Status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">All statuses</option>{(Object.keys(statusName) as LeaveStatus[]).map(value=><option key={value} value={value}>{statusName[value]}</option>)}</select></label>
      <button className="lv-button" onClick={()=>void load()}><RotateCcw size={13}/>Refresh</button>
      <span>{visible.length} {visible.length===1?"request":"requests"}</span>
    </div>
    {loading?<LoadingState label="Loading leave requests…"/>:error&&!requests.length?<section className="lv-card lv-blank"><button className="lv-button" onClick={()=>void load()}>Try again</button></section>:visible.length===0?<section className="lv-card lv-blank"><EmptyState title={filtered?"No matching requests":leaveTypes.length?"No leave requests yet":"No leave types configured"}>{filtered?"Adjust the filters or record a request.":leaveTypes.length?"Leave requests recorded by the workspace team will appear here.":"Create a leave type and accrual policy before recording requests."}</EmptyState>{!filtered&&(leaveTypes.length?<button className="lv-button is-primary" onClick={()=>setShowForm(true)}><CirclePlus size={15}/>Add first request</button>:<Link className="lv-button is-primary" href="/leave-policies">Configure leave types</Link>)}</section>:
      <section className="lv-card lv-list" aria-label="Leave requests">
        <div className="lv-list-head" aria-hidden="true"><span>Employee</span><span>Leave</span><span>Reason</span><span>Status</span><span>Actions</span></div>
        {visible.map(item=><LeaveRow key={item.id} lead={<Person name={item.full_name} detail={`${item.employee_code}${item.department_name?` · ${item.department_name}`:""}`}/>}
          when={dateRange(item.starts_on,item.ends_on)} detail={typeLabel(leaveTypes,item.leave_type)} reason={item.reason} note={item.decision_note} status={item.status}>
          <LeaveHistory requestId={item.id}>{item.status==="pending"&&<><button className="lv-button is-danger" disabled={busy} onClick={()=>void decide(item,"rejected")}>Decline</button><button className="lv-button is-primary" disabled={busy} onClick={()=>void decide(item,"approved")}>Approve</button></>}</LeaveHistory>
        </LeaveRow>)}
      </section>}
  </div>;
}
