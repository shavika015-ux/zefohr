import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CirclePlus, Pencil, PowerOff, RefreshCw, Search, X } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";

type Kind="countries"|"states"|"cities"|"banks"|"location_codes";
type RecordRow=Record<string,unknown>&{id:string;code:string;name:string;status:"active"|"inactive";updated_at:string};
type Page={items:RecordRow[];total:number;page:number;page_size:number};
type Fields={name:string;label:string;required?:boolean;type?:"select"|"text";options?:RecordRow[]};
const labels:Record<Kind,string>={countries:"Countries",states:"States",cities:"Cities",banks:"Banks",location_codes:"Location codes"};
const parentKind:Partial<Record<Kind,Kind>>={states:"countries",cities:"states"};
const parentField:Partial<Record<Kind,string>>={states:"country_id",cities:"state_id"};
const emptyForm=(kind:Kind):Record<string,string>=>{
  const common={code:"",name:"",status:"active"};
  if(kind==="states")return {...common,country_id:""};
  if(kind==="cities")return {...common,state_id:"",district:"",pincode_prefix:""};
  if(kind==="banks")return {...common,ifsc_prefix:"",swift_code:"",advice_format:""};
  return common;
};
const formFields=(kind:Kind,parents:RecordRow[]):Fields[]=>{
  const parent=parentKind[kind];
  if(kind==="location_codes")return [
    {name:"code",label:"Location code",required:true},
    {name:"status",label:"Status",type:"select",options:[{id:"active",code:"active",name:"Active",status:"active",updated_at:""},{id:"inactive",code:"inactive",name:"Inactive",status:"inactive",updated_at:""}]},
  ];
  return [
    ...(parent?[{name:parentField[kind]!,label:parent==="countries"?"Country":"State",required:true,type:"select" as const,options:parents}]:[]),
    {name:"code",label:kind==="countries"?"ISO / country code":"Code",required:true},
    {name:"name",label:kind==="banks"?"Bank name":`${labels[kind].slice(0,-1)} name`,required:true},
    ...(kind==="cities"?[{name:"district",label:"District"},{name:"pincode_prefix",label:"PIN prefix"}]:[]),
    ...(kind==="banks"?[{name:"ifsc_prefix",label:"IFSC prefix"},{name:"swift_code",label:"SWIFT code"},{name:"advice_format",label:"Bank advice format"}]:[]),
    {name:"status",label:"Status",type:"select",options:[{id:"active",code:"active",name:"Active",status:"active",updated_at:""},{id:"inactive",code:"inactive",name:"Inactive",status:"inactive",updated_at:""}]},
  ];
};
const nameForParent=(row:RecordRow,kind:Kind)=>kind==="states"?`${row.name} · ${row.code}`:row.name;

export function ReferenceMastersPage({initialKind="countries",payrollAccess=false}:{initialKind?:Kind;payrollAccess?:boolean}){
  const [kind,setKind]=useState<Kind>(initialKind);
  const [data,setData]=useState<Page|null>(null);
  const [parents,setParents]=useState<RecordRow[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [search,setSearch]=useState("");
  const [query,setQuery]=useState("");
  const [parentFilter,setParentFilter]=useState("");
  const [page,setPage]=useState(1);
  const [editing,setEditing]=useState<RecordRow|"new"|null>(null);
  const [form,setForm]=useState<Record<string,string>>(emptyForm("countries"));

  const pathForKind=(target:Kind)=>payrollAccess&&target==="banks"
    ?"/hrms/payroll/setup/banks":`/hrms/reference-masters/${target}`;
  const load=useCallback(async()=>{
    setLoading(true);setError("");
    try{
      const params=new URLSearchParams({page:String(page),page_size:"25",status:"all"});
      if(query)params.set("search",query);
      if(parentFilter)params.set("parent_id",parentFilter);
      const result=await api<Page>(`${pathForKind(kind)}?${params}`);
      setData(result);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load reference records.");}
    finally{setLoading(false);}
  },[kind,page,query,parentFilter,payrollAccess]);

  const loadParents=useCallback(async()=>{
    const target=parentKind[kind];
    if(!target){setParents([]);return;}
    try{
      const result=await api<Page>(`/hrms/reference-masters/${target}?${new URLSearchParams({page:"1",page_size:"100",status:"active"})}`);
      setParents(result.items);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load parent options.");}
  },[kind]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{setPage(1);setQuery("");setParentFilter("");setEditing(null);setForm(emptyForm(kind));void loadParents();},[kind,loadParents]);

  const fields=useMemo(()=>formFields(kind,parents),[kind,parents]);
  const openNew=()=>{setForm(emptyForm(kind));setEditing("new");setError("");setNotice("");};
  const openEdit=(row:RecordRow)=>{const next=emptyForm(kind);for(const key of Object.keys(next))next[key]=String(row[key]??"");setForm(next);setEditing(row);setError("");setNotice("");};
  const save=async(event:FormEvent)=>{
    event.preventDefault();if(!editing)return;
    setBusy(true);setError("");setNotice("");
    try{
      const body:Record<string,unknown>={...form};
      if(kind==="location_codes")body.name=form.code;
      for(const key of ["district","pincode_prefix","ifsc_prefix","swift_code","advice_format"])if(body[key]==="")body[key]=null;
      const path=`${pathForKind(kind)}${editing==="new"?"":`/${editing.id}`}`;
      await api(path,{method:editing==="new"?"POST":"PATCH",body:JSON.stringify(body)});
      setNotice(editing==="new"?`${labels[kind].slice(0,-1)} added.`:`${labels[kind].slice(0,-1)} updated.`);
      setEditing(null);await load();await loadParents();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save this record.");}
    finally{setBusy(false);}
  };
  const deactivate=async(row:RecordRow)=>{
    if(!window.confirm(`Deactivate ${row.name}? This does not delete the record.`))return;
    setBusy(true);setError("");setNotice("");
    try{await api(`${pathForKind(kind)}/${row.id}/deactivate`,{method:"POST",body:"{}"});setNotice(`${row.name} deactivated.`);await load();await loadParents();}
    catch(problem){setError(problem instanceof Error?problem.message:"Could not deactivate this record.");}
    finally{setBusy(false);}
  };
  const seedLocationCodes=async()=>{
    setBusy(true);setError("");setNotice("");
    try{
      const result=await api<{created:number;matched:number;total:number}>("/hrms/reference-masters/location_codes/seed-defaults",{method:"POST",body:"{}"});
      setNotice(`Added ${result.created} location codes; ${result.total} codes are now in the master.`);
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not add the default location codes.");}
    finally{setBusy(false);}
  };

  const rowParent=(row:RecordRow)=>kind==="cities"?`${row.parent_name??"—"}${row.country_name?` · ${row.country_name}`:""}`:kind==="states"?String(row.parent_name??"—"):"";
  const columns=kind==="states"?["code","name","parent_name","status"]:kind==="cities"?["code","name","parent_name","country_name","district","pincode_prefix","status"]:kind==="banks"?["code","name","ifsc_prefix","swift_code","advice_format","status"]:kind==="location_codes"?["code","status","is_used"]:["code","name","status"];
  const columnLabel:Record<string,string>={code:kind==="location_codes"?"Location code":"Code",name:kind==="banks"?"Bank":"Name",parent_name:kind==="states"?"Country":"State",country_name:"Country",district:"District",pincode_prefix:"PIN prefix",ifsc_prefix:"IFSC prefix",swift_code:"SWIFT",advice_format:"Advice format",status:"Status",is_used:"Assignment"};

  return <div className="mp-root">
    <PageHeading title="Reference masters" description="Maintain tenant-owned country, state, city, bank, and location-code lists." action={kind==="location_codes"
      ?<button className="primary-button" disabled={busy} onClick={()=>void seedLocationCodes()}><CirclePlus size={15}/>Add default 100 codes</button>
      :<button className="primary-button" onClick={openNew}><CirclePlus size={15}/>Add {labels[kind].slice(0,-1)}</button>}/>
    <div className="team-access-tabs" role="tablist" aria-label="Reference master types">
      {(Object.keys(labels) as Kind[]).map(item=><button key={item} role="tab" aria-selected={kind===item} className={kind===item?"active":""} onClick={()=>setKind(item)}>{labels[item]}</button>)}
    </div>
    <p className="mp-hint">{kind==="location_codes"?"Default codes start at LOC-0001 and continue until 100 unique codes are available; existing codes are skipped. Codes already assigned to locations cannot be changed or deactivated.":"Countries own states; states own cities. Banks are independent. Deactivation is reversible and records are not deleted."}</p>
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {editing&&<section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>{editing==="new"?`Add ${labels[kind].slice(0,-1)}`:`Edit ${editing.name}`}</h2><p>Changes are recorded in the master audit history.</p></div><button className="icon-button" aria-label="Close form" onClick={()=>setEditing(null)}><X size={16}/></button></div>
      <form className="hr-form-grid" onSubmit={(event)=>void save(event)}>
        {fields.map(field=><label key={field.name}>{field.label}
          {field.type==="select"?<select required={field.required} value={form[field.name]??""} onChange={event=>setForm(current=>({...current,[field.name]:event.target.value}))}>
            <option value="">Choose {field.label.toLowerCase()}</option>
            {(field.options??[]).map(option=><option key={option.id} value={option.id}>{field.name===parentField[kind]?nameForParent(option,kind):option.name}</option>)}
          </select>:<input required={field.required} maxLength={160} value={form[field.name]??""} onChange={event=>setForm(current=>({...current,[field.name]:event.target.value}))}/>}
        </label>)}
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{busy?"Saving…":"Save"}</button><button type="button" className="secondary-button" disabled={busy} onClick={()=>setEditing(null)}>Cancel</button></div>
      </form>
    </section>}
    <form className="hr-toolbar" role="search" onSubmit={event=>{event.preventDefault();setQuery(search.trim());setPage(1);}}>
      <label className="hr-search"><Search size={16}/><input aria-label={`Search ${labels[kind]}`} placeholder={`Search ${labels[kind].toLowerCase()}`} value={search} onChange={event=>setSearch(event.target.value)}/></label>
      {parentKind[kind]&&<label>{parentKind[kind]==="countries"?"Country":"State"}<select value={parentFilter} onChange={event=>{setParentFilter(event.target.value);setPage(1);}}><option value="">All</option>{parents.map(parent=><option key={parent.id} value={parent.id}>{nameForParent(parent,kind)}</option>)}</select></label>}
      <button className="secondary-button"><Search size={14}/>Search</button><button type="button" className="secondary-button" disabled={loading} onClick={()=>void load()}><RefreshCw size={14}/>Refresh</button>
    </form>
    {loading&&!data?<LoadingState label={`Loading ${labels[kind].toLowerCase()}…`}/>:!data?<section className="panel"><EmptyState title="Reference records are unavailable">Try refreshing the list.</EmptyState><button className="secondary-button" onClick={()=>void load()}>Retry</button></section>:data.items.length===0?<section className="panel"><EmptyState title={`No ${labels[kind].toLowerCase()} found`}>Add an item or adjust the search filters.</EmptyState><button className="primary-button" onClick={openNew}><CirclePlus size={14}/>Add {labels[kind].slice(0,-1)}</button></section>:
      <div className="table-scroll hr-table-scroll"><table className="hr-table"><thead><tr>{columns.map(column=><th key={column}>{columnLabel[column]??column}</th>)}<th>Updated</th><th>Actions</th></tr></thead><tbody>
        {data.items.map(row=><tr key={row.id}>{columns.map(column=><td key={column}>{column==="status"?<span className={`hr-status ${row.status}`}>{row.status}</span>:column==="parent_name"?rowParent(row):column==="is_used"?row.is_used?"Assigned":"Available":String(row[column]??"—")}</td>)}<td>{new Intl.DateTimeFormat("en-IN",{dateStyle:"medium"}).format(new Date(row.updated_at))}</td><td><div className="mp-row-actions"><button className="secondary-button compact-button" disabled={busy||Boolean(row.is_used)} onClick={()=>openEdit(row)}><Pencil size={13}/>Edit</button>{row.status==="active"&&!row.is_used&&<button className="secondary-button compact-button" disabled={busy} onClick={()=>void deactivate(row)}><PowerOff size={13}/>Deactivate</button>}</div></td></tr>)}
      </tbody></table></div>}
    {data&&<div className="mp-pager"><span>{data.total} records</span><div><button className="secondary-button compact-button" disabled={page<=1||loading} onClick={()=>setPage(value=>value-1)}>Previous</button><span>Page {page} of {Math.max(1,Math.ceil(data.total/data.page_size))}</span><button className="secondary-button compact-button" disabled={page>=Math.ceil(data.total/data.page_size)||loading} onClick={()=>setPage(value=>value+1)}>Next</button></div></div>}
  </div>;
}
