import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Building2, CirclePlus, Edit3, GitBranch, List, Search, Trash2, X } from "lucide-react";
import { api } from "../../../lib/api";
import { masters, type MasterPageResult } from "../../../lib/masters";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { Link } from "wouter";
import { useSession } from "../../../lib/session";
import { AccountDialog, DialogActions, ListHead, notifySetupChanged, wantsAnother } from "../components/account-list";

type Department={
  id:string;name:string;code:string;parent_id:string|null;parent_name:string|null;archived_at:string|null;employee_count:number;
  company_id:string|null;company_name?:string|null;department_head_id?:string|null;department_head_name?:string|null;
  business_unit_id?:string|null;business_unit_name?:string|null;cost_center_id?:string|null;cost_center_name?:string|null;
  description?:string|null;effective_from?:string|null;effective_to?:string|null;cost_center_count?:number|null;
};
type Page={items:Department[];next_cursor:string|null};
type Company={id:string;code:string;legal_name:string;status:string};
type Meta={ready:boolean;validation_date:string;can_seed:boolean};
type Form={name:string;code:string;parent_id:string;company_id:string;department_head_id:string;business_unit_id:string;cost_center_id:string;description:string;effective_from:string;effective_to:string};
type CatalogueOption={seed_code:string;name:string};
type ManifestRow={seed_code:string;code:string;name:string;department_code?:string;department_name?:string;action:"create"|"match"|"blocked";reason?:string;selected?:boolean};
type Manifest={company_id:string;digest:string;departments:ManifestRow[];cost_centers:ManifestRow[];totals:{departments_to_create:number;cost_centers_to_create:number;matched:number;blocked:number};can_commit:boolean};
const blank:Form={name:"",code:"",parent_id:"",company_id:"",department_head_id:"",business_unit_id:"",cost_center_id:"",description:"",effective_from:"",effective_to:""};

function ScopedReference({label,kind,companyId,value,onChange,options}:{
  label:string;kind:"employees"|"business-units"|"cost-centers";companyId:string;value:string;
  onChange:(value:string)=>void;options?:{id:string;label:string}[];
}){
  const [search,setSearch]=useState("");const [items,setItems]=useState<{id:string;label:string}[]>([]);const [cursor,setCursor]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  const load=async(next?:string,append=false,term=search)=>{
    setBusy(true);setError("");
    try{
      const params=new URLSearchParams({kind,limit:"100"});if(companyId)params.set("company_id",companyId);if(term.trim())params.set("search",term.trim());if(next)params.set("cursor",next);
      const result=await api<{items:{id:string;label:string}[];next_cursor:string|null}>(`/hrms/core/department-options?${params}`);
      setItems(previous=>append?[...previous,...result.items.filter(item=>!previous.some(old=>old.id===item.id))]:result.items);setCursor(result.next_cursor);
    }catch(e){setError(e instanceof Error?e.message:"Could not load options.");}
    finally{setBusy(false);}
  };
  useEffect(()=>{setItems([]);setCursor(null);setSearch("");void load(undefined,false,"");},[kind,companyId]);
  const all=[...items,...(options??[])].filter((item,index,array)=>array.findIndex(other=>other.id===item.id)===index);
  if(value&&!all.some(item=>item.id===value))all.unshift({id:value,label:`Saved selection (${value.slice(0,8)}…)`});
  return <div className="dept-reference">
    <span>{label}</span>
    <div className="dept-reference-search"><input aria-label={`Search ${label}`} value={search} placeholder={`Search ${label.toLowerCase()}`} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void load();}}}/><button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void load()}>Search</button></div>
    <select value={value} onChange={e=>onChange(e.target.value)} aria-label={label}><option value="">Not set</option>{all.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select>
    {cursor&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void load(cursor,true)}>{busy?"Loading…":"Load more"}</button>}
    {busy&&!items.length&&<small>Loading options…</small>}{error&&<small role="alert">{error} <button type="button" onClick={()=>void load()}>Retry</button></small>}
    {value&&!items.some(item=>item.id===value)&&<small>The saved assignment is retained; it is not offered for a new selection.</small>}
  </div>;
}

export function DepartmentsPage({embedded=false}:{embedded?:boolean}){
  const session=useSession();
  const [page,setPage]=useState<Page|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  const [search,setSearch]=useState("");const [showArchived,setShowArchived]=useState(false);const [companyFilter,setCompanyFilter]=useState("");
  const [treeMode,setTreeMode]=useState(false);const [hierarchy,setHierarchy]=useState<Department[]>([]);
  const [editing,setEditing]=useState<Department|null>(null);const [form,setForm]=useState<Form>(blank);const [notice,setNotice]=useState("");
  const [showForm,setShowForm]=useState(false);const [meta,setMeta]=useState<Meta|null>(null);const [companies,setCompanies]=useState<Company[]>([]);
  const [manifest,setManifest]=useState<Manifest|null>(null);const [seedCompany,setSeedCompany]=useState("");const [seedConfirmed,setSeedConfirmed]=useState(false);const [seedBusy,setSeedBusy]=useState(false);
  const [catalogueOptions,setCatalogueOptions]=useState<CatalogueOption[]>([]);const [selectedCodes,setSelectedCodes]=useState<string[]>([]);const [excludedCenterCodes,setExcludedCenterCodes]=useState<string[]>([]);
  const [catalogueSearch,setCatalogueSearch]=useState("");const [costCenterSearch,setCostCenterSearch]=useState("");const [selectionDirty,setSelectionDirty]=useState(false);
  const labels=useMemo(()=>new Map(hierarchy.map(item=>[item.id,item])),[hierarchy]);

  const load=useCallback(async(next:string|null=null,append=false,archived=showArchived,scope=companyFilter)=>{
    setBusy(true);setError("");
    try{
      const params=new URLSearchParams({limit:"50",include_archived:String(archived)});if(search.trim())params.set("search",search.trim());if(next)params.set("cursor",next);
      if(scope==="unassigned")params.set("company_id","unassigned");else if(scope)params.set("company_id",scope);
      const result=await api<Page>(`/hrms/core/departments?${params}`);
      setPage(previous=>append&&previous?{...result,items:[...previous.items,...result.items]}:result);
    }catch(e){setError(e instanceof Error?e.message:"Could not load departments.");}
    finally{setBusy(false);}
  },[showArchived,companyFilter,search]);
  const loadHierarchy=useCallback(async()=>{
    const params=new URLSearchParams({include_archived:String(showArchived)});
    if(companyFilter==="unassigned")params.set("company_id","unassigned");else if(companyFilter)params.set("company_id",companyFilter);
    try{const result=await api<{items:Department[];total:number}>(`/hrms/core/departments/hierarchy?${params}`);setHierarchy(result.items);}
    catch(e){setError(e instanceof Error?e.message:"Could not load the complete department hierarchy.");}
  },[showArchived,companyFilter]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{void (async()=>{
    try{
      const response=await api<Meta>("/hrms/core/departments/extensions/meta");setMeta(response);
      if(response.ready){
         const catalogue=await api<{items:CatalogueOption[]}>("/hrms/core/department-catalogue/options");
         setCatalogueOptions(catalogue.items);setSelectedCodes(catalogue.items.map(item=>item.seed_code));
        const all:Company[]=[];let pageNo=1,total=Infinity;
        while(all.length<total){const result=await masters.list("companies",new URLSearchParams({page:String(pageNo++),page_size:"100",status:"all",sort:"code",direction:"asc"}));all.push(...result.items as Company[]);total=result.total;}
        setCompanies(all);setSeedCompany(current=>current||all.find(company=>company.status==="active")?.id||"");
      }
    }catch(e){setError(e instanceof Error?e.message:"Could not check department extension status.");}
  })();},[]);
  useEffect(()=>{if(meta?.ready)void loadHierarchy();},[loadHierarchy,meta?.ready]);
  useEffect(()=>{if(treeMode&&meta?.ready)void loadHierarchy();},[treeMode,loadHierarchy,meta?.ready]);

  const start=(item?:Department)=>{
    setEditing(item??null);
    setForm(item?{
      name:item.name,code:item.code,parent_id:item.parent_id??"",company_id:item.company_id??"",
      department_head_id:item.department_head_id??"",business_unit_id:item.business_unit_id??"",
      cost_center_id:item.cost_center_id??"",description:item.description??"",
      effective_from:item.effective_from?.slice(0,10)??"",effective_to:item.effective_to?.slice(0,10)??"",
    }:blank);
    setShowForm(true);setNotice("");setError("");
  };
  const save=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");
    const again=wantsAnother(event);
    try{
      const body:Record<string,unknown>={name:form.name.trim(),code:form.code.trim().toUpperCase(),parent_id:form.parent_id||null};
      if(meta?.ready){
        if(!editing)body.company_id=form.company_id||null;
        for(const field of ["department_head_id","business_unit_id","cost_center_id","description","effective_from","effective_to"] as const)
          body[field]=form[field]||null;
      }
      await api(editing?`/hrms/core/departments/${editing.id}`:"/hrms/core/departments",{method:editing?"PATCH":"POST",body:JSON.stringify(body)});
      setShowForm(false);setEditing(null);setForm(blank);setNotice(editing?"Department updated.":"Department added.");await load();if(meta?.ready)await loadHierarchy();
      notifySetupChanged();if(again)start();
    }catch(e){setError(e instanceof Error?e.message:"Could not save department.");}finally{setBusy(false);}
  };
  const remove=async(item:Department)=>{
    if(item.employee_count>0||window.confirm(`Delete ${item.name}? This cannot be undone.`)===false)return;
    setBusy(true);setError("");
    try{await api(`/hrms/core/departments/${item.id}`,{method:"DELETE"});setNotice("Department deleted.");await load();if(meta?.ready)await loadHierarchy();}
    catch(e){setError(e instanceof Error?e.message:"Could not delete department.");}finally{setBusy(false);}
  };
  const toggleArchived=async(item:Department)=>{
    setBusy(true);setError("");
    try{await api(`/hrms/core/departments/${item.id}`,{method:"PATCH",body:JSON.stringify({archived:!item.archived_at})});setNotice(item.archived_at?"Department restored.":"Department archived.");await load();if(meta?.ready)await loadHierarchy();}
    catch(e){setError(e instanceof Error?e.message:"Could not update department.");}finally{setBusy(false);}
  };
  const previewSeed=async()=>{
    if(!seedCompany||!selectedCodes.length)return;setSeedBusy(true);setError("");setSeedConfirmed(false);
    try{const value=await api<Manifest>("/hrms/core/department-catalogue/preview",{method:"POST",body:JSON.stringify({company_id:seedCompany,selected_codes:selectedCodes,excluded_cost_center_codes:excludedCenterCodes})});setManifest(value);setSelectionDirty(false);}
    catch(e){setError(e instanceof Error?e.message:"Could not preview the department catalogue.");}finally{setSeedBusy(false);}
  };
  const commitSeed=async()=>{
    if(!manifest||!seedConfirmed)return;setSeedBusy(true);setError("");
    try{
      const result=await api<{departments_created:number;cost_centers_created:number;matched:number}>("/hrms/core/department-catalogue/commit",{method:"POST",body:JSON.stringify({company_id:manifest.company_id,digest:manifest.digest,selected_codes:selectedCodes,excluded_cost_center_codes:excludedCenterCodes})});
      setNotice(`Added ${result.departments_created} departments and ${result.cost_centers_created} cost centers; ${result.matched} existing records were preserved.`);
      setManifest(null);setSeedConfirmed(false);await load();await loadHierarchy();
    }catch(e){setError(e instanceof Error?e.message:"Catalogue changed; preview it again before committing.");setManifest(null);setSeedConfirmed(false);}
    finally{setSeedBusy(false);}
  };

  const treeRows=useMemo(()=>{
    if(!search.trim())return hierarchy;
    const byId=new Map(hierarchy.map(item=>[item.id,item]));const keep=new Set<string>();
    for(const item of hierarchy)if(`${item.name} ${item.code} ${item.parent_name??""}`.toLowerCase().includes(search.trim().toLowerCase())){
      let current:Department|undefined=item;const visited=new Set<string>();
      while(current&&!visited.has(current.id)){visited.add(current.id);keep.add(current.id);current=current.parent_id?byId.get(current.parent_id):undefined;}
    }
    return hierarchy.filter(item=>keep.has(item.id));
  },[hierarchy,search]);
  const visibleCatalogueOptions=catalogueOptions.filter(item=>item.name.toLowerCase().includes(catalogueSearch.trim().toLowerCase()));
  const visibleCostCenters=(manifest?.cost_centers??[]).filter(item=>`${item.name} ${item.department_name??""}`.toLowerCase().includes(costCenterSearch.trim().toLowerCase()));
  const selectedCostCenterCount=(manifest?.cost_centers??[]).filter(item=>{
    const parent=catalogueOptions.find(option=>option.name===item.department_name);
    return !excludedCenterCodes.includes(item.seed_code)&&(!parent||selectedCodes.includes(parent.seed_code));
  }).length;
  const toggleCatalogueOption=(seedCode:string)=>{
    setSelectionDirty(true);setSeedConfirmed(false);
    setSelectedCodes(current=>current.includes(seedCode)?current.filter(code=>code!==seedCode):[...current,seedCode]);
  };
  const toggleCostCenter=(seedCode:string)=>{
    setSelectionDirty(true);setSeedConfirmed(false);
    setExcludedCenterCodes(current=>current.includes(seedCode)?current.filter(code=>code!==seedCode):[...current,seedCode]);
  };
  const levels=useMemo(()=>{
    const map=new Map(treeRows.map(item=>[item.id,item]));const result=new Map<string,number>();
    for(const item of treeRows){let depth=0,current=item,seen=new Set<string>();
      while(current.parent_id&&map.has(current.parent_id)&&!seen.has(current.id)&&depth<100){
        seen.add(current.id);current=map.get(current.parent_id)!;depth++;
      }result.set(item.id,Math.min(depth,8));
    }return result;
  },[treeRows]);
  const treeWarnings=useMemo(()=>{
    const byId=new Map(hierarchy.map(item=>[item.id,item]));const missing=hierarchy.filter(item=>item.parent_id&&!byId.has(item.parent_id)).length;
    let cycles=0;
    for(const item of hierarchy){
      let current:Department|undefined=item;const seen=new Set<string>();
      while(current?.parent_id&&byId.has(current.parent_id)){
        if(seen.has(current.id)){cycles++;break;}seen.add(current.id);current=byId.get(current.parent_id);
      }
    }
    return {missing,cycles};
  },[hierarchy]);
  const renderList=(items:Department[])=><div className="hr-card-list">{items.map(raw=>{
    const item:Department={...labels.get(raw.id),...raw,
      parent_name:raw.parent_name??labels.get(raw.id)?.parent_name??null,
      company_name:raw.company_name??labels.get(raw.id)?.company_name??null,
      department_head_name:raw.department_head_name??labels.get(raw.id)?.department_head_name??null,
      business_unit_name:raw.business_unit_name??labels.get(raw.id)?.business_unit_name??null,
      cost_center_name:raw.cost_center_name??labels.get(raw.id)?.cost_center_name??null,
      cost_center_count:raw.cost_center_count??labels.get(raw.id)?.cost_center_count??null};
    return <article key={item.id} className="hr-list-card">
    <span className="module-icon blue"><Building2 size={19}/></span><div className="hr-list-main"><div className="hr-list-title"><h2>{item.name}</h2><span className="hr-code">{item.code}</span>{item.archived_at&&<span className="hr-status disabled">Archived</span>}</div>
      <p>{item.parent_name?`Reports to ${item.parent_name}`:"Top-level department"} · {item.employee_count} {item.employee_count===1?"employee":"employees"}{item.company_name?` · ${item.company_name}`:""}</p>
      {item.department_head_name&&<small>Department head: {item.department_head_name}</small>}
      {item.business_unit_name&&<small>Business unit: {item.business_unit_name}</small>}
      {item.cost_center_name&&<small>Default cost center: {item.cost_center_name}</small>}
    </div><div className="hr-card-actions"><button className="secondary-button compact-button" onClick={()=>start(item)}><Edit3 size={14}/>Edit</button>
      <button className="secondary-button compact-button" disabled={busy} onClick={()=>void toggleArchived(item)}>{item.archived_at?"Restore":"Archive"}</button>
      {!item.archived_at&&<button className="icon-button" aria-label={`Delete ${item.name}`} disabled={busy||item.employee_count>0||Boolean(item.cost_center_count)||Boolean(item.cost_center_id)} title={item.employee_count||item.cost_center_count||item.cost_center_id?"Records are linked; archive it instead.":"Delete department"} onClick={()=>void remove(item)}><Trash2 size={15}/></button>}
    </div></article>;
  })}</div>;

  const canImport=session.user?.permissionCodes?.includes("hrms.masters.import")&&session.user?.permissionCodes?.includes("hrms.masters.create");
  if(embedded)return <>
    <ListHead count={page?page.items.length:null} more={Boolean(page?.next_cursor)} showArchived={showArchived} onArchived={value=>{setShowArchived(value);setPage(null);}}>
      <button className="al-button is-primary" onClick={()=>start()}>Add department</button>
      {canImport&&<Link className="al-button" href="/imports/departments">Import</Link>}
    </ListHead>
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {error&&!showForm&&<p className="error-banner" role="alert">{error} <button type="button" onClick={()=>void load()}>Retry</button></p>}
    <div className="al-table"><table>
      <thead><tr><th>Department name</th><th>Code</th><th>Users</th><th>Mail alias</th><th>Department lead</th><th>Parent department</th><th><span className="al-sr">Actions</span></th></tr></thead>
      <tbody>
        {page?.items.map(item=><tr key={item.id}>
          <td><strong>{item.name}</strong>{item.archived_at&&<em>Archived</em>}</td><td>{item.code}</td><td className="al-count">{item.employee_count}</td><td>—</td>
          <td>{item.department_head_name??labels.get(item.id)?.department_head_name??"—"}</td><td>{item.parent_name??labels.get(item.id)?.parent_name??"—"}</td>
          <td className="al-actions"><button onClick={()=>start({...labels.get(item.id),...item})}>Edit</button><button disabled={busy} onClick={()=>void toggleArchived(item)}>{item.archived_at?"Restore":"Archive"}</button></td>
        </tr>)}
        {!page?.items.length&&<tr><td colSpan={7} className="al-empty">{busy?"Loading…":page?"No departments yet.":"Departments are unavailable."}</td></tr>}
      </tbody>
    </table></div>
    {page?.next_cursor&&<button className="al-button" disabled={busy} onClick={()=>void load(page.next_cursor,true)}>Load more</button>}
    {showForm&&<AccountDialog title={editing?"Edit Department":"Add Department"} onClose={()=>{setShowForm(false);setEditing(null);}}>
      <form onSubmit={e=>void save(e)}>
        <div className="al-body">
          {error&&<p className="error-banner" role="alert">{error}</p>}
          <section><h3>Department details</h3><div className="al-columns">
            <div>
              <label>Department name *<input required maxLength={120} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
              <label>Department code *<input required maxLength={40} value={form.code} onChange={e=>setForm({...form,code:e.target.value})}/></label>
              <label>Mail alias<input disabled placeholder="Not available yet"/></label>
            </div>
            <div>
              {meta?.ready?<ScopedReference label="Department lead" kind="employees" companyId={editing?editing.company_id??"":form.company_id} value={form.department_head_id} onChange={value=>setForm(current=>({...current,department_head_id:value}))} options={editing?.department_head_name?[{id:editing.department_head_id??"",label:editing.department_head_name}]:[]}/>
                :<label>Department lead<select disabled><option>Not available yet</option></select></label>}
              <label>Parent department<select value={form.parent_id} onChange={e=>setForm({...form,parent_id:e.target.value})}><option value="">Select</option>{(meta?.ready?hierarchy:page?.items??[]).filter(d=>d.id!==editing?.id&&d.company_id===(editing?.company_id??(form.company_id||null))).map(d=><option key={d.id} value={d.id}>{d.name}{d.archived_at?" (archived)":""}</option>)}</select></label>
            </div>
          </div></section>
          {meta?.ready&&<details><summary>More details</summary><div className="al-grid">
            <label>Company<select value={form.company_id} disabled={Boolean(editing)} onChange={e=>setForm({...form,company_id:e.target.value,parent_id:"",department_head_id:"",business_unit_id:"",cost_center_id:""})}><option value="">Unassigned</option>{companies.filter(c=>c.status==="active").map(c=><option key={c.id} value={c.id}>{c.code} · {c.legal_name}</option>)}</select></label>
            {form.company_id&&<ScopedReference label="Business unit" kind="business-units" companyId={form.company_id} value={form.business_unit_id} onChange={value=>setForm(current=>({...current,business_unit_id:value}))} options={editing?.business_unit_name?[{id:editing.business_unit_id??"",label:editing.business_unit_name}]:[]}/>}
            {form.company_id&&<ScopedReference label="Default cost center" kind="cost-centers" companyId={form.company_id} value={form.cost_center_id} onChange={value=>setForm(current=>({...current,cost_center_id:value}))} options={editing?.cost_center_name?[{id:editing.cost_center_id??"",label:editing.cost_center_name}]:[]}/>}
            <label>Effective from<input type="date" value={form.effective_from} onChange={e=>setForm({...form,effective_from:e.target.value})}/></label>
            <label>Effective to<input type="date" value={form.effective_to} onChange={e=>setForm({...form,effective_to:e.target.value})}/></label>
            <label>Description<textarea maxLength={2000} rows={2} value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></label>
          </div></details>}
        </div>
        <DialogActions busy={busy} editing={Boolean(editing)} onCancel={()=>{setShowForm(false);setEditing(null);}}/>
      </form>
    </AccountDialog>}
  </>;

  return <><PageHeading title="Departments" description="Organise your people into teams and reporting groups." action={<div className="core-master-actions">{session.user?.permissionCodes?.includes("hrms.masters.import")&&session.user?.permissionCodes?.includes("hrms.masters.create")&&<Link className="secondary-button" href="/imports/departments">Import</Link>}<button className="primary-button" onClick={()=>start()}><CirclePlus size={16}/>Add department</button></div>}/>
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {meta&&!meta.ready&&<p className="info-banner">Existing department management is available. Company, reporting-head, cost-center and business-unit fields will appear after the additive database migration is approved.</p>}
    {meta?.ready&&<section className="panel dept-seed-panel"><div><h2>Department catalogue</h2><p>Preview the catalogue, then search and select departments directly in the list. Cost centers update when you refresh the preview. Existing records are preserved; no budget or GL codes are assumed.</p></div>
      <div className="dept-seed-controls"><label>Company<select value={seedCompany} onChange={e=>{setSeedCompany(e.target.value);setManifest(null);setSeedConfirmed(false);setSelectionDirty(false);setSelectedCodes(catalogueOptions.map(item=>item.seed_code));setExcludedCenterCodes([]);}}><option value="">Select a company</option>{companies.filter(c=>c.status==="active").map(c=><option value={c.id} key={c.id}>{c.code} · {c.legal_name}</option>)}</select></label>
        {!manifest&&<button className="secondary-button" disabled={!seedCompany||!selectedCodes.length||seedBusy||!meta.can_seed} onClick={()=>void previewSeed()}>{seedBusy?"Working…":"Preview catalogue"}</button>}</div>
      {manifest&&<div className="dept-manifest"><p>{selectionDirty?<><strong>{selectedCodes.length}</strong> departments and <strong>{selectedCostCenterCount}</strong> cost centers selected. Refresh the preview to update counts and mappings.</>:<><strong>{manifest.totals.departments_to_create}</strong> departments and <strong>{manifest.totals.cost_centers_to_create}</strong> cost centers to add · <strong>{manifest.totals.matched}</strong> existing matches preserved · <strong>{manifest.totals.blocked}</strong> blocked rows</>}</p>
        <div className="dept-manifest-columns"><section><div className="dept-manifest-list-heading"><h3>Departments</h3><span>{selectedCodes.length} selected</span></div>
          <label className="dept-manifest-search"><Search size={14}/><input aria-label="Search departments in preview" placeholder="Search departments" value={catalogueSearch} onChange={e=>setCatalogueSearch(e.target.value)}/></label>
          {visibleCatalogueOptions.map(item=>{const row=manifest.departments.find(candidate=>candidate.seed_code===item.seed_code);const selected=selectedCodes.includes(item.seed_code);return <label className="dept-manifest-select-row" key={item.seed_code}>
            <input type="checkbox" checked={selectedCodes.includes(item.seed_code)} onChange={()=>toggleCatalogueOption(item.seed_code)}/>
            <span>{item.name}</span><small>{selected?row?.action??"Not in preview":"Not selected"}{selected&&row?.reason?` · ${row.reason}`:""}</small>
          </label>;})}
          {!visibleCatalogueOptions.length&&<p className="dept-catalogue-empty">No departments match that search.</p>}
        </section>
          <section><div className="dept-manifest-list-heading"><h3>Cost centers</h3><span>{selectedCostCenterCount} selected</span></div>
            <label className="dept-manifest-search"><Search size={14}/><input aria-label="Search cost centers in preview" placeholder="Search cost centers" value={costCenterSearch} onChange={e=>setCostCenterSearch(e.target.value)}/></label>
            {visibleCostCenters.map(row=>{const checked=!excludedCenterCodes.includes(row.seed_code);const parent=catalogueOptions.find(option=>option.name===row.department_name);const departmentSelected=!parent||selectedCodes.includes(parent.seed_code);return <label className={`dept-manifest-select-row${!departmentSelected?" is-disabled":""}`} key={row.seed_code}>
              <input type="checkbox" checked={checked} disabled={!departmentSelected} onChange={()=>toggleCostCenter(row.seed_code)}/>
              <span>{row.name}<small>{row.department_name}</small></span>
              <small>{checked&&departmentSelected?row.action:"Not selected"}{checked&&departmentSelected&&row.reason?` · ${row.reason}`:""}</small>
            </label>;})}
            {!visibleCostCenters.length&&<p className="dept-catalogue-empty">No cost centers match that search.</p>}
          </section></div>
        {selectionDirty&&<div className="dept-selection-refresh"><span>Selection changed. Refresh the preview to update cost centers and confirm the final selection.</span><button className="secondary-button" disabled={!selectedCodes.length||seedBusy} onClick={()=>void previewSeed()}>{seedBusy?"Updating…":"Update preview"}</button></div>}
        {manifest.can_commit?<div className="dept-seed-confirm"><label><input type="checkbox" checked={seedConfirmed} disabled={selectionDirty} onChange={e=>setSeedConfirmed(e.target.checked)}/> I reviewed these mappings and want to add only the missing records.</label><button className="primary-button" disabled={!seedConfirmed||selectionDirty||seedBusy} onClick={()=>void commitSeed()}>{seedBusy?"Adding…":"Add missing records"}</button></div>:!selectionDirty&&<p className="error-banner">Resolve blocked rows manually, then create a fresh preview. No changes have been made.</p>}
      </div>}
    </section>}
    {showForm&&<section className="panel hr-form-panel"><div className="section-heading"><div><h2>{editing?"Edit department":"Add department"}</h2><p>{editing?"Existing company ownership and employee links stay unchanged.":"Create a department without changing employee assignments."}</p></div><button className="icon-button" aria-label="Close department form" onClick={()=>setShowForm(false)}><X size={17}/></button></div>
      <form className="hr-form-grid dept-form-grid" onSubmit={e=>void save(e)}>
        <label>Department name<input required maxLength={120} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
        <label>Department code<input required maxLength={40} value={form.code} onChange={e=>setForm({...form,code:e.target.value})}/></label>
        {meta?.ready&&<label>Company <select value={form.company_id} disabled={Boolean(editing)} onChange={e=>setForm({...form,company_id:e.target.value,parent_id:"",department_head_id:"",business_unit_id:"",cost_center_id:""})}><option value="">Unassigned legacy scope</option>{companies.filter(c=>c.status==="active").map(c=><option key={c.id} value={c.id}>{c.code} · {c.legal_name}</option>)}</select></label>}
        <label>Parent department<select value={form.parent_id} onChange={e=>setForm({...form,parent_id:e.target.value})}><option value="">No parent</option>{(meta?.ready?hierarchy:page?.items??[]).filter(d=>d.id!==editing?.id&&d.company_id===(editing?.company_id??(form.company_id||null))).map(d=><option key={d.id} value={d.id}>{d.name}{d.archived_at?" (archived)":""}</option>)}</select><small>Only departments in the same company scope are available.</small></label>
        {meta?.ready&&<>
          <ScopedReference label="Department head" kind="employees" companyId={editing?editing.company_id??"":form.company_id} value={form.department_head_id} onChange={value=>setForm({...form,department_head_id:value})} options={editing?.department_head_name?[{id:editing.department_head_id??"",label:editing.department_head_name}]:[]}/>
          {form.company_id&&<ScopedReference label="Business unit" kind="business-units" companyId={form.company_id} value={form.business_unit_id} onChange={value=>setForm({...form,business_unit_id:value})} options={editing?.business_unit_name?[{id:editing.business_unit_id??"",label:editing.business_unit_name}]:[]}/>}
          {form.company_id&&<ScopedReference label="Default cost center" kind="cost-centers" companyId={form.company_id} value={form.cost_center_id} onChange={value=>setForm({...form,cost_center_id:value})} options={editing?.cost_center_name?[{id:editing.cost_center_id??"",label:editing.cost_center_name}]:[]}/>}
          <label className="wide">Description<textarea maxLength={2000} rows={3} value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></label>
          <label>Effective from<input type="date" value={form.effective_from} onChange={e=>setForm({...form,effective_from:e.target.value})}/></label>
          <label>Effective to<input type="date" value={form.effective_to} onChange={e=>setForm({...form,effective_to:e.target.value})}/></label>
        </>}
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{editing?"Save changes":"Create department"}</button><button type="button" className="secondary-button" onClick={()=>setShowForm(false)}>Cancel</button></div>
      </form>
    </section>}
    {editing===null&&<div className="hr-toolbar"><label className="hr-search"><Search size={16}/><input aria-label="Search departments" placeholder="Search departments" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")void load();}}/></label>
      {meta?.ready&&<label>Company<select value={companyFilter} onChange={e=>{setCompanyFilter(e.target.value);setPage(null);setHierarchy([]);}}><option value="">All companies</option><option value="unassigned">Unassigned</option>{companies.map(c=><option key={c.id} value={c.id}>{c.code} · {c.legal_name}</option>)}</select></label>}
      <label className="archive-filter"><input type="checkbox" checked={showArchived} onChange={e=>{const value=e.target.checked;setShowArchived(value);setPage(null);}}/>Show archived</label>
      <button className="secondary-button" onClick={()=>void load()}>Search</button>
      {meta?.ready&&<div className="dept-view-toggle" role="group" aria-label="Department view"><button className={treeMode?"secondary-button compact-button":"primary-button compact-button"} onClick={()=>setTreeMode(false)}><List size={14}/>List</button><button className={treeMode?"primary-button compact-button":"secondary-button compact-button"} onClick={()=>setTreeMode(true)}><GitBranch size={14}/>Tree</button></div>}
    </div>}
    {busy&&!page?<LoadingState/>:treeMode&&meta?.ready?treeRows.length?<><ul className="dept-tree" aria-label="Department hierarchy">{[...treeRows].sort((a,b)=>(levels.get(a.id)??0)-(levels.get(b.id)??0)||a.name.localeCompare(b.name)).map(item=><li key={item.id} style={{paddingInlineStart:`${(levels.get(item.id)??0)*22}px`}}><div className="dept-tree-row"><span><strong>{item.name}</strong> <code>{item.code}</code>{item.archived_at&&<em>Archived</em>}</span><span>{item.company_name??"Unassigned"} · {item.employee_count} employees</span><button className="secondary-button compact-button" onClick={()=>start(item)}>Edit</button></div></li>)}</ul>
      {(treeWarnings.missing||treeWarnings.cycles)>0&&<p className="error-banner" role="status">Hierarchy needs review: {treeWarnings.missing?`${treeWarnings.missing} parent links are outside this view`:""}{treeWarnings.missing&&treeWarnings.cycles?"; ":""}{treeWarnings.cycles?`${treeWarnings.cycles} circular paths detected`:""}. All matching records remain visible.</p>}
    </>:<section className="panel"><EmptyState title="No departments in this view">Try a different search or company filter.</EmptyState></section>:!page?<section className="panel"><EmptyState title="Departments are unavailable">Check your connection and try loading the list again.</EmptyState><button className="secondary-button" onClick={()=>void load()}>Try again</button></section>:page.items.length===0?<section className="panel"><EmptyState title={search?"No matching departments":"Start with a department"}>{search?"Try another search, or clear the filter.":"Add departments such as People, Finance or Operations to organise your employees."}</EmptyState>{!search&&<button className="primary-button" onClick={()=>start()}><CirclePlus size={15}/>Add your first department</button>}</section>:<>
      <div className="hr-list-heading"><div><strong>{treeMode?treeRows.length:page.items.length} departments</strong><span> in this view</span></div></div>
      {renderList(page.items)}
      {page.next_cursor&&<div className="hr-pagination"><button className="secondary-button" disabled={busy} onClick={()=>void load(page.next_cursor,true)}>Load more departments</button></div>}
    </>}
  </>;
}

