import { useEffect, useMemo, useState, type FormEvent } from "react";
import { BriefcaseBusiness, CirclePlus, Edit3, Search, X, Sprout, RefreshCw } from "lucide-react";
import { api } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { Link } from "wouter";
import { useSession } from "../../../lib/session";
import { AccountDialog, DialogActions, ListHead, notifySetupChanged, wantsAnother } from "../components/account-list";

type Designation = {
  id: string;
  company_id?: string | null;
  company_name?: string | null;
  name: string;
  level: string | null;
  code?: string | null;
  grade_id?: string | null;
  grade_name?: string | null;
  band_id?: string | null;
  band_name?: string | null;
  job_family_id?: string | null;
  job_family_name?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  reporting_designation_id?: string | null;
  reporting_designation_name?: string | null;
  is_managerial?: boolean | null;
  is_active?: boolean;
  archived_at: string | null;
  employee_count: number;
};
type Page = { items: Designation[]; next_cursor: string | null };
type Company = Pick<MasterRecord, "id" | "code" | "legal_name" | "status" | "effective_from" | "effective_to">;
type Form = {
  name:string;level:string;company_id:string;code:string;grade_id:string;band_id:string;job_family_id:string;
  department_id:string;reporting_designation_id:string;is_managerial:string;
};
type ReferenceKind="departments"|"designations"|"grades"|"bands"|"job-families";
type ReferencePage={items:{id:string;label:string}[];next_cursor:string|null};
type Meta={ready:boolean;validation_date:string;can_seed:boolean;custom_catalogue_ready:boolean};
type CatalogueItem={seed_code:string;code:string;name:string;group:string;action:"create"|"match"|"blocked";reason?:string;selected:boolean;source:"built-in"|"company"};
type Catalogue={company_id:string;digest:string;items:CatalogueItem[];totals:{to_create:number;matched:number;blocked:number};can_commit:boolean};
const blank:Form = {name:"",level:"",company_id:"",code:"",grade_id:"",band_id:"",job_family_id:"",department_id:"",reporting_designation_id:"",is_managerial:""};

function ReferencePicker({label,kind,companyId,value,currentLabel,onChange}:{
  label:string;kind:ReferenceKind;companyId:string;value:string;currentLabel?:string|null;onChange:(value:string)=>void;
}) {
  const [search,setSearch]=useState("");
  const [page,setPage]=useState<ReferencePage>({items:[],next_cursor:null});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const load=async(term=search,cursor?:string,append=false)=>{
    if(!companyId)return;
    setBusy(true);setError("");
    try{
      const params=new URLSearchParams({kind,company_id:companyId,limit:"100"});
      if(term.trim())params.set("search",term.trim());
      if(cursor)params.set("cursor",cursor);
      const result=await api<ReferencePage>(`/hrms/core/designation-reference-options?${params}`);
      setPage(current=>append?{items:[...current.items,...result.items.filter(item=>!current.items.some(old=>old.id===item.id))],next_cursor:result.next_cursor}:result);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load reference options.");}
    finally{setBusy(false);}
  };
  useEffect(()=>{
    setPage({items:[],next_cursor:null});setSearch("");
    if(companyId)void load("",undefined,false);
  },[kind,companyId]);
  const options=useMemo(()=>{
    const all=[...page.items];
    if(value&&!all.some(item=>item.id===value))all.unshift({id:value,label:currentLabel||"Saved selection"});
    return all;
  },[page.items,value,currentLabel]);
  return <label className="designation-reference">
    {label}
    <div className="designation-reference-search">
      <input aria-label={`Search ${label}`} disabled={!companyId} value={search}
        placeholder={companyId?`Search ${label.toLowerCase()}`:"Choose a company first"}
        onChange={event=>setSearch(event.target.value)}
        onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();void load();}}}/>
      <button type="button" className="secondary-button compact-button" disabled={!companyId||busy} onClick={()=>void load()}><Search size={13}/>Search</button>
    </div>
    <select disabled={!companyId} value={value} onChange={event=>onChange(event.target.value)} aria-label={label}>
      <option value="">Not assigned</option>{options.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
    {page.next_cursor&&<button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void load(search,page.next_cursor??undefined,true)}>{busy?"Loading…":"Load more"}</button>}
    {error&&<small role="alert">{error}</small>}
  </label>;
}

function usable(company:Company,today:string){
  return company.status==="active"&&(!company.effective_from||company.effective_from.slice(0,10)<=today)
    &&(!company.effective_to||company.effective_to.slice(0,10)>=today);
}

export function DesignationsPage({embedded=false}:{embedded?:boolean}) {
  const session=useSession();
  const [page, setPage] = useState<Page | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [editing, setEditing] = useState<Designation | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState("");
  const [companyFilter,setCompanyFilter]=useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [meta,setMeta]=useState<Meta|null>(null);
  const [companies,setCompanies]=useState<Company[]>([]);
  const [companyError,setCompanyError]=useState("");
  const [seedCompany,setSeedCompany]=useState("");
  const [catalogue,setCatalogue]=useState<Catalogue|null>(null);
  const [catalogueBusy,setCatalogueBusy]=useState(false);
  const [selectedCatalogueCodes,setSelectedCatalogueCodes]=useState<string[]>([]);
  const [catalogueSearch,setCatalogueSearch]=useState("");
  const [catalogueSelectionDirty,setCatalogueSelectionDirty]=useState(false);
  const [catalogueEntry,setCatalogueEntry]=useState({group:"",code:"",name:""});

  const load = async (cursor?: string, append = false, archived = showArchived, scope=companyFilter) => {
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "50", include_archived: String(archived) });
      if (search.trim()) params.set("search", search.trim());
      if(scope)params.set("company_id",scope);
      if (cursor) params.set("cursor", cursor);
      const result = await api<Page>(`/hrms/core/designations?${params}`);
      setPage((current) => append && current ? { ...result, items: [...current.items, ...result.items] } : result);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load designations.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { void load(); }, []);
  useEffect(()=>{
    let active=true;
    api<Meta>("/hrms/core/designations/extensions/meta").then(value=>{if(active)setMeta(value);})
      .catch(problem=>{if(active)setError(problem instanceof Error?problem.message:"Could not check designation fields.");});
    return()=>{active=false;};
  },[]);
  useEffect(()=>{
    if(!meta?.ready)return;
    let active=true;setCompanyError("");
    (async()=>{
      const all:MasterRecord[]=[];
      for(let pageNumber=1;pageNumber<500;pageNumber++){
        const result=await masters.list("companies",new URLSearchParams({page:String(pageNumber),page_size:"100",status:"all",sort:"code",direction:"asc"}));
        all.push(...result.items);
        if(all.length>=result.total)break;
        if(!result.items.length||pageNumber===499)throw new Error("The full company list could not be loaded. Retry before assigning a company.");
      }
      return all;
    })().then(items=>{
      if(!active)return;
      const list=items.map(({id,code,legal_name,status,effective_from,effective_to})=>({id,code,legal_name,status,effective_from,effective_to}));
      setCompanies(list);
      const activeCompany=list.find(company=>usable(company,meta.validation_date));
      if(activeCompany)setSeedCompany(current=>current||activeCompany.id);
    }).catch(problem=>{if(active)setCompanyError(problem instanceof Error?problem.message:"Could not load companies.");});
    return()=>{active=false;};
  },[meta?.ready,meta?.validation_date]);

  const start = (item?: Designation) => {
    setEditing(item ?? null);
    setForm(item ? {
      name:item.name,level:item.level??"",company_id:item.company_id??"",code:item.code??"",
      grade_id:item.grade_id??"",band_id:item.band_id??"",job_family_id:item.job_family_id??"",
      department_id:item.department_id??"",reporting_designation_id:item.reporting_designation_id??"",
      is_managerial:item.is_managerial===true?"true":item.is_managerial===false?"false":"",
    } : blank);
    setShowForm(true);
    setError("");
    setNotice("");
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const again = wantsAnother(event);
    setBusy(true);
    setError("");
    try {
      const body:Record<string,unknown> = { name: form.name.trim(), level: form.level.trim() || null };
      if(meta?.ready){
        if(!editing)body.company_id=form.company_id||null;
        body.code=form.code.trim().toUpperCase()||null;
        body.grade_id=form.grade_id||null;body.band_id=form.band_id||null;body.job_family_id=form.job_family_id||null;
        body.department_id=form.department_id||null;body.reporting_designation_id=form.reporting_designation_id||null;
        body.is_managerial=form.is_managerial===""?null:form.is_managerial==="true";
      }
      await api(editing ? `/hrms/core/designations/${editing.id}` : "/hrms/core/designations", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      setShowForm(false);
      setEditing(null);
      setForm(blank);
      setNotice(editing ? "Designation updated." : "Designation added.");
      await load(undefined,false,showArchived,companyFilter);
      notifySetupChanged();
      if (again) start();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save designation.");
    } finally {
      setBusy(false);
    }
  };

  const toggleArchive = async (item: Designation) => {
    setBusy(true);
    setError("");
    try {
      await api(`/hrms/core/designations/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived: !item.archived_at }),
      });
      setNotice(item.archived_at ? "Designation restored." : "Designation archived.");
      await load(undefined,false,showArchived,companyFilter);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update designation.");
    } finally {
      setBusy(false);
    }
  };

  const previewCatalogue=async()=>{
    if(!seedCompany)return;
    setCatalogueBusy(true);setError("");
    try{
      const result=await api<Catalogue>("/hrms/core/designation-catalogue/preview",{method:"POST",body:JSON.stringify({company_id:seedCompany,selected_codes:selectedCatalogueCodes})});
      setCatalogue(result);setSelectedCatalogueCodes(result.items.filter(item=>item.selected).map(item=>item.seed_code));setCatalogueSelectionDirty(false);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not preview the designation catalogue.");}
    finally{setCatalogueBusy(false);}
  };
  const seedCatalogue=async()=>{
    if(!catalogue?.can_commit||catalogueSelectionDirty||!window.confirm(`Add ${catalogue.totals.to_create} selected missing designations? Existing designation records and all grade/reporting mappings will be left unchanged.`))return;
    setCatalogueBusy(true);setError("");
    try{
      const result=await api<{created:number;matched:number;skipped:number}>("/hrms/core/designation-catalogue/commit",{
        method:"POST",body:JSON.stringify({company_id:catalogue.company_id,digest:catalogue.digest,selected_codes:selectedCatalogueCodes}),
      });
      setNotice(`Catalogue updated: ${result.created} added, ${result.matched} matched, and existing edits preserved.`);
      setCatalogue(null);setSelectedCatalogueCodes([]);setCatalogueSelectionDirty(false);await load(undefined,false,showArchived,companyFilter);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not seed designations.");}
    finally{setCatalogueBusy(false);}
  };
  const addCatalogueEntry=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!seedCompany||!meta?.custom_catalogue_ready)return;
    setCatalogueBusy(true);setError("");
    try{
      await api("/hrms/core/designation-catalogue/entries",{
        method:"POST",body:JSON.stringify({company_id:seedCompany,...catalogueEntry}),
      });
      setCatalogue(null);setSelectedCatalogueCodes([]);setCatalogueSelectionDirty(false);
      setCatalogueSearch("");setCatalogueEntry({group:"",code:"",name:""});
      setNotice("Company-specific catalogue entry added. It is available in this company’s preview only.");
      try{
        const refreshed=await api<Catalogue>("/hrms/core/designation-catalogue/preview",{
          method:"POST",body:JSON.stringify({company_id:seedCompany,selected_codes:[]}),
        });
        setCatalogue(refreshed);
      }catch{
        setError("Entry was saved, but the catalogue could not refresh. Click Preview catalogue to reload it.");
      }
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not add the catalogue entry.");}
    finally{setCatalogueBusy(false);}
  };
  const filteredCatalogueItems=(catalogue?.items??[]).filter(item=>
    `${item.group} ${item.code} ${item.name}`.toLowerCase().includes(catalogueSearch.trim().toLowerCase()));
  const toggleCatalogueItem=(seedCode:string)=>{
    setCatalogueSelectionDirty(true);
    setSelectedCatalogueCodes(current=>current.includes(seedCode)?current.filter(code=>code!==seedCode):[...current,seedCode]);
  };
  const selectVisibleCatalogueItems=(selected:boolean)=>{
    setCatalogueSelectionDirty(true);
    const visible=new Set(filteredCatalogueItems.map(item=>item.seed_code));
    setSelectedCatalogueCodes(current=>selected?[...new Set([...current,...visible])]:current.filter(code=>!visible.has(code)));
  };
  const companyName=(companyId:string|null|undefined,label?:string|null)=>label??companies.find(company=>company.id===companyId)?.legal_name??"Unassigned";
  const structured=meta?.ready===true;
  const canImport=session.user?.permissionCodes?.includes("hrms.masters.import")&&session.user?.permissionCodes?.includes("hrms.masters.create");
  const close=()=>{setShowForm(false);setEditing(null);};

  if(embedded)return <>
    <ListHead count={page?page.items.length:null} more={Boolean(page?.next_cursor)} showArchived={showArchived} onArchived={value=>{setShowArchived(value);void load(undefined,false,value);}}>
      <button className="al-button is-primary" onClick={()=>start()}>Add designation</button>
      {canImport&&<Link className="al-button" href="/imports/designations">Import</Link>}
    </ListHead>
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {error&&!showForm&&<p className="error-banner" role="alert">{error} <button type="button" onClick={()=>void load()}>Retry</button></p>}
    <div className="al-table"><table>
      <thead><tr><th>Designation name</th><th>Code</th><th>Users</th><th>Department</th><th>Company</th><th><span className="al-sr">Actions</span></th></tr></thead>
      <tbody>
        {page?.items.map(item=><tr key={item.id}>
          <td><strong>{item.name}</strong>{item.archived_at&&<em>Archived</em>}</td><td>{item.code??"—"}</td><td className="al-count">{item.employee_count}</td><td>{item.department_name??"—"}</td><td>{companyName(item.company_id,item.company_name)}</td>
          <td className="al-actions"><button onClick={()=>start(item)}>Edit</button><button disabled={busy} onClick={()=>void toggleArchive(item)}>{item.archived_at?"Restore":"Archive"}</button></td>
        </tr>)}
        {!page?.items.length&&<tr><td colSpan={6} className="al-empty">{busy?"Loading…":page?"No designations yet.":"Designations are unavailable."}</td></tr>}
      </tbody>
    </table></div>
    {page?.next_cursor&&<button className="al-button" disabled={busy} onClick={()=>void load(page.next_cursor??undefined,true)}>Load more</button>}
    {showForm&&<AccountDialog title={editing?"Edit Designation":"Add Designation"} onClose={close}>
      <form onSubmit={event=>void save(event)}>
        <div className="al-body">
          {error&&<p className="error-banner" role="alert">{error}</p>}
          <section><h3>Designation details</h3><div className="al-grid">
            <label>Designation name *<input required maxLength={120} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>
            <label>Level<input maxLength={80} value={form.level} onChange={event=>setForm({...form,level:event.target.value})}/></label>
            {structured&&<>
              <label>Company<select value={form.company_id} disabled={Boolean(editing)} onChange={event=>setForm({...form,company_id:event.target.value,grade_id:"",band_id:"",job_family_id:"",department_id:"",reporting_designation_id:""})}>
                <option value="">Unassigned</option>{companies.filter(company=>usable(company,meta.validation_date)||company.id===form.company_id).map(company=><option key={company.id} value={company.id}>{company.code} · {company.legal_name}</option>)}
              </select></label>
              <label>Designation code<input maxLength={40} disabled={!form.company_id} value={form.code} onChange={event=>setForm({...form,code:event.target.value.toUpperCase()})}/></label>
            </>}
          </div></section>
          {structured&&form.company_id&&<details><summary>More details</summary><div className="al-grid">
            <ReferencePicker label="Grade" kind="grades" companyId={form.company_id} value={form.grade_id} currentLabel={editing?.grade_name} onChange={grade_id=>setForm(current=>({...current,grade_id}))}/>
            <ReferencePicker label="Band" kind="bands" companyId={form.company_id} value={form.band_id} currentLabel={editing?.band_name} onChange={band_id=>setForm(current=>({...current,band_id}))}/>
            <ReferencePicker label="Job family" kind="job-families" companyId={form.company_id} value={form.job_family_id} currentLabel={editing?.job_family_name} onChange={job_family_id=>setForm(current=>({...current,job_family_id}))}/>
            <ReferencePicker label="Department" kind="departments" companyId={form.company_id} value={form.department_id} currentLabel={editing?.department_name} onChange={department_id=>setForm(current=>({...current,department_id}))}/>
            <ReferencePicker label="Reports to designation" kind="designations" companyId={form.company_id} value={form.reporting_designation_id} currentLabel={editing?.reporting_designation_name} onChange={reporting_designation_id=>setForm(current=>({...current,reporting_designation_id}))}/>
            <label>Managerial status<select value={form.is_managerial} onChange={event=>setForm({...form,is_managerial:event.target.value})}><option value="">Not set</option><option value="true">Managerial</option><option value="false">Non-managerial</option></select></label>
          </div></details>}
        </div>
        <DialogActions busy={busy} editing={Boolean(editing)} onCancel={close}/>
      </form>
    </AccountDialog>}
  </>;

  return <>
    <PageHeading title="Designations" description="Maintain job titles, structured organisation links, and legacy level text." action={<div className="core-master-actions">{session.user?.permissionCodes?.includes("hrms.masters.import")&&session.user?.permissionCodes?.includes("hrms.masters.create")&&<Link className="secondary-button" href="/imports/designations">Import</Link>}<button className="primary-button" onClick={() => start()}><CirclePlus size={16} />Add designation</button></div>} />
    {notice && <p className="success-banner" role="status">{notice}</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {meta&&!meta.ready&&<p className="notice-banner">Structured designation fields are waiting for the database migration. Existing designation names, levels, employee links and archive actions remain available.</p>}
    {companyError&&<p className="error-banner" role="alert">{companyError}</p>}
    {showForm && <section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>{editing ? "Edit designation" : "Add designation"}</h2><p>Legacy level values are preserved; archived designations stay attached to employee records.</p></div><button className="icon-button" aria-label="Close designation form" onClick={() => setShowForm(false)}><X size={17} /></button></div>
      <form className="hr-form-grid" onSubmit={(event) => void save(event)}>
        <label>Designation name<input required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Legacy level text<input maxLength={80} value={form.level} onChange={(event) => setForm({ ...form, level: event.target.value })} placeholder="Kept as entered; not auto-mapped" /></label>
        {structured&&<>
          <label>Company<select value={form.company_id} disabled={Boolean(editing)} onChange={event=>setForm({...form,company_id:event.target.value,grade_id:"",band_id:"",job_family_id:"",department_id:"",reporting_designation_id:""})}>
            <option value="">Unassigned legacy record</option>{companies.filter(company=>usable(company,meta.validation_date)||company.id===form.company_id).map(company=><option key={company.id} value={company.id}>{company.code} · {company.legal_name}{usable(company,meta.validation_date)?"":" (inactive)"}</option>)}
          </select>{editing&&<small>Company ownership stays fixed to preserve existing employee links.</small>}</label>
          <label>Designation code<input maxLength={40} disabled={!form.company_id} value={form.code} onChange={event=>setForm({...form,code:event.target.value.toUpperCase()})} placeholder="Optional · e.g. TECH-SWE-II" /></label>
          <ReferencePicker label="Grade" kind="grades" companyId={form.company_id} value={form.grade_id} currentLabel={editing?.grade_name} onChange={grade_id=>setForm({...form,grade_id})}/>
          <ReferencePicker label="Band" kind="bands" companyId={form.company_id} value={form.band_id} currentLabel={editing?.band_name} onChange={band_id=>setForm({...form,band_id})}/>
          <ReferencePicker label="Job family" kind="job-families" companyId={form.company_id} value={form.job_family_id} currentLabel={editing?.job_family_name} onChange={job_family_id=>setForm({...form,job_family_id})}/>
          <ReferencePicker label="Department" kind="departments" companyId={form.company_id} value={form.department_id} currentLabel={editing?.department_name} onChange={department_id=>setForm({...form,department_id})}/>
          <ReferencePicker label="Reports to designation" kind="designations" companyId={form.company_id} value={form.reporting_designation_id} currentLabel={editing?.reporting_designation_name} onChange={reporting_designation_id=>setForm({...form,reporting_designation_id})}/>
          <label>Managerial status<select disabled={!form.company_id} value={form.is_managerial} onChange={event=>setForm({...form,is_managerial:event.target.value})}><option value="">Not set</option><option value="true">Managerial</option><option value="false">Non-managerial</option></select></label>
        </>}
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{editing ? "Save changes" : "Create designation"}</button><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button></div>
      </form>
    </section>}
    {structured&&meta.can_seed&&<section className="panel designation-catalogue">
      <div className="section-heading"><div><h2><Sprout size={17}/>Starter designation catalogue</h2><p>Preview built-in titles and company-specific additions. Catalogue entries leave grades, bands, job families, departments, managerial flags and reporting links unset.</p></div></div>
      <div className="designation-catalogue-controls">
        <label>Company<select value={seedCompany} onChange={event=>{setSeedCompany(event.target.value);setCatalogue(null);setSelectedCatalogueCodes([]);setCatalogueSearch("");setCatalogueSelectionDirty(false);}}>
          <option value="">Select an active company</option>{companies.filter(company=>usable(company,meta.validation_date)).map(company=><option key={company.id} value={company.id}>{company.code} · {company.legal_name}</option>)}
        </select></label>
        {!catalogue&&<button className="secondary-button" disabled={!seedCompany||catalogueBusy} onClick={()=>void previewCatalogue()}><RefreshCw size={15}/>{catalogueBusy?"Working…":"Preview catalogue"}</button>}
      </div>
      {catalogue&&<div className="designation-catalogue-preview">
        <div className="designation-catalogue-summary"><span>{selectedCatalogueCodes.length} selected</span><span>{catalogue.totals.to_create} to add</span><span>{catalogue.totals.matched} existing matches</span><span>{catalogue.totals.blocked} blocked</span></div>
        {meta.custom_catalogue_ready?<form className="designation-catalogue-add-form" onSubmit={event=>void addCatalogueEntry(event)}>
          <div><strong>Add a catalogue designation</strong><small>Saved for {companies.find(company=>company.id===seedCompany)?.legal_name??"this company"} only.</small></div>
          <label>Group<input required maxLength={80} value={catalogueEntry.group} placeholder="e.g. Operations" onChange={event=>setCatalogueEntry(current=>({...current,group:event.target.value}))}/></label>
          <label>Designation code<input required maxLength={40} value={catalogueEntry.code} placeholder="e.g. OPS-LEAD" onChange={event=>setCatalogueEntry(current=>({...current,code:event.target.value.toUpperCase()}))}/></label>
          <label>Designation title<input required maxLength={120} value={catalogueEntry.name} placeholder="e.g. Operations Lead" onChange={event=>setCatalogueEntry(current=>({...current,name:event.target.value}))}/></label>
          <button className="secondary-button" disabled={catalogueBusy||!catalogueEntry.group.trim()||!catalogueEntry.code.trim()||!catalogueEntry.name.trim()}><CirclePlus size={15}/>{catalogueBusy?"Saving…":"Add to catalogue"}</button>
        </form>:<p className="notice-banner">Company-specific catalogue entries are waiting for the database migration. The built-in catalogue remains available.</p>}
        <div className="designation-catalogue-picker-toolbar">
          <label className="designation-catalogue-search"><Search size={14}/><input aria-label="Search catalogue designations" placeholder="Search designations or groups" value={catalogueSearch} onChange={event=>setCatalogueSearch(event.target.value)}/></label>
          <button type="button" className="secondary-button compact-button" disabled={catalogueBusy||!filteredCatalogueItems.length} onClick={()=>selectVisibleCatalogueItems(true)}>Select shown</button>
          <button type="button" className="secondary-button compact-button" disabled={catalogueBusy||!filteredCatalogueItems.some(item=>selectedCatalogueCodes.includes(item.seed_code))} onClick={()=>selectVisibleCatalogueItems(false)}>Clear shown</button>
        </div>
        {catalogueSelectionDirty&&<div className="designation-catalogue-pending">{selectedCatalogueCodes.length?`${selectedCatalogueCodes.length} designations selected. Update the preview before adding.`:"Select at least one designation, then update the preview."}</div>}
        <div className="designation-catalogue-table"><table><thead><tr><th>Select</th><th>Group</th><th>Code</th><th>Designation</th><th>Result</th><th>Notes</th></tr></thead><tbody>
          {filteredCatalogueItems.map(item=>{const selected=selectedCatalogueCodes.includes(item.seed_code);return <tr key={item.seed_code}>
            <td><input type="checkbox" checked={selected} disabled={catalogueBusy} aria-label={`Select ${item.name}`} onChange={()=>toggleCatalogueItem(item.seed_code)}/></td>
            <td>{item.group}{item.source==="company"&&<small className="designation-catalogue-scope">This company</small>}</td><td>{item.code}</td><td>{item.name}</td>
            <td><span className={`hr-status ${!selected?"":item.action==="create"?"active":item.action==="blocked"?"disabled":""}`}>{catalogueSelectionDirty?"Pending preview":selected?item.action:"Not selected"}</span></td>
            <td>{selected&&!catalogueSelectionDirty?item.reason:""}</td>
          </tr>;})}
          {!filteredCatalogueItems.length&&<tr><td colSpan={6} className="designation-catalogue-no-results">No designations match this search.</td></tr>}
        </tbody></table></div>
        {catalogueSelectionDirty&&<button className="secondary-button" disabled={!selectedCatalogueCodes.length||catalogueBusy} onClick={()=>void previewCatalogue()}><RefreshCw size={15}/>{catalogueBusy?"Updating…":"Update preview"}</button>}
        <button className="primary-button" disabled={!catalogue.can_commit||!selectedCatalogueCodes.length||catalogueSelectionDirty||catalogueBusy} onClick={()=>void seedCatalogue()}>{catalogue.can_commit?`Add ${catalogue.totals.to_create} selected missing designations`:selectedCatalogueCodes.length?"Resolve blocked selections before seeding":"Select at least one designation"}</button>
      </div>}
    </section>}
    <div className="hr-toolbar">
      <label className="hr-search"><Search size={16} /><input aria-label="Search designations" placeholder="Search name or level" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void load(); }} /></label>
      {structured&&<select aria-label="Filter by company" value={companyFilter} onChange={event=>{setCompanyFilter(event.target.value);void load(undefined,false,showArchived,event.target.value);}}>
        <option value="">All companies</option><option value="unassigned">Unassigned legacy</option>{companies.map(company=><option key={company.id} value={company.id}>{company.code} · {company.legal_name}</option>)}
      </select>}
      <label className="archive-filter"><input type="checkbox" checked={showArchived} onChange={(event) => { const value = event.target.checked; setShowArchived(value); void load(undefined, false, value); }} />Show archived</label>
      <button className="secondary-button" disabled={busy} onClick={() => void load()}>Search</button>
    </div>
    {busy && !page ? <LoadingState /> :
      !page ? <section className="panel"><EmptyState title="Designations are unavailable">Check your connection and try loading the list again.</EmptyState><button className="secondary-button" onClick={() => void load()}>Try again</button></section> :
      page.items.length === 0 ? <section className="panel"><EmptyState title={search ? "No matching designations" : "No designations yet"}>{search ? "Try another search or clear the filter." : "Create designations such as Analyst, HR Partner, or Operations Lead."}</EmptyState>{!search && <button className="primary-button" onClick={() => start()}><CirclePlus size={15} />Add your first designation</button>}</section> :
       <div className="hr-card-list">{page.items.map((item) => <article key={item.id} className="hr-list-card">
        <span className="module-icon blue"><BriefcaseBusiness size={18} /></span>
         <div className="hr-list-main"><div className="hr-list-title"><h2>{item.name}</h2>{item.code&&<span className="hr-code">{item.code}</span>}{item.level && <span className="hr-code">Legacy level: {item.level}</span>}{item.archived_at && <span className="hr-status disabled">Archived</span>}</div>
           <p>{item.employee_count} {item.employee_count === 1 ? "employee" : "employees"} · {companyName(item.company_id,item.company_name)}</p>
           {(item.grade_name||item.band_name||item.job_family_name||item.department_name||item.reporting_designation_name||item.is_managerial!==null&&item.is_managerial!==undefined)&&<div className="designation-linked-values">
             {item.grade_name&&<span>Grade: {item.grade_name}</span>}{item.band_name&&<span>Band: {item.band_name}</span>}
             {item.job_family_name&&<span>Job family: {item.job_family_name}</span>}{item.department_name&&<span>Department: {item.department_name}</span>}
             {item.reporting_designation_name&&<span>Reports to: {item.reporting_designation_name}</span>}
             {item.is_managerial!==null&&item.is_managerial!==undefined&&<span>{item.is_managerial?"Managerial":"Non-managerial"}</span>}
           </div>}
         </div>
        <div className="hr-card-actions"><button className="secondary-button compact-button" onClick={() => start(item)}><Edit3 size={14} />Edit</button><button className="secondary-button compact-button" disabled={busy} onClick={() => void toggleArchive(item)}>{item.archived_at ? "Restore" : "Archive"}</button></div>
      </article>)}</div>}
    {page?.next_cursor && <div className="hr-pagination"><button className="secondary-button" disabled={busy} onClick={() => void load(page.next_cursor ?? undefined, true)}>Load more designations</button></div>}
  </>;
}
