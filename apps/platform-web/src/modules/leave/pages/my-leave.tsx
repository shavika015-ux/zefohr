import { REQUESTS_OFF, requestsOff } from "../../../lib/types";
import { useSession } from "../../../lib/session";
import { useEffect, useState, type FormEvent } from "react";
import { CirclePlus, XCircle } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { LeaveHistory } from "./leave-history";

type LeaveType={code:string;name:string;description:string|null};
type LeaveRequest={id:string;leave_type:string;starts_on:string;ends_on:string;reason:string;status:"pending"|"approved"|"rejected"|"cancelled";decision_note:string|null;created_at:string};
type MyLeaveResponse={employee:{full_name:string;employee_code:string};timezone:string;items:LeaveRequest[]};
type Form={leave_type:string;starts_on:string;ends_on:string;reason:string};
const emptyForm:Form={leave_type:"",starts_on:"",ends_on:"",reason:""};
const statusTitle=(value:LeaveRequest["status"])=>value[0].toUpperCase()+value.slice(1);
const showDate=(value:string)=>new Intl.DateTimeFormat("en-IN",{year:"numeric",month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(`${value.slice(0,10)}T00:00:00Z`));

export function MyLeavePage(){
  const off=requestsOff(useSession().user);
  const [types,setTypes]=useState<LeaveType[]>([]);
  const [data,setData]=useState<MyLeaveResponse|null>(null);
  const [form,setForm]=useState<Form>(emptyForm);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [notEnabled,setNotEnabled]=useState(false);

  const load=async()=>{
    setLoading(true);setError("");setNotEnabled(false);
    try{
      const [available,requests]=await Promise.all([
        api<{items:LeaveType[]}>("/hrms/leave/my/types"),
        api<MyLeaveResponse>("/hrms/leave/my"),
      ]);
      setTypes(available.items);setData(requests);
      setForm(current=>({...current,leave_type:current.leave_type||available.items[0]?.code||""}));
    }catch(problem){
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load your leave requests.");
    }finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[]);

  const submit=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      await api<LeaveRequest>("/hrms/leave/my",{method:"POST",body:JSON.stringify(form)});
      setForm({...emptyForm,leave_type:types[0]?.code||""});
      setNotice("Leave request submitted.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not submit the leave request.");}
    finally{setBusy(false);}
  };

  const cancel=async(request:LeaveRequest)=>{
    setBusy(true);setError("");setNotice("");
    try{
      await api<LeaveRequest>(`/hrms/leave/requests/${request.id}/cancel`,{method:"POST",body:JSON.stringify({})});
      setNotice("Leave request cancelled.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not cancel this leave request.");}
    finally{setBusy(false);}
  };

  return <div className="hrms-page">
    <PageHeading title="My leave" description="Request time off and follow each decision."/>
    {error&&<div className="hr-alert error" role="alert">{error}<button className="icon-button" aria-label="Dismiss error" onClick={()=>setError("")}><XCircle size={14}/></button></div>}
    {notice&&<div className="hr-alert success" role="status">{notice}</div>}
    {notEnabled?<section className="panel"><EmptyState title="Leave is not enabled">Ask your workspace owner to enable the Leave module.</EmptyState></section>:
    loading&&!data?<LoadingState label="Loading your leave requests…"/>:<div className="my-leave-layout">
      <section className="panel my-leave-request">
        <div className="section-heading"><div><h2>Request leave</h2><p>{data?.employee.full_name} · {data?.employee.employee_code}</p></div><CirclePlus size={17}/></div>
        {off?<p className="policy-help">{REQUESTS_OFF}</p>:types.length===0?<p className="policy-help">No active leave types are available. Contact HR to configure a policy.</p>:
        <form className="hr-form-grid" onSubmit={submit}>
          <label>Leave type<select required value={form.leave_type} onChange={event=>setForm({...form,leave_type:event.target.value})}><option value="">Select leave type</option>{types.map(type=><option key={type.code} value={type.code}>{type.name}</option>)}</select></label>
          <div className="leave-date-fields">
            <label>From<input type="date" required value={form.starts_on} onChange={event=>setForm({...form,starts_on:event.target.value})}/></label>
            <label>Through<input type="date" required min={form.starts_on||undefined} value={form.ends_on} onChange={event=>setForm({...form,ends_on:event.target.value})}/></label>
          </div>
          <label className="hr-full-field">Reason<textarea required minLength={1} maxLength={1000} rows={3} value={form.reason} onChange={event=>setForm({...form,reason:event.target.value})}/></label>
          <p className="hr-form-hint hr-full-field">Requests that overlap pending or approved leave are not accepted.</p>
          <div className="hr-form-actions hr-full-field"><button className="primary-button" disabled={busy||!form.leave_type}>{busy?"Submitting…":"Submit request"}</button></div>
        </form>}
      </section>
      <section className="panel my-leave-list">
        <div className="section-heading"><div><h2>Your requests</h2><p>Leave history and approval status</p></div><span className="reporting-stat">{data?.items.length??0}</span></div>
        {loading&&!data?<LoadingState label="Loading requests…"/>:data?.items.length?
          <div className="my-leave-cards">{data.items.map(request=><article className="my-leave-card" key={request.id}>
            <div className="my-leave-card-head"><div><strong>{types.find(type=>type.code===request.leave_type)?.name||request.leave_type}</strong><span>{showDate(request.starts_on)}{request.ends_on.slice(0,10)!==request.starts_on.slice(0,10)?` – ${showDate(request.ends_on)}`:""}</span></div><span className={`hr-status ${request.status}`}>{statusTitle(request.status)}</span></div>
            <p>{request.reason}</p>{request.decision_note&&<small className="leave-decision-note">Decision note: {request.decision_note}</small>}
            <div className="leave-request-footer"><LeaveHistory requestId={request.id}/>{request.status==="pending"&&!off&&<button className="secondary-button danger-button" disabled={busy} onClick={()=>void cancel(request)}><XCircle size={13}/>Cancel request</button>}</div>
          </article>)}</div>:<EmptyState title="No leave requests yet">Requests you submit will appear here.</EmptyState>}
      </section>
    </div>}
  </div>;
}
