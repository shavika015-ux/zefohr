import { useState, type ReactNode } from "react";
import { History } from "lucide-react";
import { api } from "../../../lib/api";

type HistoryItem = {
  event_type: "baseline" | "submitted" | "approved" | "rejected" | "cancelled";
  previous_status: string | null;
  status: string;
  note: string | null;
  actor_name: string | null;
  created_at: string;
};

const labels: Record<HistoryItem["event_type"],string> = {
  baseline:"History tracking started",
  submitted:"Request submitted",
  approved:"Request approved",
  rejected:"Request declined",
  cancelled:"Request cancelled",
};

export function LeaveHistory({requestId,children}:{requestId:string;children?:ReactNode}) {
  const [open,setOpen]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [items,setItems]=useState<HistoryItem[]>([]);
  const load=async()=>{
    if(open){setOpen(false);return;}
    setOpen(true);setLoading(true);setError("");
    try{const result=await api<{items:HistoryItem[]}>(`/hrms/leave/requests/${requestId}/history`);setItems(result.items);}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not load approval history.");}
    finally{setLoading(false);}
  };
  return <>
    <div className="lv-row-actions">
      <button className="lv-button" type="button" aria-expanded={open} onClick={()=>void load()}><History size={13}/>{open?"Hide history":"History"}</button>
      {children}
    </div>
    {open&&<div className="lv-history" aria-live="polite">
      {loading?<small>Loading history…</small>:error?<small className="form-error">{error}</small>:items.length===0?<small>No workflow history is available.</small>:
        <ol>{items.map((item,index)=><li key={`${item.created_at}-${index}`}>
          <span className={`is-${item.event_type}`} aria-hidden="true"/>
          <div><strong>{labels[item.event_type]??item.event_type}</strong>
            <small>{item.actor_name||"Earlier system record"} · {new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short"}).format(new Date(item.created_at))}</small>
            {item.note&&<p>{item.note}</p>}
          </div>
        </li>)}</ol>}
    </div>}
  </>;
}
