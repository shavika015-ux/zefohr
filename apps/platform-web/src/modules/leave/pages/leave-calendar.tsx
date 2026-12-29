import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Check, X } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { useSession } from "../../../lib/session";
import { EmptyState, LoadingState } from "../../../components/ui";
import { LeaveHistory } from "./leave-history";
import { dateRange, LeaveCard, LeaveHeading, LeaveMessages, LeaveRow, Person, typeLabel } from "./leave-ui";

type LeaveType={code:string;name:string};
type CalendarItem={
  id:string;employee_id:string;leave_type:string;starts_on:string;ends_on:string;
  reason:string;status:"pending"|"approved";employee_code:string;full_name:string;
  department_name:string|null;
};
type CalendarResponse={from:string;to:string;timezone:string;items:CalendarItem[]};
const isoDate=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
const monthTitle=(date:Date)=>new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric"}).format(date);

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

  const today=isoDate(new Date());
  return <div className="lv">
    <LeaveHeading title="Leave calendar" description={session.user?.role==="manager"?"Upcoming leave for you and your reporting team.":"Upcoming leave across the workspace."}/>
    <LeaveMessages notice={notice} error={error}/>
    {notEnabled?<section className="lv-card"><EmptyState title="Leave is not enabled">Ask your workspace owner to enable the Leave module.</EmptyState></section>:
    <div className="lv-split is-calendar">
      <LeaveCard title={monthTitle(month)} hint={`${items.length} upcoming request${items.length===1?"":"s"}`} action={<div className="lv-actions">
        <button className="lv-icon-button" aria-label="Previous month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={16}/></button>
        <button className="lv-button" onClick={()=>setMonth(new Date(new Date().getFullYear(),new Date().getMonth(),1))}>This month</button>
        <button className="lv-icon-button" aria-label="Next month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={16}/></button>
      </div>}>
        {loading?<LoadingState label="Loading calendar…"/>:<>
          <div className="lv-calendar" role="grid" aria-label={`${monthTitle(month)} leave calendar`}>
            {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day=><div className="lv-weekday" role="columnheader" key={day}>{day}</div>)}
            {days.map((date,index)=>{
              if(!date)return <div key={`blank-${index}`} className="lv-day is-blank" aria-hidden="true"/>;
              const dayItems=requestsForDay(date);
              return <div key={isoDate(date)} className={`lv-day ${isoDate(date)===today?"is-today":""}`} role="gridcell" aria-label={`${isoDate(date)}, ${dayItems.length} leave requests`}>
                <span>{date.getDate()}</span>
                {dayItems.slice(0,2).map(item=><i className={`is-${item.status}`} title={`${item.full_name} · ${typeLabel(types,item.leave_type)}`} key={item.id}>{item.full_name.split(" ")[0]}</i>)}
                {dayItems.length>2&&<small>+{dayItems.length-2} more</small>}
              </div>;
            })}
          </div>
          <p className="lv-legend"><i className="is-approved" aria-hidden="true"/>Approved leave<i className="is-pending" aria-hidden="true"/>Waiting for a decision</p>
        </>}
      </LeaveCard>
      <LeaveCard title="Requests this month" className="lv-list is-stacked">
        {loading?<LoadingState label="Loading requests…"/>:items.length===0?<EmptyState title="No upcoming leave this month">Approved and pending requests will appear on the calendar.</EmptyState>:
          items.map(item=><LeaveRow key={item.id} lead={<Person name={item.full_name} detail={`${item.employee_code}${item.department_name?` · ${item.department_name}`:""}`}/>}
            when={dateRange(item.starts_on,item.ends_on)} detail={typeLabel(types,item.leave_type)} reason={item.reason} status={item.status}>
            {item.status==="pending"&&canReview&&<label className="lv-decision">Decision note (optional)<input value={notes[item.id]||""} onChange={event=>setNotes({...notes,[item.id]:event.target.value})} maxLength={1000}/></label>}
            <LeaveHistory requestId={item.id}>{item.status==="pending"&&canReview&&<><button className="lv-button is-danger" disabled={busy===item.id} onClick={()=>void decide(item,"rejected")}><X size={13}/>Decline</button><button className="lv-button is-primary" disabled={busy===item.id} onClick={()=>void decide(item,"approved")}><Check size={13}/>Approve</button></>}</LeaveHistory>
          </LeaveRow>)}
      </LeaveCard>
    </div>}
  </div>;
}
