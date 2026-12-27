import { useEffect, useState } from "react";
import { Download, WalletCards } from "lucide-react";
import { ApiError, api, apiResponse, downloadBlob } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type PayslipPeriod = { run_id: string; period_start: string; period_end: string; locked_at: string };
type PayslipData = { items: PayslipPeriod[]; hidden?: boolean };
const period = (item: PayslipPeriod) => new Intl.DateTimeFormat("en-IN",{
  month:"long",year:"numeric",timeZone:"Asia/Kolkata",
}).format(new Date(`${item.period_start.slice(0,7)}-01T12:00:00Z`));
const displayDate = (value: string) => new Intl.DateTimeFormat("en-IN",{
  day:"2-digit",month:"short",year:"numeric",timeZone:"Asia/Kolkata",
}).format(new Date(`${value.slice(0,10)}T12:00:00Z`));

export function MyPayslipsPage() {
  const [data,setData]=useState<PayslipData|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [notEnabled,setNotEnabled]=useState(false);
  const [downloading,setDownloading]=useState<string|null>(null);
  useEffect(()=>{
    void api<PayslipData>("/hrms/payroll/my/periods").then((result)=>{
      setData(result);
    }).catch((problem)=>{
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load your payslips.");
    }).finally(()=>setLoading(false));
  },[]);
  const downloadPayslip=async(item:PayslipPeriod)=>{
    setDownloading(item.run_id);setError("");
    try{
      const response=await apiResponse(`/hrms/payroll/my/${encodeURIComponent(item.run_id)}/payslip`);
      downloadBlob(await response.blob(),`zefohr-payslip-${item.period_start.slice(0,7)}.pdf`);
    }catch(problem){
      setError(problem instanceof Error?problem.message:"Could not download this payslip.");
    }finally{setDownloading(null);}
  };

  return <>
    <PageHeading title="My payslips" description="Download your finalized payslips as PDF files."/>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {notEnabled?<section className="state-panel"><span className="state-icon"><WalletCards size={24}/></span><h2>Payroll isn’t enabled</h2><p>Ask your workspace owner to review the available plans.</p></section>:
      loading?<LoadingState label="Loading your payslips…"/>:
      data?.hidden?<section className="panel"><EmptyState title="Payslips are not shown here">Your company shares payslips another way. Contact payroll for a copy.</EmptyState></section>:
      !data?.items.length?<section className="panel"><EmptyState title="No finalized payslips yet">Locked payroll statements will appear here after payroll completes its approval process.</EmptyState></section>:
      <section className="panel ess-payslip-list">
        <div className="section-heading"><div><h2>Finalized periods</h2><p>Only locked payroll runs are shown.</p></div></div>
        {data.items.map((item)=>{
          const label=period(item);
          return <div className="ess-payslip-period-row" key={item.run_id}>
            <span><strong>{label}</strong><small>{displayDate(item.period_start)} – {displayDate(item.period_end)}</small></span>
            <button
              type="button"
              className="secondary-button ess-payslip-period-download"
              aria-label={`Download payslip for ${label}`}
              disabled={Boolean(downloading)}
              onClick={()=>void downloadPayslip(item)}
            >
              <Download size={13}/>{downloading===item.run_id?"Preparing…":"Download payslip"}
            </button>
          </div>;
        })}
      </section>}
  </>;
}
