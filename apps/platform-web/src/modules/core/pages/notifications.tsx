import { useEffect, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { Link } from "wouter";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type Notification = {
  id:string;category:string;title:string;message:string;href:string;
  created_at:string;read_at:string|null;
};

export function NotificationsPage() {
  const [items,setItems]=useState<Notification[]>([]);
  const [unread,setUnread]=useState(0);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const load=async()=>{
    setLoading(true);setError("");
    try{
      const result=await api<{items:Notification[];unread_count:number}>("/hrms/notifications");
      setItems(result.items);setUnread(result.unread_count);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load notifications.");}
    finally{setLoading(false);}
  };
  useEffect(()=>{void load();},[]);
  const markRead=async(id:string)=>{
    setBusy(id);setError("");
    try{
      await api(`/hrms/notifications/${id}/read`,{method:"PATCH"});
      setItems(current=>current.map(item=>item.id===id?{...item,read_at:new Date().toISOString()}:item));
      setUnread(current=>Math.max(0,current-1));
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update this notification.");}
    finally{setBusy("");}
  };
  const markAll=async()=>{
    setBusy("all");setError("");
    try{
      await api("/hrms/notifications/read-all",{method:"PATCH"});
      setItems(current=>current.map(item=>({...item,read_at:item.read_at??new Date().toISOString()})));
      setUnread(0);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update notifications.");}
    finally{setBusy("");}
  };
  return <>
    <PageHeading title="Notifications" description="Updates about requests, approvals and records available to you."
      action={unread>0?<button className="secondary-button" disabled={busy==="all"} onClick={()=>void markAll()}><CheckCheck size={15}/>Mark all read</button>:undefined}/>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {loading?<LoadingState label="Loading notifications…"/>:
      !items.length?<section className="panel"><EmptyState title="You’re all caught up">New updates from the features available to you will appear here.</EmptyState></section>:
      <section className="panel">
        <div className="section-heading"><div><h2>Recent updates</h2><p>{unread} unread</p></div><Bell size={17}/></div>
        <div className="ess-notification-list">{items.map(item=><article key={item.id} className={item.read_at?"read":"unread"}>
          <span className="ess-notification-dot" aria-hidden="true"/>
          <div className="ess-notification-copy"><strong>{item.title}</strong><p>{item.message}</p><small>{new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short"}).format(new Date(item.created_at))}</small></div>
          <div className="ess-notification-actions">
            <Link className="text-button" href={item.href} onClick={()=>{if(!item.read_at)void markRead(item.id);}}>Open</Link>
            {!item.read_at&&<button className="text-button" disabled={busy===item.id} onClick={()=>void markRead(item.id)}>Mark read</button>}
          </div>
        </article>)}</div>
      </section>}
  </>;
}
