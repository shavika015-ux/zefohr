import { useEffect, useState, type ChangeEvent } from "react";
import { Check, Download, FileSpreadsheet, UploadCloud, X } from "lucide-react";
import { PageHeading } from "../../../components/workspace-layout";
import { api, apiResponse, downloadBlob } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import "./core-import.css";

type PreviewRow={row:number;label:string;action:"create"|"matched"|"failed";errors:string[]};
type PreviewSheet={name:string;total:number;rows:PreviewRow[]};
type SetupPreview={digest:string;valid:boolean;sheets:PreviewSheet[]};
type ResultRow={row:number;label:string;status:"created"|"matched"|"failed";message?:string};
type ResultSheet={name:string;created:number;matched:number;failed:number;rows:ResultRow[]};
type SetupResult={sheets:ResultSheet[];imported:number;matched:number;failed:number};

function problemMessage(problem:unknown,fallback:string){return problem instanceof Error?problem.message:fallback;}

export function CompanySetupImportPage(){
  const [file,setFile]=useState<File|null>(null);
  const [preview,setPreview]=useState<SetupPreview|null>(null);
  const [result,setResult]=useState<SetupResult|null>(null);
  const [companies,setCompanies]=useState<MasterRecord[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [busy,setBusy]=useState(false);
  const [companyBusy,setCompanyBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  useEffect(()=>{
    let active=true;
    void (async()=>{
      try{
        const all:MasterRecord[]=[];let page=1,total=Infinity;
        while(all.length<total){
          const result=await masters.list("companies",new URLSearchParams({page:String(page++),page_size:"100",status:"active",sort:"code",direction:"asc"}));
          all.push(...result.items);total=result.total;
        }
        if(active){
          const current=all.filter(item=>item.status==="active");
          setCompanies(current);
          if(current.length===1)setCompanyId(current[0]!.id);
        }
      }catch(problem){if(active)setError(problemMessage(problem,"Could not load the active companies."));}
    })();
    return()=>{active=false;};
  },[]);

  const headers=(selected:File,digest?:string)=>({
    "Content-Type":"application/octet-stream",
    "X-File-Name":encodeURIComponent(selected.name),
    "X-File-Media-Type":selected.type||"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ...(digest?{"X-Import-Digest":digest}:{})
  });
  const downloadTemplate=async()=>{
    setBusy(true);setError("");
    try{
      const response=await apiResponse("/hrms/core/imports/company-setup/template");
      downloadBlob(await response.blob(),"company-setup-template.xlsx");
    }catch(problem){setError(problemMessage(problem,"Could not download the workbook template."));}
    finally{setBusy(false);}
  };
  const downloadExistingData=async()=>{
    if(!companyId)return;
    setCompanyBusy(true);setError("");
    try{
      const response=await apiResponse(`/hrms/core/imports/company-setup/company-data?${new URLSearchParams({company_id:companyId})}`);
      const company=companies.find(item=>item.id===companyId);
      downloadBlob(await response.blob(),`company-${company?.code??"existing"}-setup.xlsx`);
    }catch(problem){setError(problemMessage(problem,"Could not download this company's existing setup data."));}
    finally{setCompanyBusy(false);}
  };
  const selectFile=async(event:ChangeEvent<HTMLInputElement>)=>{
    const selected=event.currentTarget.files?.[0]??null;
    event.currentTarget.value="";
    setFile(null);setPreview(null);setResult(null);setError("");setNotice("");
    if(!selected)return;
    if(!/\.xlsx$/i.test(selected.name)){setError("Choose the company setup .xlsx workbook.");return;}
    if(selected.size<1||selected.size>2*1024*1024){setError("Choose a workbook no larger than 2 MB.");return;}
    setBusy(true);
    try{
      const parsed=await api<SetupPreview>("/hrms/core/imports/company-setup/preview",{
        method:"POST",body:selected,headers:headers(selected)
      });
      setFile(selected);setPreview(parsed);
    }catch(problem){setError(problemMessage(problem,"Could not read this workbook. Download the template and check its sheet names and headers."));}
    finally{setBusy(false);}
  };
  const importWorkbook=async()=>{
    if(!file||!preview?.valid)return;
    setBusy(true);setError("");setNotice("");setResult(null);
    try{
      const completed=await api<SetupResult>("/hrms/core/imports/company-setup/commit",{
        method:"POST",body:file,headers:headers(file,preview.digest)
      });
      setResult(completed);
       setNotice(`${completed.imported} new record${completed.imported===1?"":"s"} appended, ${completed.matched} existing row${completed.matched===1?"":"s"} kept unchanged${completed.failed?`, ${completed.failed} need attention`:""}.`);
    }catch(problem){setError(problemMessage(problem,"The workbook could not be imported. Preview it again and review any errors."));}
    finally{setBusy(false);}
  };
  const clear=()=>{setFile(null);setPreview(null);setResult(null);setError("");setNotice("");};

  return <>
    <PageHeading title="Company setup import" description="Add company references and people from one multi-sheet Excel workbook without replacing existing records." />
    <p className="core-import-privacy"><strong>Protected fields stay out of this workbook.</strong> Do not include PAN, Aadhaar, bank details, salary, or other government identifiers. Employee rows create pending login records; no setup email is sent.</p>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    <section className="panel core-import-template">
      <div><h2>Download a workbook</h2><p>Matching existing rows are skipped and kept unchanged; new rows are appended. Existing-data downloads include work contact details, but no government IDs or payroll data.</p></div>
      <div className="core-import-template-actions">
        <label className="core-import-company-select">Company
          <select value={companyId} disabled={busy||companyBusy} onChange={event=>setCompanyId(event.target.value)}>
            <option value="">Select an active company</option>
            {companies.map(company=><option key={company.id} value={company.id}>{company.code} · {company.legal_name}</option>)}
          </select>
        </label>
        <button className="secondary-button" disabled={busy||companyBusy||!companyId} onClick={()=>void downloadExistingData()}><Download size={14}/>{companyBusy?"Preparing…":"Existing company data"}</button>
        <button className="secondary-button" disabled={busy||companyBusy} onClick={()=>void downloadTemplate()}><Download size={14}/>Blank template</button>
      </div>
    </section>
    <section className="panel core-import-picker">
      <div className="upload-mark"><UploadCloud size={20}/></div>
      <div><h2>Upload once, preview every sheet</h2><p>Use the provided .xlsx template, with up to 500 rows per tab and a 2 MB file limit.</p></div>
      <label className="primary-button upload-file-button"><FileSpreadsheet size={15}/>{busy?"Working…":"Choose workbook"}<input aria-label="Select company setup workbook" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={event=>void selectFile(event)}/></label>
    </section>
    {!preview&&<section className="panel core-import-empty"><p>Nothing is saved until you review the preview and choose Import.</p></section>}
    {preview&&file&&<>
      <div className="core-import-preview-heading">
        <div><span className="eyebrow">{result?"Import results":"Import preview"}</span><h2>{file.name}</h2><p>{preview.sheets.reduce((sum,sheet)=>sum+sheet.total,0)} rows across {preview.sheets.filter(sheet=>sheet.total).length} populated sheets</p></div>
        <button className="secondary-button" disabled={busy} onClick={clear}><X size={14}/>Clear workbook</button>
      </div>
      {preview.sheets.map(sheet=>{
        const saved=result?.sheets.find(item=>item.name===sheet.name);
        return <section className="panel core-import-fields" key={sheet.name}>
          <div className="section-heading"><div><h2>{sheet.name}</h2><p>{sheet.total} row{sheet.total===1?"":"s"}{saved?` · ${saved.created} created · ${saved.matched} matched · ${saved.failed} failed`:""}</p></div></div>
          {sheet.total? <div className="table-scroll"><table className="hr-table core-import-preview-table">
            <thead><tr><th>Excel row</th><th>Record</th><th>Review</th></tr></thead>
            <tbody>{sheet.rows.map(row=>{
              const outcome=saved?.rows.find(item=>item.row===row.row);
              const messages=outcome?.message?[outcome.message]:row.errors;
              const status=outcome?.status??row.action;
              return <tr key={`${sheet.name}-${row.row}`}><td>{row.row}</td><td>{row.label||"—"}</td><td>
                {status==="created"||status==="matched"?<span className="upload-row-ready"><Check size={13}/>{status==="matched"?"Existing record kept unchanged":"Ready / created"}</span>
                  :<span className="upload-row-error">{messages.join("; ")||"Needs attention"}</span>}
              </td></tr>;
            })}</tbody>
          </table></div>:<p>No rows in this sheet.</p>}
        </section>;
      })}
      <div className="core-import-footer">
        <p>Existing records are kept; matching rows are skipped and only new rows are appended. New company rows remain drafts; company-linked records require an active company. Unexpected save errors can leave earlier rows imported, with each result listed.</p>
        <button className="primary-button" disabled={busy||!preview.valid||Boolean(result)} onClick={()=>void importWorkbook()}>{busy?"Importing…":"Import workbook"}</button>
      </div>
    </>}
  </>;
}
