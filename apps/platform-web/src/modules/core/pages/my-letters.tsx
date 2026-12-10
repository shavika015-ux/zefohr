import { useEffect, useState } from "react";
import { Download, FileText } from "lucide-react";
import { api, apiResponse, downloadBlob } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type Letter = {
  id:string;document_type_name:string;document_type_code:string;file_name:string;
  media_type:string;byte_size:number;created_at:string;
};

export function MyLettersPage() {
  const [items,setItems]=useState<Letter[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    void api<{items:Letter[]}>("/hrms/core/employees/me/letters")
      .then(result=>setItems(result.items))
      .catch(problem=>setError(problem instanceof Error?problem.message:"Could not load your letters."))
      .finally(()=>setLoading(false));
  },[]);
  const download=async(item:Letter)=>{
    setError("");
    try{
      const response=await apiResponse(`/hrms/core/employees/me/letters/${item.id}/content`);
      downloadBlob(await response.blob(),item.file_name);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not download the letter.");}
  };
  return <>
    <PageHeading title="My letters" description="View and download letters issued by your HR team."/>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {loading?<LoadingState label="Loading your letters…"/>:
      !items.length?<section className="panel"><EmptyState title="No letters are available yet">Offer, increment and experience letters issued to you will appear here.</EmptyState></section>:
      <section className="panel">
        <div className="section-heading"><div><h2>Letters issued to you</h2><p>Only your own HR-issued letters are shown.</p></div></div>
        <div className="ess-letter-list">{items.map(item=><article key={item.id}>
          <span className="module-icon blue"><FileText size={17}/></span>
          <div><strong>{item.document_type_name}</strong><small>{item.file_name} · {new Intl.DateTimeFormat("en-IN",{dateStyle:"medium"}).format(new Date(item.created_at))}</small></div>
          <button className="secondary-button" onClick={()=>void download(item)}><Download size={15}/>Download</button>
        </article>)}</div>
      </section>}
  </>;
}
