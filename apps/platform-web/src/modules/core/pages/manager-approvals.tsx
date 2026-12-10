import { useEffect, useState } from "react";
import { Check, ClipboardCheck } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { useSession } from "../../../lib/session";

type LeaveApproval = {
  id:string;employee_id:string;employee_code:string;full_name:string;leave_type:string;
  starts_on:string;ends_on:string;reason:string;status:string;submitted_by?:string|null;
};
type AttendanceApproval = {
  id:string;employee_id:string;employee_code:string;full_name:string;work_date:string;
  requested_status:string;check_in_at:string|null;check_out_at:string|null;reason:string;status:string;
  is_own_request?:boolean;
};
type AttendanceSubmission = {
  id:string;employee_id:string;employee_code:string;full_name:string;work_date:string;
  status:string;worked_minutes:number;approval_status:string;submitted_at?:string|null;session_count?:number;
};
const iso=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
const formatHours=(minutes:number)=>`${Math.floor(Math.max(0,minutes)/60)}h ${String(Math.max(0,minutes)%60).padStart(2,"0")}m`;

export function ManagerApprovalsPage() {
  const session=useSession();
  const canLeave=session.user?.permissionCodes?.includes("hrms.leave.approve")??false;
  const canAttendance=session.user?.permissionCodes?.includes("hrms.attendance.approve")??false;
  const [leave,setLeave]=useState<LeaveApproval[]>([]);
  const [submissions,setSubmissions]=useState<AttendanceSubmission[]>([]);
  const [attendance,setAttendance]=useState<AttendanceApproval[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [notes,setNotes]=useState<Record<string,string>>({});
  const load=async()=>{
    setLoading(true);setError("");
    const failures:string[]=[];
    const today=new Date();
    const from=new Date(today.getFullYear(),today.getMonth(),today.getDate());
    const to=new Date(from.getFullYear(),from.getMonth(),from.getDate()+62);
    const results=await Promise.all([
      canLeave?api<{items:LeaveApproval[]}>(`/hrms/leave/calendar?from=${iso(from)}&to=${iso(to)}`)
        .then(result=>setLeave(result.items.filter(item=>item.status==="pending"&&item.submitted_by!==session.user?.id)))
        .catch(problem=>failures.push(problem instanceof Error?problem.message:"Could not load leave requests.")):Promise.resolve(),
      canAttendance?api<{items:AttendanceSubmission[]}>(`/hrms/attendance/submissions?status=submitted&limit=100`)
        .then(result=>setSubmissions(result.items))
        .catch(problem=>failures.push(problem instanceof Error?problem.message:"Could not load attendance submissions.")):Promise.resolve(),
      canAttendance?api<{items:AttendanceApproval[]}>(`/hrms/attendance/corrections?status=pending&limit=100`)
        .then(result=>setAttendance(result.items.filter(item=>item.status==="pending"&&!item.is_own_request)))
        .catch(problem=>failures.push(problem instanceof Error?problem.message:"Could not load attendance requests.")):Promise.resolve(),
    ]);
    void results;
    if(failures.length)setError(failures.join(" "));
    setLoading(false);
  };
  useEffect(()=>{void load();},[canLeave,canAttendance]);

  const review=async(kind:"leave"|"submission"|"attendance",id:string,status:"approved"|"rejected")=>{
    setBusy(`${kind}:${id}`);setError("");setNotice("");
    const note=notes[`${kind}:${id}`]?.trim()||null;
    try{
      const path=kind==="leave"?`/hrms/leave/requests/${id}/review`:kind==="submission"?`/hrms/attendance/submissions/${id}`:`/hrms/attendance/corrections/${id}`;
      await api(path,{method:"PATCH",body:JSON.stringify(kind==="submission"?{status,comment:note}:{status,decision_note:note})});
      setNotice(status==="approved"?"Request approved.":"Request rejected.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update this request.");}
    finally{setBusy("");}
  };

  return <>
    <PageHeading title="Manager approvals" description="Review leave, daily attendance submissions, and regularization requests from your reporting team."/>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {loading?<LoadingState label="Loading requests for review…"/>:
      !leave.length&&!submissions.length&&!attendance.length?<section className="panel"><EmptyState title="No requests are waiting">Requests from your reporting team will appear here.</EmptyState></section>:
      <div className="ess-approval-grid">
        {canAttendance&&<section className="panel">
          <div className="section-heading"><div><h2>Daily attendance submissions</h2><p>{submissions.length} awaiting review</p></div><ClipboardCheck size={17}/></div>
          {!submissions.length?<EmptyState title="No pending attendance submissions">Daily punch submissions from your team will appear here.</EmptyState>:
            <div className="ess-approval-list">{submissions.map(item=><article key={item.id}>
              <div><strong>{item.full_name}</strong><small>{item.employee_code} · {item.work_date.slice(0,10)}</small><small>Worked {formatHours(item.worked_minutes)} · Status: {item.status.replaceAll("_"," ")}{item.session_count&&item.session_count>1?` · ${item.session_count} sessions`:""}</small></div>
              <label>Comment (optional)<textarea rows={2} value={notes[`submission:${item.id}`]??""} onChange={event=>setNotes(current=>({...current,[`submission:${item.id}`]:event.target.value}))}/></label>
              <div className="button-row">
                <button className="secondary-button" disabled={busy===`submission:${item.id}`} onClick={()=>void review("submission",item.id,"rejected")}>Reject</button>
                <button className="primary-button" disabled={busy===`submission:${item.id}`} onClick={()=>void review("submission",item.id,"approved")}><Check size={15}/>Approve</button>
              </div>
            </article>)}</div>}
        </section>}
        {canLeave&&<section className="panel">
          <div className="section-heading"><div><h2>Leave requests</h2><p>{leave.length} awaiting review</p></div><ClipboardCheck size={17}/></div>
          {!leave.length?<EmptyState title="No pending leave requests">Your team has no leave requests waiting for a decision.</EmptyState>:
            <div className="ess-approval-list">{leave.map(item=><article key={item.id}>
              <div><strong>{item.full_name}</strong><small>{item.employee_code} · {item.leave_type}</small><small>{item.starts_on.slice(0,10)} – {item.ends_on.slice(0,10)}</small><p>{item.reason}</p></div>
              <label>Decision note (optional)<textarea rows={2} value={notes[`leave:${item.id}`]??""} onChange={event=>setNotes(current=>({...current,[`leave:${item.id}`]:event.target.value}))}/></label>
              <div className="button-row">
                <button className="secondary-button" disabled={busy===`leave:${item.id}`} onClick={()=>void review("leave",item.id,"rejected")}>Decline</button>
                <button className="primary-button" disabled={busy===`leave:${item.id}`} onClick={()=>void review("leave",item.id,"approved")}><Check size={15}/>Approve</button>
              </div>
            </article>)}</div>}
        </section>}
        {canAttendance&&<section className="panel">
          <div className="section-heading"><div><h2>Attendance corrections</h2><p>{attendance.length} awaiting review</p></div><ClipboardCheck size={17}/></div>
          {!attendance.length?<EmptyState title="No pending attendance corrections">Your team has no attendance corrections waiting for a decision.</EmptyState>:
            <div className="ess-approval-list">{attendance.map(item=><article key={item.id}>
              <div><strong>{item.full_name}</strong><small>{item.employee_code} · {item.work_date.slice(0,10)}</small><small>Requested status: {item.requested_status.replaceAll("_"," ")}</small><p>{item.reason}</p></div>
              <label>Decision note (optional)<textarea rows={2} value={notes[`attendance:${item.id}`]??""} onChange={event=>setNotes(current=>({...current,[`attendance:${item.id}`]:event.target.value}))}/></label>
              <div className="button-row">
                <button className="secondary-button" disabled={busy===`attendance:${item.id}`} onClick={()=>void review("attendance",item.id,"rejected")}>Decline</button>
                <button className="primary-button" disabled={busy===`attendance:${item.id}`} onClick={()=>void review("attendance",item.id,"approved")}><Check size={15}/>Approve</button>
              </div>
            </article>)}</div>}
        </section>}
      </div>}
  </>;
}
