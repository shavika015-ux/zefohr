import { useEffect, useState } from "react";
import { Download, LockKeyhole, RefreshCw } from "lucide-react";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { api, apiResponse, downloadBlob } from "../../../lib/api";
import { formatDate } from "../../../lib/types";

type SalaryEntry = {
  employee_id: string; employee_code: string; full_name: string; department_name: string | null;
  gross_amount: string; deductions_amount: string; net_amount: string; currency: string;
};
type SalaryRun = {
  run_id: string; period_start: string; period_end: string; locked_at: string;
  employee_count: number; entries: SalaryEntry[];
};
const money = (value: string, currency: string) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency, maximumFractionDigits: 2,
}).format(Number(value));
const period = (value: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${value.slice(0, 7)}-01T12:00:00+05:30`));

export function SalaryDetailsPage() {
  const [runs, setRuns] = useState<SalaryRun[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = async () => {
    setLoading(true); setError("");
    try {
      const result = await api<{ items: SalaryRun[] }>("/hrms/payroll/salary-details");
      setRuns(result.items);
      setSelected(current => result.items.some(item => item.run_id === current) ? current : result.items[0]?.run_id ?? "");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load salary details."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const run = runs.find(item => item.run_id === selected);
  const download = async () => {
    if (!run) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiResponse(`/hrms/payroll/runs/${encodeURIComponent(run.run_id)}/statement`);
      downloadBlob(await response.blob(), `zefohr-salary-${run.period_start.slice(0, 7)}.csv`);
      setNotice("Locked salary statement downloaded.");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not download the statement."); }
    finally { setBusy(false); }
  };
  return <>
    <PageHeading title="Salary Details" description="Read-only salary records from completed, locked payroll periods." action={<button className="secondary-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14}/>Refresh</button>} />
    <p className="notice-banner"><LockKeyhole size={16}/> Salary details are available only after payroll is locked. These records cannot be edited here.</p>
    {notice && <p className="success-banner" role="status">{notice}</p>}{error && <p className="error-banner" role="alert">{error}<button className="text-link" onClick={() => void load()}>Try again</button></p>}
    {loading ? <LoadingState label="Loading locked salary periods…" /> : runs.length === 0 ? <section className="panel"><EmptyState title="No locked periods yet">When an approved payroll run is locked, its employee salary details will appear here.</EmptyState></section> : <>
      <div className="hr-toolbar"><label>Payroll period<select value={selected} onChange={event => setSelected(event.target.value)}>{runs.map(item => <option key={item.run_id} value={item.run_id}>{period(item.period_start)}</option>)}</select></label>
        <button className="primary-button" onClick={() => void download()} disabled={!run || busy}><Download size={15}/>{busy ? "Preparing…" : "Download CSV"}</button></div>
      {run && <section className="panel">
        <div className="section-heading"><div><span className="hr-status locked">Locked</span><h2>{period(run.period_start)}</h2><p>{formatDate(run.period_start)} – {formatDate(run.period_end)} · Locked {formatDate(run.locked_at)} · {run.employee_count} employees</p></div></div>
        {run.entries.length === 0 ? <EmptyState title="No salary entries">This locked period contains no visible employee entries.</EmptyState> : <div className="table-scroll hr-table-scroll"><table className="hr-table"><thead><tr><th>Employee</th><th>Department</th><th>Gross</th><th>Deductions</th><th>Net pay</th></tr></thead><tbody>{run.entries.map(entry => <tr key={entry.employee_id}><td><strong>{entry.full_name}</strong><span>{entry.employee_code}</span></td><td>{entry.department_name ?? "—"}</td><td>{money(entry.gross_amount, entry.currency)}</td><td>{money(entry.deductions_amount, entry.currency)}</td><td><strong>{money(entry.net_amount, entry.currency)}</strong></td></tr>)}</tbody></table></div>}
      </section>}
    </>}
  </>;
}
