import { REQUESTS_OFF, requestsOff } from "../../../lib/types";
import { useSession } from "../../../lib/session";
import { useEffect, useState, type FormEvent } from "react";
import { XCircle } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { LeaveHistory } from "./leave-history";
import { dateRange, LeaveCard, LeaveHeading, LeaveMessages, LeaveMetrics, LeaveRow, typeLabel, type Metric } from "./leave-ui";

type LeaveType={code:string;name:string;description:string|null};
type LeaveRequest={id:string;leave_type:string;starts_on:string;ends_on:string;reason:string;status:"pending"|"approved"|"rejected"|"cancelled";decision_note:string|null;created_at:string};
type Balance={id:string;name:string;used_days:number;available_days:number|null;configured:boolean};
type MyLeaveResponse={employee:{full_name:string;employee_code:string};timezone:string;items:LeaveRequest[]};
type Form={leave_type:string;starts_on:string;ends_on:string;reason:string};
const emptyForm:Form={leave_type:"",starts_on:"",ends_on:"",reason:""};
const tones:Metric["tone"][]=["green","blue","violet","gold"];

export function MyLeavePage(){
  const off=requestsOff(useSession().user);
  const [types,setTypes]=useState<LeaveType[]>([]);
  const [data,setData]=useState<MyLeaveResponse|null>(null);
  const [balances,setBalances]=useState<Balance[]>([]);
  const [balanceError,setBalanceError]=useState("");
  const [form,setForm]=useState<Form>(emptyForm);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [notEnabled,setNotEnabled]=useState(false);

  const load=async()=>{
    setLoading(true);setError("");setNotEnabled(false);
    // Balances are extra information here, so requests still open when they cannot be read.
    void api<{items:Balance[]}>("/hrms/leave/my/balances")
      .then(result=>{setBalances(result.items.filter(item=>item.configured));setBalanceError("");})
      .catch(()=>setBalanceError("Your leave balances could not be loaded."));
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

  return <div className="lv">
    <LeaveHeading title="My leave" description="Request time off and follow each decision."/>
    <LeaveMessages notice={notice} error={error}/>
    {notEnabled?<section className="lv-card"><EmptyState title="Leave is not enabled">Ask your workspace owner to enable the Leave module.</EmptyState></section>:
    loading&&!data?<LoadingState label="Loading your leave requests…"/>:<>
      {balances.length>0&&<LeaveMetrics items={balances.map((item,index)=>({label:item.name,value:item.available_days??0,tone:tones[index%tones.length],note:`days available · ${item.used_days} used`}))}/>}
      {balanceError&&<p className="lv-note">{balanceError}</p>}
      <div className="lv-split is-form-first">
        <LeaveCard title="Request leave" hint={data?`${data.employee.full_name} · ${data.employee.employee_code}`:undefined}>
          {off?<p className="lv-note">{REQUESTS_OFF}</p>:types.length===0?<p className="lv-note">No active leave types are available. Contact HR to configure a policy.</p>:
          <form className="lv-fields is-pair" onSubmit={submit}>
            <label className="is-wide">Leave type<select required value={form.leave_type} onChange={event=>setForm({...form,leave_type:event.target.value})}><option value="">Select leave type</option>{types.map(type=><option key={type.code} value={type.code}>{type.name}</option>)}</select></label>
            <label>From<input type="date" required value={form.starts_on} onChange={event=>setForm({...form,starts_on:event.target.value})}/></label>
            <label>Through<input type="date" required min={form.starts_on||undefined} value={form.ends_on} onChange={event=>setForm({...form,ends_on:event.target.value})}/></label>
            <label className="is-wide">Reason<textarea required minLength={1} maxLength={1000} rows={4} value={form.reason} onChange={event=>setForm({...form,reason:event.target.value})}/></label>
            <p className="lv-note is-wide">Requests that overlap pending or approved leave are not accepted.</p>
            <button className="lv-button is-primary is-wide" disabled={busy||!form.leave_type}>{busy?"Submitting…":"Submit request"}</button>
          </form>}
        </LeaveCard>
        <LeaveCard title="Your requests" hint="Leave history and approval status" className="lv-list is-mine" action={<span className="lv-count">{data?.items.length??0}</span>}>
          {data?.items.length?data.items.map(request=><LeaveRow key={request.id} lead={null}
            when={typeLabel(types,request.leave_type)} detail={dateRange(request.starts_on,request.ends_on)} reason={request.reason} note={request.decision_note} status={request.status}>
            <LeaveHistory requestId={request.id}>{request.status==="pending"&&!off&&<button className="lv-button is-danger" disabled={busy} onClick={()=>void cancel(request)}><XCircle size={13}/>Cancel request</button>}</LeaveHistory>
          </LeaveRow>):<EmptyState title="No leave requests yet">Requests you submit will appear here.</EmptyState>}
        </LeaveCard>
      </div>
    </>}
  </div>;
}
