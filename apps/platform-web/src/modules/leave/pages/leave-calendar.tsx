import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Check, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { LeaveHistory } from "./leave-history";

type LeaveType={code:string;name:string};
type CalendarItem={
  id:string;employee_id:string;leave_type:string;starts_on:string;ends_on:string;
  reason:string;status:"pending"|"approved";employee_code:string;full_name:string;
  department_name:string|null;
};
type CalendarResponse={from:string;to:string;timezone:string;items:CalendarItem[]};
const isoDate=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
const monthTitle=(date:Date)=>new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric"}).format(date);
const visibleDate=(value:string)=>new Intl.DateTimeFormat("en-IN",{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(`${value.slice(0,10)}T00:00:00Z`));

export function LeaveCalendarPage(){
  const session=useSession();
  const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [types,setTypes]=useState<LeaveType[]>([]);
  const [items,setItems]=useState<CalendarItem[]>([]);
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [notEnabled,setNotEnabled]=useState(false);
  const canReview=Boolean(session.user&&["owner","admin","hr_admin","manager"].includes(session.user.role));
  const from=isoDate(month);
  const to=isoDate(new Date(month.getFullYear(),month.getMonth()+1,0));

  const load=async()=>{
    setLoading(true);setError("");setNotEnabled(false);
    try{
      const typePath=session.user?.role==="manager"?"/hrms/leave/my/types":"/hrms/leave/types";
      const [categoryList,calendar]=await Promise.all([
        api<{items:LeaveType[]}>(typePath),
        api<CalendarResponse>(`/hrms/leave/calendar?from=${from}&to=${to}`),
      ]);
      setTypes(categoryList.items);setItems(calendar.items);
    }catch(problem){
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load the leave calendar.");
    }finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[from,to,session.user?.role]);

  const days=useMemo(()=>{
    const offset=(new Date(month.getFullYear(),month.getMonth(),1).getDay()+6)%7;
    const monthLength=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    return Array.from({length:Math.ceil((offset+monthLength)/7)*7},(_,index)=>{
      const day=index-offset+1;
      return day<1||day>monthLength?null:new Date(month.getFullYear(),month.getMonth(),day);
    });
  },[month]);
  const requestsForDay=(date:Date)=>items.filter(item=>item.starts_on.slice(0,10)<=isoDate(date)&&item.ends_on.slice(0,10)>=isoDate(date));
  const typeName=(code:string)=>types.find(type=>type.code===code)?.name||code.replaceAll("_"," ");

  const decide=async(item:CalendarItem,status:"approved"|"rejected")=>{
    setBusy(item.id);setError("");setNotice("");
    try{
      await api(`/hrms/leave/requests/${item.id}/review`,{method:"PATCH",body:JSON.stringify({
        status,decision_note:notes[item.id]?.trim()||null,
      })});
      setNotice(status==="approved"?"Leave request approved.":"Leave request declined.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update this leave request.");}
    finally{setBusy("");}
  };

  return <div className="hrms-page">
    <PageHeading title="Leave calendar" description={session.user?.role==="manager"?"Upcoming leave for you and your reporting team.":"Upcoming leave across the workspace."}/>
    {error&&<div className="hr-alert error" role="alert">{error}</div>}
    {notice&&<div className="hr-alert success" role="status">{notice}</div>}
    {notEnabled?<section className="panel"><EmptyState title="Leave is not enabled">Ask your workspace owner to enable the Leave module.</EmptyState></section>:
    <section className="panel leave-calendar-panel">
      <div className="leave-calendar-toolbar">
        <div><CalendarDays size={18}/><div><strong>{monthTitle(month)}</strong><small>{items.length} upcoming request{items.length===1?"":"s"}</small></div></div>
        <div className="leave-calendar-month-actions">
          <button className="icon-button" aria-label="Previous month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={17}/></button>
          <button className="secondary-button" onClick={()=>setMonth(new Date(new Date().getFullYear(),new Date().getMonth(),1))}>This month</button>
          <button className="icon-button" aria-label="Next month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={17}/></button>
        </div>
      </div>
      {loading?<LoadingState label="Loading calendar…"/>:<>
        <div className="leave-calendar-grid" role="grid" aria-label={`${monthTitle(month)} leave calendar`}>
          {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day=><div className="leave-calendar-weekday" role="columnheader" key={day}>{day}</div>)}
          {days.map((date,index)=>{
            if(!date)return <div key={`blank-${index}`} className="leave-calendar-day blank" aria-hidden="true"/>;
            const dayItems=requestsForDay(date);
            return <div key={isoDate(date)} className={`leave-calendar-day ${dayItems.length?"has-leave":""}`} role="gridcell" aria-label={`${isoDate(date)}, ${dayItems.length} leave requests`}>
              <span className="leave-calendar-day-number">{date.getDate()}</span>
              <div className="leave-calendar-day-events">{dayItems.slice(0,2).map(item=><span className={`leave-calendar-chip ${item.status}`} title={`${item.full_name} · ${typeName(item.leave_type)}`} key={item.id}>{item.full_name.split(" ")[0]}</span>)}{dayItems.length>2&&<small>+{dayItems.length-2} more</small>}</div>
            </div>;
          })}
        </div>
        {items.length===0?<EmptyState title="No upcoming leave this month">Approved and pending requests will appear on the calendar.</EmptyState>:
          <div className="leave-calendar-request-list">{items.map(item=><article className="leave-calendar-request" key={item.id}>
            <div className="leave-calendar-date-rail"><strong>{visibleDate(item.starts_on)}</strong>{item.ends_on.slice(0,10)!==item.starts_on.slice(0,10)&&<span>to {visibleDate(item.ends_on)}</span>}</div>
            <div className="leave-calendar-request-main">
              <div className="leave-calendar-request-heading"><strong>{item.full_name}</strong><span className={`hr-status ${item.status}`}>{item.status==="pending"?"Pending":"Approved"}</span></div>
              <p>{typeName(item.leave_type)} · {item.employee_code}{item.department_name?` · ${item.department_name}`:""}</p>
              <small>{item.reason}</small>
              {item.status==="pending"&&canReview&&<label className="leave-calendar-note">Decision note (optional)<input value={notes[item.id]||""} onChange={event=>setNotes({...notes,[item.id]:event.target.value})} maxLength={1000}/></label>}
              <div className="leave-calendar-request-actions"><LeaveHistory requestId={item.id}/>{item.status==="pending"&&canReview&&<><button className="secondary-button" disabled={busy===item.id} onClick={()=>void decide(item,"approved")}><Check size={13}/>Approve</button><button className="secondary-button danger-button" disabled={busy===item.id} onClick={()=>void decide(item,"rejected")}><X size={13}/>Decline</button></>}</div>
            </div>
          </article>)}</div>}
      </>}
    </section>}
  </div>;
}
