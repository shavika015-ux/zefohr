import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CalendarCheck2, CirclePlus, Clock3, Download, Edit3, FileSpreadsheet, List, Search, Table2, UploadCloud, X } from "lucide-react";
import { ApiError, api, apiResponse, downloadBlob } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type Employee = { id:string; employee_code:string; full_name:string; status:string; job_title:string|null; department_name:string|null };
type EmployeesPage = { items:Employee[]; next_cursor:string|null };
type RecordStatus = "present"|"absent"|"half_day"|"work_from_home"|"on_leave";
type AttendanceRecord = {
  id:string; employee_id:string; employee_code:string; full_name:string; job_title:string|null;
  department_name:string|null; work_date:string; status:RecordStatus; check_in_at:string|null;
  check_out_at:string|null; note:string|null; capture_method?:"manual"|"excel_import";
};
type AttendanceRecordsPage = { items:AttendanceRecord[]; has_more?:boolean };
type Summary = { work_date:string; active_employees:number; present:number; absent:number; half_day:number; on_leave:number; marked:number };
type Form = { employee_id:string; work_date:string; status:RecordStatus; check_in_at:string; check_out_at:string; note:string };
type ImportRow = {
  row:number; employee_code:string; employee_name?:string; work_date:string; status:string;
  check_in_time:string|null; check_out_time:string|null; note:string|null; errors:string[];
};
type ImportPreview = { valid:boolean; total:number; month:string|null; rows:ImportRow[] };
const statuses:RecordStatus[]=["present","absent","half_day","work_from_home","on_leave"];
const statusName:Record<RecordStatus,string>={present:"Present",absent:"Absent",half_day:"Half day",work_from_home:"Work from home",on_leave:"On leave"};
const today=(timeZone="Asia/Kolkata")=>new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const toInput=(value:string|null)=>{
  if(!value)return "";
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(value));
  const part=(type:Intl.DateTimeFormatPartTypes)=>parts.find(item=>item.type===type)?.value??"";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
};
const toIso=(value:string)=>value?new Date(`${value}:00+05:30`).toISOString():null;
const clock=(value:string|null)=>value?new Intl.DateTimeFormat("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"}).format(new Date(value)):"—";

export function AttendancePage(){
  const [fromDate,setFromDate]=useState(today());const [toDate,setToDate]=useState(today());const [records,setRecords]=useState<AttendanceRecord[]>([]);
  const [appliedRange,setAppliedRange]=useState({from:today(),to:today()});const [view,setView]=useState<"list"|"table">("list");
  const [hasMore,setHasMore]=useState(false);
  const [employees,setEmployees]=useState<Employee[]>([]);const [summary,setSummary]=useState<Summary|null>(null);
  const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);const [error,setError]=useState("");
  const [notEnabled,setNotEnabled]=useState(false);const [search,setSearch]=useState("");
  const [showForm,setShowForm]=useState(false);const [editing,setEditing]=useState<AttendanceRecord|null>(null);
  const [notice,setNotice]=useState("");const [form,setForm]=useState<Form>({employee_id:"",work_date:today(),status:"present",check_in_at:"",check_out_at:"",note:""});
  const [showImport,setShowImport]=useState(false);const [importFile,setImportFile]=useState<File|null>(null);
  const [importPreview,setImportPreview]=useState<ImportPreview|null>(null);const [importBusy,setImportBusy]=useState(false);
  const isSingleDay=appliedRange.from===appliedRange.to;
  const workDate=appliedRange.to;
  const recordByEmployee=useMemo(()=>new Map(records.map(item=>[item.employee_id,item])),[records]);
  const filteredEmployees=useMemo(()=>employees.filter((item)=>item.status!=="terminated"&&(!search||`${item.full_name} ${item.employee_code} ${item.department_name??""}`.toLowerCase().includes(search.toLowerCase()))),[employees,search]);
  const filteredRecords=useMemo(()=>records.filter((item)=>!search||`${item.full_name} ${item.employee_code} ${item.department_name??""} ${item.job_title??""}`.toLowerCase().includes(search.toLowerCase())),[records,search]);
  const load=async(from=fromDate,to=toDate)=>{
    setLoading(true);setError("");setNotEnabled(false);setSummary(null);setRecords([]);
    try{
      if(from>to)throw new Error("From date must be on or before To date.");
      const [day,marked,team]=await Promise.all([
        from===to?api<Summary>(`/hrms/attendance/summary?work_date=${encodeURIComponent(from)}`):Promise.resolve(null),
        api<AttendanceRecordsPage>(`/hrms/attendance/records?from_date=${encodeURIComponent(from)}&to_date=${encodeURIComponent(to)}&limit=1000`),
        api<EmployeesPage>("/hrms/core/employees?limit=100"),
      ]);
      setSummary(day);setRecords(marked.items);setHasMore(Boolean(marked.has_more));setEmployees(team.items);setAppliedRange({from,to});
    }catch(problem){
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load attendance.");
    }finally{setLoading(false);}
  };
  useEffect(()=>{
    let active=true;
    void api<{settings:{timezone:string}}>("/hrms/work-schedule")
      .then((schedule)=>{
        if(!active)return;
        const currentDate=today(schedule.settings.timezone);
        setFromDate(currentDate);setToDate(currentDate);
        setForm((current)=>({...current,work_date:currentDate}));
        void load(currentDate,currentDate);
      })
      .catch(()=>{if(active)void load();});
    return()=>{active=false;};
  },[]);
  const start=(employee?:Employee,record?:AttendanceRecord)=>{
    setEditing(record??null);setNotice("");setError("");
    setForm(record?{employee_id:record.employee_id,work_date:record.work_date.slice(0,10),status:record.status,check_in_at:toInput(record.check_in_at),check_out_at:toInput(record.check_out_at),note:record.note??""}:{employee_id:employee?.id??"",work_date:workDate,status:"present",check_in_at:"",check_out_at:"",note:""});
    setShowForm(true);
  };
  const save=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");
    try{
      const body={employee_id:form.employee_id,work_date:form.work_date,status:form.status,check_in_at:toIso(form.check_in_at),check_out_at:toIso(form.check_out_at),note:form.note.trim()||null};
      await api(editing?`/hrms/attendance/records/${editing.id}`:"/hrms/attendance/records",{method:editing?"PATCH":"POST",body:JSON.stringify(body)});
      setShowForm(false);setEditing(null);setNotice(editing?"Attendance updated.":"Attendance recorded.");await load(appliedRange.from,appliedRange.to);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save attendance.");}
    finally{setBusy(false);}
  };
  const downloadImportTemplate=async(format:"xlsx"|"csv")=>{
    setError("");setNotice("");
    try{
      const response=await apiResponse(`/hrms/attendance/import/template?format=${format}`);
      downloadBlob(await response.blob(),`attendance-monthly-import-template.${format}`);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not download the attendance template.");}
  };
  const previewImport=async()=>{
    if(!importFile){setError("Choose an Excel or CSV attendance file first.");return;}
    if(importFile.size>2*1024*1024){setError("The attendance file must be 2 MB or smaller.");return;}
    setImportBusy(true);setError("");setNotice("");setImportPreview(null);
    try{
      const result=await api<ImportPreview>("/hrms/attendance/import/preview",{
        method:"POST",
        headers:{"Content-Type":"application/octet-stream","X-File-Name":encodeURIComponent(importFile.name)},
        body:importFile,
      });
      setImportPreview(result);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not validate the attendance file.");}
    finally{setImportBusy(false);}
  };
  const commitImport=async()=>{
    if(!importFile||!importPreview?.valid)return;
    setImportBusy(true);setError("");setNotice("");
    try{
      const result=await api<{imported:number;month:string}>("/hrms/attendance/import/commit",{
        method:"POST",
        headers:{"Content-Type":"application/octet-stream","X-File-Name":encodeURIComponent(importFile.name)},
        body:importFile,
      });
      setNotice(`Imported ${result.imported} attendance rows for ${result.month}.`);
      setImportFile(null);setImportPreview(null);
       await load(appliedRange.from,appliedRange.to);
    }catch(problem){setError(problem instanceof Error?problem.message:"Attendance import failed.");}
    finally{setImportBusy(false);}
  };
  if(notEnabled)return <><PageHeading title="Attendance" description="Daily time records for your workspace."/><section className="state-panel"><span className="state-icon"><CalendarCheck2 size={25}/></span><h2>Attendance isn’t enabled</h2><p>This workspace’s current plan doesn’t include Attendance. Ask the account owner to review the available plans.</p></section></>;
  return <>
    <PageHeading title="Attendance" description="Review daily attendance and keep team time records current." action={<button className="primary-button" onClick={()=>start()}><CirclePlus size={16}/>Record attendance</button>}/>
    {notice&&<p className="success-banner" role="status">{notice}</p>}{error&&<p className="error-banner" role="alert">{error}</p>}
    {summary&&<div className="hr-stat-grid attendance-stats"><div className="hr-stat-card"><span>Active team</span><strong>{summary.active_employees}</strong></div><div className="hr-stat-card"><span>Present</span><strong>{summary.present}</strong></div><div className="hr-stat-card"><span>Absent</span><strong>{summary.absent}</strong></div><div className="hr-stat-card"><span>On leave</span><strong>{summary.on_leave}</strong></div></div>}
     <div className="hr-toolbar attendance-toolbar">
       <label>From date<input aria-label="Attendance from date" type="date" value={fromDate} onChange={e=>setFromDate(e.target.value)}/></label>
       <label>To date<input aria-label="Attendance to date" type="date" value={toDate} onChange={e=>setToDate(e.target.value)}/></label>
       <label className="hr-search"><Search size={16}/><input aria-label="Search attendance" placeholder="Search employees" value={search} onChange={e=>setSearch(e.target.value)}/></label>
       <button className="secondary-button" onClick={()=>void load(fromDate,toDate)} disabled={loading||!fromDate||!toDate||fromDate>toDate}>Apply</button>
       <div className="attendance-view-toggle" role="group" aria-label="Attendance display">
         <button type="button" className={view==="list"?"selected":""} aria-pressed={view==="list"} onClick={()=>setView("list")}><List size={15}/><span>List</span></button>
         <button type="button" className={view==="table"?"selected":""} aria-pressed={view==="table"} onClick={()=>setView("table")}><Table2 size={15}/><span>Table</span></button>
       </div>
       <button className="secondary-button" type="button" onClick={()=>{setShowImport(!showImport);setImportPreview(null);setError("");}}><UploadCloud size={14}/>{showImport?"Close monthly import":"Import a month"}</button>
     </div>
     {fromDate&&toDate&&fromDate>toDate&&<p className="error-banner" role="alert">From date must be on or before To date.</p>}
    {showImport&&<section className="panel hr-form-panel attendance-import-panel">
      <div className="section-heading"><div><h2>Import monthly attendance</h2><p>Upload one month at a time. Existing records are never overwritten. The Excel template includes a field guide; the required fields are employee_code, work_date, and status.</p><p>Optional: check_in_time, check_out_time (enter both or leave both blank), and note.</p></div><FileSpreadsheet size={20}/></div>
      <div className="attendance-import-help">
        <p>Use columns: <code>employee_code</code>, <code>work_date</code>, <code>status</code>, <code>check_in_time</code>, <code>check_out_time</code>, <code>note</code>.</p>
        <p>Dates use YYYY-MM-DD; times use HH:mm. Supported statuses: present, absent, half_day, work_from_home, on_leave. Overnight check-outs are treated as next-day.</p>
        <div className="hr-form-actions"><button className="secondary-button" type="button" disabled={importBusy} onClick={()=>void downloadImportTemplate("xlsx")}><Download size={14}/>Excel template</button><button className="secondary-button" type="button" disabled={importBusy} onClick={()=>void downloadImportTemplate("csv")}><Download size={14}/>CSV template</button></div>
      </div>
      <div className="hr-form-grid">
        <label className="hr-full-field">Attendance workbook<input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={(event)=>{setImportFile(event.target.files?.[0]??null);setImportPreview(null);setError("");}}/></label>
        <div className="hr-form-actions"><button className="secondary-button" type="button" disabled={!importFile||importBusy} onClick={()=>void previewImport()}>{importBusy?"Checking…":"Validate file"}</button>
          {importPreview?.valid&&<button className="primary-button" type="button" disabled={importBusy} onClick={()=>void commitImport()}>{importBusy?"Importing…":`Import ${importPreview.total} rows`}</button>}</div>
      </div>
      {importPreview&&<div className="attendance-import-preview" aria-live="polite">
        <div className={`schedule-note ${importPreview.valid?"":"attendance-import-invalid"}`}><strong>{importPreview.valid?"Ready to import":"Fix the row errors before importing"}</strong><p>{importPreview.total} rows{importPreview.month?` · ${importPreview.month}`:""} · No data has been written yet.</p></div>
        <div className="attendance-import-rows">{importPreview.rows.map((row)=> <article key={row.row} className={row.errors.length?"attendance-import-row invalid":"attendance-import-row"}>
          <strong>Row {row.row} · {row.employee_name||row.employee_code||"No employee code"}</strong>
          <span>{row.work_date} · {row.status}{row.check_in_time?` · ${row.check_in_time}–${row.check_out_time}`:""}</span>
          {row.errors.length>0&&<small>{row.errors.join(" ")}</small>}
        </article>)}</div>
      </div>}
    </section>}
    {showForm&&<section className="panel hr-form-panel"><div className="section-heading"><div><h2>{editing?"Edit attendance":"Record attendance"}</h2><p>Attendance is maintained by workspace administrators.</p></div><button className="icon-button" aria-label="Close attendance form" onClick={()=>setShowForm(false)}><X size={17}/></button></div>
      <form className="hr-form-grid" onSubmit={e=>void save(e)}>
        <label>Employee<select required value={form.employee_id} onChange={e=>setForm({...form,employee_id:e.target.value})}><option value="">Select employee</option>{editing&&!employees.some(item=>item.id===editing.employee_id)&&<option value={editing.employee_id}>{editing.full_name} · {editing.employee_code}</option>}{employees.filter(item=>item.status!=="terminated").map(item=><option key={item.id} value={item.id}>{item.full_name} · {item.employee_code}</option>)}</select></label>
        <label>Work date<input required type="date" value={form.work_date} onChange={e=>setForm({...form,work_date:e.target.value})}/></label>
        <label>Attendance status<select value={form.status} onChange={e=>{const status=e.target.value as RecordStatus;setForm({...form,status,...(["absent","on_leave"].includes(status)?{check_in_at:"",check_out_at:""}:{})});}}>{statuses.map(value=><option key={value} value={value}>{statusName[value]}</option>)}</select></label>
        <label>Check-in<input type="datetime-local" value={form.check_in_at} onChange={e=>setForm({...form,check_in_at:e.target.value})}/></label>
        <label>Check-out<input type="datetime-local" value={form.check_out_at} onChange={e=>setForm({...form,check_out_at:e.target.value})}/></label>
        <label className="hr-full-field">Note (optional)<textarea maxLength={1000} rows={3} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{editing?"Save changes":"Save attendance"}</button><button type="button" className="secondary-button" onClick={()=>setShowForm(false)}>Cancel</button></div>
      </form>
    </section>}
    {loading?<LoadingState label="Loading attendance…"/>:error&&!summary&&!records.length?<section className="panel"><button className="secondary-button" onClick={()=>void load(appliedRange.from,appliedRange.to)}>Try again</button></section>:isSingleDay?filteredEmployees.length===0?<section className="panel"><EmptyState title={employees.length?"No matching employees":"No employees yet"}>{employees.length?"Try a different search.":"Add employees to the directory before recording attendance."}</EmptyState></section>:<>
      <div className="hr-list-heading"><div><strong>{filteredEmployees.length} employees</strong><span> · {workDate}</span></div></div>
      {view==="list"?<div className="attendance-list">{filteredEmployees.map(employee=>{
        const record=recordByEmployee.get(employee.id);
        return <article className="attendance-row" key={employee.id}>
          <div className="attendance-person"><span className="module-icon blue"><Clock3 size={18}/></span><div><strong>{employee.full_name}</strong><small>{employee.employee_code}{employee.department_name?` · ${employee.department_name}`:""}</small></div></div>
          <div className="attendance-meta">{record?<><span className={`hr-status ${record.status}`}>{statusName[record.status]}</span><small>{clock(record.check_in_at)} – {clock(record.check_out_at)} · {record.capture_method==="excel_import"?"Excel import":"Manual entry"}</small></>:<span className="attendance-unmarked">Not marked</span>}</div>
          <button className="secondary-button compact-button" onClick={()=>start(employee,record)}><Edit3 size={14}/>{record?"Edit":"Mark"}</button>
        </article>;
      })}</div>:<AttendanceTable records={filteredEmployees.map(employee=>({employee,record:recordByEmployee.get(employee.id)}))} onEdit={(employee,record)=>start(employee,record)}/>}
    </>:filteredRecords.length===0?<section className="panel"><EmptyState title={records.length?"No matching attendance records":"No attendance records for this period"}>{records.length?"Try a different employee search.":"Records will appear here once attendance has been marked for these dates."}</EmptyState></section>:<>
      <div className="hr-list-heading"><div><strong>{filteredRecords.length} attendance records</strong><span> · {appliedRange.from} to {appliedRange.to}{hasMore?" · Showing the first 1,000 records":""}</span></div></div>
      {view==="list"?<div className="attendance-list">{filteredRecords.map(record=><article className="attendance-row attendance-record-row" key={record.id}>
        <div className="attendance-person"><span className="module-icon blue"><Clock3 size={18}/></span><div><strong>{record.full_name}</strong><small>{record.employee_code}{record.department_name?` · ${record.department_name}`:""}{record.job_title?` · ${record.job_title}`:""}</small></div></div>
        <div className="attendance-meta"><span className={`hr-status ${record.status}`}>{statusName[record.status]}</span><small>{record.work_date.slice(0,10)} · {clock(record.check_in_at)} – {clock(record.check_out_at)} · {record.capture_method==="excel_import"?"Excel import":"Manual entry"}</small></div>
        <button className="secondary-button compact-button" onClick={()=>start(undefined,record)} aria-label={`Edit ${record.full_name} attendance for ${record.work_date.slice(0,10)}`}><Edit3 size={14}/>Edit</button>
      </article>)}</div>:<AttendanceTable records={filteredRecords.map(record=>({employee:{id:record.employee_id,employee_code:record.employee_code,full_name:record.full_name,status:"active",job_title:record.job_title,department_name:record.department_name},record}))} onEdit={(employee,record)=>start(employee,record)}/>}
    </>}
  </>;
}

function AttendanceTable({records,onEdit}:{records:{employee:Employee;record:AttendanceRecord|undefined}[];onEdit:(employee:Employee,record:AttendanceRecord|undefined)=>void}){
  return <div className="attendance-table-scroll"><table className="attendance-table">
    <caption className="sr-only">Attendance records and actions</caption>
    <thead><tr><th scope="col">Employee</th><th scope="col">Work date</th><th scope="col">Status</th><th scope="col">Check-in</th><th scope="col">Check-out</th><th scope="col">Source</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
    <tbody>{records.map(({employee,record})=><tr key={record?.id??employee.id}>
      <td><strong>{employee.full_name}</strong><small>{employee.employee_code}{employee.department_name?` · ${employee.department_name}`:""}</small></td>
      <td>{record?.work_date.slice(0,10)??"—"}</td>
      <td>{record?<span className={`hr-status ${record.status}`}>{statusName[record.status]}</span>:<span className="attendance-unmarked">Not marked</span>}</td>
      <td>{clock(record?.check_in_at??null)}</td><td>{clock(record?.check_out_at??null)}</td>
      <td>{record?(record.capture_method==="excel_import"?"Excel import":"Manual entry"):"—"}</td>
      <td><button className="secondary-button compact-button" onClick={()=>onEdit(employee,record)} aria-label={`${record?"Edit":"Mark"} attendance for ${employee.full_name}${record?` on ${record.work_date.slice(0,10)}`:""}`}><Edit3 size={14}/>{record?"Edit":"Mark"}</button></td>
    </tr>)}</tbody>
  </table></div>;
}
