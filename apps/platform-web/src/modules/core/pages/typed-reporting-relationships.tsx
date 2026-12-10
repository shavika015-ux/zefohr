import { useEffect, useMemo, useState } from "react";
import { CirclePlus, Edit3, GitBranch, Search, X } from "lucide-react";
import { api } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { EmptyState, LoadingState } from "../../../components/ui";

type Company = Pick<MasterRecord,"id"|"code"|"legal_name"|"status"|"effective_from"|"effective_to">;
type Person = {
  id:string;employee_code:string;full_name:string;work_email:string|null;job_title:string|null;
  manager_id:string|null;manager_name:string|null;
};
type RelationshipType = {id:string;code:string;name:string;description:string|null};
type Relationship = {
  id:string;company_id:string;employee_id:string;employee_code:string;employee_name:string;
  manager_employee_id:string;manager_employee_code:string;manager_name:string;
  reporting_type_id:string;reporting_type_code:string;reporting_type_name:string;
  effective_from:string;effective_to:string|null;archived_at:string|null;
};
type Form = {employee_id:string;manager_employee_id:string;reporting_type_id:string;effective_from:string;effective_to:string};
const blank=():Form=>({employee_id:"",manager_employee_id:"",reporting_type_id:"",effective_from:new Date().toISOString().slice(0,10),effective_to:""});
const errorMessage=(value:unknown)=>value instanceof Error?value.message:"Could not update typed reporting relationships.";

export function TypedReportingRelationships(){
  const [companies,setCompanies]=useState<Company[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [relationships,setRelationships]=useState<Relationship[]>([]);
  const [people,setPeople]=useState<Person[]>([]);
  const [types,setTypes]=useState<RelationshipType[]>([]);
  const [search,setSearch]=useState("");
  const [form,setForm]=useState<Form>(blank());
  const [editing,setEditing]=useState<Relationship|null>(null);
  const [formOpen,setFormOpen]=useState(false);
  const [showArchived,setShowArchived]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  useEffect(()=>{
    let active=true;
    (async()=>{
      const all:Company[]=[];
      for(let page=1;page<=100;page++){
        const result=await masters.list("companies",new URLSearchParams({
          page:String(page),page_size:"100",status:"all",sort:"code",direction:"asc",
        }));
        all.push(...result.items);
        if(all.length>=result.total)break;
        if(!result.items.length||page===100)throw new Error("The full company list could not be loaded.");
      }
      if(active)setCompanies(all);
    })().catch(problem=>{if(active)setError(errorMessage(problem));}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[]);

  const load=async(id=companyId,includeArchived=showArchived,term=search)=>{
    if(!id){setRelationships([]);setPeople([]);setTypes([]);return;}
    setBusy(true);setError("");
    try{
      const [result,options]=await Promise.all([
        api<{items:Relationship[]}>(`/hrms/core/reporting-relationships?${new URLSearchParams({company_id:id,include_archived:String(includeArchived)})}`),
        api<{employees:Person[];types:RelationshipType[];next_cursor:string|null}>(`/hrms/core/reporting-relationships/options?${new URLSearchParams({company_id:id,limit:"100",...(term.trim()?{search:term.trim()}:{})})}`),
      ]);
      setRelationships(result.items);
      setTypes(options.types);
      setPeople(current=>{
        const merged=new Map(current.map(person=>[person.id,person]));
        options.employees.forEach(person=>merged.set(person.id,person));
        return [...merged.values()].sort((a,b)=>a.full_name.localeCompare(b.full_name));
      });
    }catch(problem){setError(errorMessage(problem));}
    finally{setBusy(false);}
  };

  const seedStandardTypes=async()=>{
    if(!companyId)return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await masters.seedCatalogue("reporting-types",companyId);
      const options=await api<{employees:Person[];types:RelationshipType[];next_cursor:string|null}>(
        `/hrms/core/reporting-relationships/options?${new URLSearchParams({company_id:companyId,limit:"100"})}`,
      );
      setTypes(options.types);
      setPeople(current=>{
        const merged=new Map(current.map(person=>[person.id,person]));
        options.employees.forEach(person=>merged.set(person.id,person));
        return [...merged.values()].sort((a,b)=>a.full_name.localeCompare(b.full_name));
      });
      setNotice(options.types.length
        ? `${result.created} standard types added, ${result.matched} matched, ${result.skipped} already seeded.`
        : "Existing types were preserved. Activate an eligible type in Masters → Reporting types, then refresh.");
    }catch(problem){setError(errorMessage(problem));}
    finally{setBusy(false);}
  };

  useEffect(()=>{if(companyId)void load(companyId);},[companyId,showArchived]);

  const validCompanies=useMemo(()=>{
    const today=new Date().toISOString().slice(0,10);
    return companies.filter(company=>company.status==="active"
      &&(!company.effective_from||company.effective_from<=today)&&(!company.effective_to||company.effective_to>=today));
  },[companies]);
  const selectedPerson=people.find(person=>person.id===form.employee_id);
  const selectedRelationships=relationships.filter(record=>record.employee_id===form.employee_id);
  const hasOverlappingDuplicate=Boolean(form.employee_id&&form.manager_employee_id&&form.reporting_type_id&&form.effective_from
    &&selectedRelationships.some(record=>{
      if(record.archived_at||record.id===editing?.id||record.manager_employee_id!==form.manager_employee_id
        ||record.reporting_type_id!==form.reporting_type_id)return false;
      const newEnd=form.effective_to||null;
      return (!record.effective_to||record.effective_to>=form.effective_from)
        &&(!newEnd||record.effective_from<=newEnd);
    }));

  const start=(record?:Relationship)=>{
    setEditing(record??null);
    setFormOpen(true);
    if(record){
      setPeople(current=>{
        const next=new Map(current.map(person=>[person.id,person]));
        const employee=next.get(record.employee_id);
        const manager=next.get(record.manager_employee_id);
        next.set(record.employee_id,{
          ...employee,id:record.employee_id,employee_code:record.employee_code,full_name:record.employee_name,
          work_email:employee?.work_email??null,job_title:employee?.job_title??null,
          manager_id:employee?.manager_id??null,manager_name:employee?.manager_name??null,
        });
        next.set(record.manager_employee_id,{
          ...manager,id:record.manager_employee_id,employee_code:record.manager_employee_code,full_name:record.manager_name,
          work_email:manager?.work_email??null,job_title:manager?.job_title??null,
          manager_id:manager?.manager_id??null,manager_name:manager?.manager_name??null,
        });
        return [...next.values()].sort((a,b)=>a.full_name.localeCompare(b.full_name));
      });
    }
    setForm(record?{
      employee_id:record.employee_id,manager_employee_id:record.manager_employee_id,
      reporting_type_id:record.reporting_type_id,effective_from:record.effective_from.slice(0,10),
      effective_to:record.effective_to?.slice(0,10)??"",
    }:blank());
    setError("");setNotice("");
  };

  const save=async(event:React.FormEvent)=>{
    event.preventDefault();if(!companyId)return;
    setBusy(true);setError("");
    try{
      const body={
        ...form,company_id:companyId,effective_to:form.effective_to||null,
      };
      await api(editing?`/hrms/core/reporting-relationships/${editing.id}`:"/hrms/core/reporting-relationships",{
        method:editing?"PATCH":"POST",body:JSON.stringify(body),
      });
      setEditing(null);setFormOpen(false);setForm(blank());setNotice(editing?"Reporting relationship updated.":"Reporting relationship added.");
      await load();
    }catch(problem){setError(errorMessage(problem));}
    finally{setBusy(false);}
  };

  const archive=async(record:Relationship)=>{
    setBusy(true);setError("");
    try{
      await api(`/hrms/core/reporting-relationships/${record.id}`,{
        method:"PATCH",body:JSON.stringify({archived:!record.archived_at}),
      });
      setNotice(record.archived_at?"Reporting relationship restored.":"Reporting relationship archived.");
      await load();
    }catch(problem){setError(errorMessage(problem));}
    finally{setBusy(false);}
  };

  return <section className="panel typed-reporting-panel">
    <div className="section-heading"><div><h2>Additional reporting relationships</h2><p>Add functional, dotted-line, HR partner, or mentor links without changing the primary manager.</p></div>
      <button className="primary-button" disabled={!companyId||busy} onClick={()=>start()}><CirclePlus size={15}/>Add relationship</button>
    </div>
    <p className="location-note">Primary Manager remains managed through Employee Master. These dated links do not change existing approval or manager behavior.</p>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    <div className="hr-toolbar typed-reporting-toolbar">
      <label>Company<select value={companyId} onChange={event=>{setCompanyId(event.target.value);setRelationships([]);setPeople([]);setTypes([]);setEditing(null);setForm(blank());}}>
        <option value="">Select a company</option>
        {validCompanies.map(company=><option key={company.id} value={company.id}>{company.code} · {company.legal_name??"Legal name not provided"}</option>)}
      </select></label>
      <label className="hr-search"><Search size={16}/><input aria-label="Find company employees" placeholder="Search name, employee code, or email" value={search} onChange={event=>setSearch(event.target.value)} onKeyDown={event=>{if(event.key==="Enter")void load(companyId,showArchived,event.currentTarget.value);}}/></label>
      <button className="secondary-button" disabled={busy||!companyId} onClick={()=>void load(companyId,showArchived)}>Search employees</button>
      <label className="archive-filter"><input type="checkbox" checked={showArchived} onChange={event=>setShowArchived(event.target.checked)}/>Show archived</label>
    </div>
    {loading?<LoadingState label="Loading companies…"/>:
      !companyId?<EmptyState title="Select a company">Typed relationships are restricted to employees in the same active company.</EmptyState>:
      busy&&!relationships.length?<LoadingState label="Loading reporting relationships…"/>:
      relationships.length===0?<EmptyState title="No additional relationships">The primary manager tree is unchanged. Add a dated relationship when the company needs one.</EmptyState>:
      <div className="typed-reporting-list">{relationships.map(record=><article key={record.id} className={`typed-reporting-row ${record.archived_at?"archived":""}`}>
        <span className="module-icon teal"><GitBranch size={16}/></span>
        <div className="typed-reporting-main">
          <strong>{record.employee_name} <span>({record.employee_code})</span></strong>
          <p>{record.reporting_type_name} · reports to {record.manager_name} ({record.manager_employee_code})</p>
          <small>{record.effective_from.slice(0,10)}{record.effective_to?` to ${record.effective_to.slice(0,10)}`:" · ongoing"}{record.archived_at?" · archived":""}</small>
        </div>
        <div className="hr-card-actions"><button className="secondary-button compact-button" disabled={busy||!!record.archived_at} onClick={()=>start(record)}><Edit3 size={13}/>Edit</button>
          <button className="secondary-button compact-button" disabled={busy} onClick={()=>void archive(record)}>{record.archived_at?"Restore":"Archive"}</button></div>
      </article>)}</div>}
    {formOpen&&<div className="typed-reporting-form-backdrop">
      <form className="panel typed-reporting-form" onSubmit={event=>void save(event)}>
        <div className="section-heading"><div><h2>{editing?"Edit relationship":"Add relationship"}</h2><p>All people and types must belong to the selected company.</p></div><button type="button" className="icon-button" aria-label="Close form" onClick={()=>{setFormOpen(false);setEditing(null);setForm(blank());}}><X size={16}/></button></div>
        <label>Employee<select required value={form.employee_id} onChange={event=>setForm({...form,employee_id:event.target.value})}>
          <option value="">Select employee</option>{people.map(person=><option key={person.id} value={person.id}>{person.full_name} · {person.employee_code}</option>)}
        </select></label>
        {form.employee_id&&<div className="typed-existing-reporting">
          <strong>Existing reporting for {selectedPerson?.full_name??"this employee"}</strong>
          {selectedPerson?.manager_id
            ? <p><span>Primary manager</span>{selectedPerson.manager_name??"Manager record unavailable"} <small>Managed in Employee Master</small></p>
            : <p><span>Primary manager</span>No primary manager assigned</p>}
          {selectedRelationships.length
            ? selectedRelationships.map(record=><p key={record.id}>
                <span>{record.reporting_type_name}{record.archived_at?" · Archived":""}</span>
                Reports to {record.manager_name} ({record.manager_employee_code})
                <small>{record.effective_from.slice(0,10)}{record.effective_to?` to ${record.effective_to.slice(0,10)}`:" · ongoing"}</small>
              </p>)
            : <p><span>Additional reporting</span>No additional relationships registered</p>}
          {hasOverlappingDuplicate&&<p className="typed-reporting-duplicate" role="alert">
            This employee already has the same manager and relationship type for an overlapping date range.
          </p>}
        </div>}
        <label>Relationship type<select required value={form.reporting_type_id} onChange={event=>setForm({...form,reporting_type_id:event.target.value})}>
          <option value="">Select type</option>{types.map(type=><option key={type.id} value={type.id}>{type.name}</option>)}
        </select><span className="location-note">Primary Manager is intentionally excluded; use Employee Master.</span>
          {!types.length&&<span className="location-note">No active relationship types are configured for this company. <button type="button" className="secondary-button compact-button" disabled={busy} onClick={()=>void seedStandardTypes()}>Add standard types</button></span>}
        </label>
        <label>Reports to<select required value={form.manager_employee_id} onChange={event=>setForm({...form,manager_employee_id:event.target.value})}>
          <option value="">Select employee</option>{people.filter(person=>person.id!==form.employee_id).map(person=><option key={person.id} value={person.id}>{person.full_name} · {person.employee_code}</option>)}
        </select></label>
        <label>Effective from<input required type="date" value={form.effective_from} onChange={event=>setForm({...form,effective_from:event.target.value})}/></label>
        <label>Effective to<input type="date" min={form.effective_from} value={form.effective_to} onChange={event=>setForm({...form,effective_to:event.target.value})}/></label>
        <div className="hr-form-actions"><button className="primary-button" disabled={busy||hasOverlappingDuplicate}>{editing?"Save changes":"Create relationship"}</button><button type="button" className="secondary-button" onClick={()=>{setFormOpen(false);setEditing(null);setForm(blank());}}>Cancel</button></div>
      </form>
    </div>}
  </section>;
}
