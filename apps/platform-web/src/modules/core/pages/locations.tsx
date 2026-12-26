import { useEffect, useState, type FormEvent } from "react";
import { CirclePlus, Edit3, ExternalLink, MapPin, Search, X } from "lucide-react";
import { api } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { Link, useLocation, useSearch } from "wouter";
import { useSession } from "../../../lib/session";
import { AccountDialog, DialogActions, ListHead, notifySetupChanged, wantsAnother } from "../components/account-list";
import "../components/admin-dashboard.css";
import "./locations.css";

type SourceReference = { label: string; url: string };
type Location = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  minimum_wage_zone: string | null;
  country_code: string;
  timezone: string;
  company_id: string | null;
  company_name: string | null;
  code: string | null;
  address: string | null;
  postal_code: string | null;
  gst_state_code: string | null;
  professional_tax_applicable: boolean | null;
  is_head_office: boolean;
  latitude: number | null;
  longitude: number | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  weekly_off_pattern_id: string | null;
  holiday_calendar_id: string | null;
  source_references: SourceReference[];
  archived_at: string | null;
  employee_count: number;
};
type Page = { items: Location[]; next_cursor: string | null };
type ExtensionMeta = { ready: boolean; validation_date: string; can_seed: boolean; minimum_wage_zone_ready?:boolean };
type ReferenceOption = { id: string; code: string; name: string; status: "active" | "inactive"; is_used?: boolean };
type ReferenceKind = "countries" | "states" | "cities" | "location_codes";
type CatalogueItem = {
  seed_code: string; code: string; name: string; city: string; state: string;
  gst_state_code: string; professional_tax_applicable: boolean; is_head_office: boolean;
  action: "create" | "match" | "blocked"; reason?: string;
};
type CataloguePreview = {
  company_id: string; digest: string; items: CatalogueItem[];
  totals: { to_create: number; matched: number; blocked: number }; can_commit: boolean;
};
type Form = {
  name: string; city: string; state: string; country_code: string; timezone: string;
  minimum_wage_zone:string;
  company_id: string; code: string; address: string; postal_code: string; gst_state_code: string;
  professional_tax_applicable: "" | "true" | "false"; is_head_office: boolean;
  latitude: string; longitude: string; contact_name: string; contact_email: string; contact_phone: string;
};
const blank: Form = {
  name:"",city:"",state:"",country_code:"",timezone:"Asia/Kolkata",minimum_wage_zone:"",company_id:"",code:"",
  address:"",postal_code:"",gst_state_code:"",professional_tax_applicable:"",is_head_office:false,
  latitude:"",longitude:"",contact_name:"",contact_email:"",contact_phone:"",
};
const errorText = (problem: unknown, fallback: string) => problem instanceof Error ? problem.message : fallback;
const fmtCoordinate = (value: number | null) => value == null ? "" : String(value);
const timeZones = [...new Set(["UTC","Asia/Kolkata",...(typeof Intl.supportedValuesOf==="function"?Intl.supportedValuesOf("timeZone"):[])])].sort();

async function loadReferenceOptions(kind: ReferenceKind, parentId?: string, status:"active"|"all"="active") {
  const items: ReferenceOption[] = [];
  for (let pageNumber=1; pageNumber<=100; pageNumber++) {
    const params=new URLSearchParams({page:String(pageNumber),page_size:"100",status});
    if(parentId)params.set("parent_id",parentId);
    const result=await api<{items:ReferenceOption[];total:number}>(`/hrms/reference-masters/${kind}?${params}`);
    items.push(...result.items);
    if(items.length>=result.total)return items;
    if(!result.items.length)throw new Error(`The complete ${kind.replace("_"," ")} list could not be loaded.`);
  }
  throw new Error(`The ${kind.replace("_"," ")} list is too large to load.`);
}
type SharedGeoKind = "countries" | "states" | "cities" | "zones" | "time_zones";
async function loadSharedGeography(kind:SharedGeoKind,countryCode?:string,stateName?:string){
  const params=new URLSearchParams();
  if(countryCode)params.set("country_code",countryCode);
  if(stateName)params.set("state_name",stateName);
  const suffix=params.size?`?${params}`:"";
  const result=await api<{items:ReferenceOption[]}>(`/hrms/core/locations/global-geography/${kind}${suffix}`);
  return result.items;
}
function combineGeoOptions(local:ReferenceOption[],shared:ReferenceOption[],byCode=false){
  const seen=new Set<string>();
  return [...local,...shared].filter(option=>{
    const key=(byCode?option.code:option.name).trim().normalize("NFKC").replace(/\s+/g," ").toLocaleLowerCase("en");
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
}
async function settledOptions(
  localPromise:Promise<ReferenceOption[]>,sharedPromise:Promise<ReferenceOption[]>,byCode=false,
){
  const [local,shared]=await Promise.allSettled([localPromise,sharedPromise]);
  if(local.status==="rejected"&&shared.status==="rejected")throw local.reason;
  return combineGeoOptions(local.status==="fulfilled"?local.value:[],shared.status==="fulfilled"?shared.value:[],byCode);
}
async function loadCountriesCombined(){
  return settledOptions(loadReferenceOptions("countries"),loadSharedGeography("countries"),true);
}
async function loadStatesCombined(country:ReferenceOption){
  return settledOptions(
    loadReferenceOptions("states",country.id),
    loadSharedGeography("states",country.code),
  );
}
async function loadCitiesCombined(countryCode:string,state:ReferenceOption){
  return settledOptions(
    loadReferenceOptions("cities",state.id),
    loadSharedGeography("cities",countryCode,state.name),
  );
}
async function loadMinimumWageZones(countryCode:string,stateName:string){
  return loadSharedGeography("zones",countryCode,stateName);
}

export function LocationsPage({embedded=false}:{embedded?:boolean}) {
  const session=useSession();
  const [,navigate]=useLocation();
  const routeSearch=useSearch();
  const setupParams=new URLSearchParams(routeSearch);
  const setupReturn=setupParams.get("setupReturn")==="locations";
  const setupSelected=setupParams.get("selected")??"";
  const setupCompanyId=setupParams.get("company")??"";
  const [page,setPage]=useState<Page|null>(null);
  const [form,setForm]=useState<Form>(blank);
  const [editing,setEditing]=useState<Location|null>(null);
  const [showForm,setShowForm]=useState(false);
  const [showArchived,setShowArchived]=useState(false);
  const [search,setSearch]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [meta,setMeta]=useState<ExtensionMeta|null>(null);
  const [companies,setCompanies]=useState<MasterRecord[]>([]);
  const [countries,setCountries]=useState<ReferenceOption[]>([]);
  const [states,setStates]=useState<ReferenceOption[]>([]);
  const [cities,setCities]=useState<ReferenceOption[]>([]);
  const [minimumWageZones,setMinimumWageZones]=useState<ReferenceOption[]>([]);
  const [locationCodes,setLocationCodes]=useState<ReferenceOption[]>([]);
  const [platformTimeZones,setPlatformTimeZones]=useState<ReferenceOption[]>([]);
  const [referenceError,setReferenceError]=useState("");
  const [referencesBusy,setReferencesBusy]=useState(false);
  const [companyError,setCompanyError]=useState("");
  const [seedCompany,setSeedCompany]=useState("");
  const [preview,setPreview]=useState<CataloguePreview|null>(null);

  const load=async(cursor?:string,append=false,archived=showArchived)=>{
    setBusy(true);setError("");
    try{
      const params=new URLSearchParams({limit:"50",include_archived:String(archived)});
      if(search.trim())params.set("search",search.trim());
      if(cursor)params.set("cursor",cursor);
      const result=await api<Page>(`/hrms/core/locations?${params}`);
      setPage(current=>append&&current?{...result,items:[...current.items,...result.items]}:result);
    }catch(problem){setError(errorText(problem,"Could not load work locations."));}
    finally{setBusy(false);}
  };

  const loadCompanies=async()=>{
    setCompanyError("");
    try{
      const all:MasterRecord[]=[];
      for(let pageNumber=1;pageNumber<=100;pageNumber++){
        const params=new URLSearchParams({page:String(pageNumber),page_size:"100",status:"all",sort:"code",direction:"asc"});
        const result=await masters.list("companies",params);
        all.push(...result.items);
        if(all.length>=result.total)break;
        if(!result.items.length||pageNumber===100)throw new Error("The full company list could not be loaded.");
      }
      setCompanies(all);
    }catch(problem){setCompanyError(errorText(problem,"Could not load companies."));}
  };

  useEffect(()=>{
    void load();
    void loadCompanies();
    api<ExtensionMeta>("/hrms/core/locations/extensions/meta").then(setMeta).catch(problem=>{
      setMeta({ready:false,validation_date:"",can_seed:false});
      setError(errorText(problem,"Could not check location extension status."));
    });
    if(new URLSearchParams(routeSearch).get("add")==="1")void start();
  },[]);

  const start=async(item?:Location)=>{
    setEditing(item??null);
    setForm(item?{
      ...blank,
      name:item.name,city:item.city??"",state:item.state??"",country_code:item.country_code,timezone:item.timezone,
      minimum_wage_zone:item.minimum_wage_zone??"",
      company_id:item.company_id??"",code:item.code??"",address:item.address??"",postal_code:item.postal_code??"",
      gst_state_code:item.gst_state_code??"",
      professional_tax_applicable:item.professional_tax_applicable==null?"":String(item.professional_tax_applicable) as Form["professional_tax_applicable"],
      is_head_office:item.is_head_office,latitude:fmtCoordinate(item.latitude),longitude:fmtCoordinate(item.longitude),
      contact_name:item.contact_name??"",contact_email:item.contact_email??"",contact_phone:item.contact_phone??"",
    }:{...blank,country_code:setupReturn?"IN":"",company_id:setupReturn?setupCompanyId:""});
    setShowForm(true);setError("");setNotice("");
    setReferenceError("");setReferencesBusy(true);setStates([]);setCities([]);setMinimumWageZones([]);
    const failures:string[]=[];
    try{
      const geography=await api<{totalCreated:number}>("/hrms/reference-masters/geography/seed-india-defaults",{method:"POST",body:"{}"});
      if(geography.totalCreated>0)setNotice(`Added ${geography.totalCreated} starter India geography entries to the reference masters.`);
      const countryItems=await loadCountriesCombined();setCountries(countryItems);
      const country=countryItems.find(value=>value.code===(item?.country_code??(setupReturn?"IN":"")));
      if(!item&&setupReturn&&country)setForm(current=>({...current,country_code:country.code}));
      if(country){
        const stateItems=await loadStatesCombined(country);setStates(stateItems);
        const state=stateItems.find(value=>value.name===item?.state);
        if(state){
          setCities(await loadCitiesCombined(country.code,state));
          setMinimumWageZones(await loadMinimumWageZones(country.code,state.name).catch(()=>[]));
        }
      }
    }catch(problem){failures.push(errorText(problem,"Could not load country, state, or city masters."));}
    try{setPlatformTimeZones(await loadSharedGeography("time_zones"));}
    catch{setPlatformTimeZones([]);}
    try{
      let codes=await loadReferenceOptions("location_codes",undefined,"all");
      if(codes.length<100){
        await api("/hrms/reference-masters/location_codes/seed-defaults",{method:"POST",body:"{}"});
        codes=await loadReferenceOptions("location_codes",undefined,"all");
      }
      const activeCodes=codes.filter(code=>code.status==="active");
      setLocationCodes(activeCodes);
      if(!item&&setupReturn){
        const nextCode=activeCodes.find(code=>!code.is_used)?.code??"";
        setForm(current=>({...current,company_id:setupCompanyId,code:current.code||nextCode}));
      }
    }catch(problem){failures.push(errorText(problem,"Could not load the location-code master."));}
    setReferenceError(failures.join(" "));
    setReferencesBusy(false);
  };

  useEffect(()=>{
    if(setupReturn&&setupParams.get("create")==="1"&&!showForm)void start();
  },[routeSearch]);

  const returnToSetup=(locationId=setupSelected)=>{
    navigate(`/company-setup?step=3${locationId?`&location=${encodeURIComponent(locationId)}`:""}`);
  };
  const closeForm=()=>{
    setShowForm(false);
    if(setupReturn)returnToSetup();
  };

  const save=async(event:FormEvent)=>{
    event.preventDefault();setBusy(true);setError("");
    const again=wantsAnother(event);
    try{
      if(setupReturn&&!form.company_id)throw new Error("This setup does not have an active company selected. Return to Company setup and try again.");
      if(setupReturn&&meta?.ready&&!availableLocationCodes.some(code=>code.code.toUpperCase()===form.code.trim().toUpperCase()))
        throw new Error("Choose an unused code from the Location codes master.");
      const body:Record<string,unknown>={
        name:form.name.trim(),city:form.city.trim()||null,state:form.state.trim()||null,
        country_code:form.country_code.trim().toUpperCase(),timezone:form.timezone.trim(),
      };
      if(meta?.minimum_wage_zone_ready)body.minimum_wage_zone=form.minimum_wage_zone.trim()||null;
      if(meta?.ready){
        body.code=form.code.trim().toUpperCase()||null;
        body.address=form.address.trim()||null;body.postal_code=form.postal_code.trim()||null;
        body.is_head_office=form.is_head_office;
        if(!editing)body.company_id=form.company_id||null;
        if(!setupReturn){
          body.gst_state_code=form.gst_state_code.trim()||null;
          body.professional_tax_applicable=form.professional_tax_applicable===""?null:form.professional_tax_applicable==="true";
          body.latitude=form.latitude.trim()===""?null:Number(form.latitude);
          body.longitude=form.longitude.trim()===""?null:Number(form.longitude);
          body.contact_name=form.contact_name.trim()||null;body.contact_email=form.contact_email.trim()||null;
          body.contact_phone=form.contact_phone.trim()||null;
        }
      }
      const saved=await api<Location>(editing?`/hrms/core/locations/${editing.id}`:"/hrms/core/locations",{
        method:editing?"PATCH":"POST",body:JSON.stringify(body),
      });
      setShowForm(false);setEditing(null);setForm(blank);
      setNotice(editing?"Work location updated.":"Work location added.");
      await load();notifySetupChanged();
      if(setupReturn&&!editing&&!again){returnToSetup(saved.id);return;}
      if(again)void start();
    }catch(problem){setError(errorText(problem,"Could not save work location."));}
    finally{setBusy(false);}
  };

  const toggleArchive=async(item:Location)=>{
    setBusy(true);setError("");
    try{
      await api(`/hrms/core/locations/${item.id}`,{method:"PATCH",body:JSON.stringify({archived:!item.archived_at})});
      setNotice(item.archived_at?"Work location restored.":"Work location archived.");
      await load();notifySetupChanged();
    }catch(problem){setError(errorText(problem,"Could not update work location."));}
    finally{setBusy(false);}
  };

  const previewCatalogue=async()=>{
    setBusy(true);setError("");setPreview(null);
    try{
      const result=await api<CataloguePreview>("/hrms/core/location-catalogue/preview",{
        method:"POST",body:JSON.stringify({company_id:seedCompany}),
      });
      setPreview(result);
    }catch(problem){setError(errorText(problem,"Could not preview the location catalogue."));}
    finally{setBusy(false);}
  };

  const commitCatalogue=async()=>{
    if(!preview?.can_commit)return;
    setBusy(true);setError("");
    try{
      const result=await api<{created:number;matched:number}>("/hrms/core/location-catalogue/commit",{
        method:"POST",body:JSON.stringify({company_id:preview.company_id,digest:preview.digest}),
      });
      setNotice(`Added ${result.created} locations; preserved ${result.matched} existing matches.`);
      setPreview(null);await load();
    }catch(problem){setError(errorText(problem,"Could not add the location catalogue."));}
    finally{setBusy(false);}
  };

  const today=meta?.validation_date||new Date().toISOString().slice(0,10);
  const activeCompanies=companies.filter(company=>company.status==="active"
    &&(!company.effective_from||company.effective_from<=today)&&(!company.effective_to||company.effective_to>=today));
  const options=activeCompanies.map(company=>({
    id:company.id,code:company.code,label:`${company.code} · ${company.legal_name??"Legal name not provided"}`,
  }));
  const availableLocationCodes=locationCodes.filter(code=>!code.is_used||code.code===editing?.code);
  const availableTimeZones=[...new Set([...timeZones,...platformTimeZones.map(value=>value.code)])].sort();
  const currentLocationCodeIsLegacy=Boolean(editing?.code&&!locationCodes.some(code=>code.code===editing.code));

  const canImport=session.user?.permissionCodes?.includes("hrms.masters.import")&&session.user?.permissionCodes?.includes("hrms.masters.create");
  const text=(key:"name"|"address"|"city"|"postal_code"|"contact_email"|"gst_state_code"|"latitude"|"longitude"|"contact_name"|"contact_phone",label:string,props:Record<string,unknown>={})=>
    <label>{label}<input {...props} value={form[key]} onChange={event=>setForm({...form,[key]:event.target.value})}/></label>;

  if(setupReturn&&setupParams.get("create")==="1"&&!showForm)return <div className="locations-page setup-location-page">
    <div className="setup-location-loading" role="status"><i/><i/><i/>Loading location form…</div>
  </div>;

  if(setupReturn&&showForm)return <div className="locations-page setup-location-page">
    <nav className="adm-subnav locations-subnav" aria-label="Admin pages">
      <Link href="/">Admin dashboard</Link>
      <Link href="/team">Users and roles</Link>
      <Link href="/company-setup">Company setup</Link>
      <Link href="/locations?setupReturn=locations&create=1" aria-current="page">Locations</Link>
      <Link href="/masters/approval-workflows">Workflows</Link>
      <Link href="/settings/more">Settings</Link>
    </nav>
    <nav className="setup-location-breadcrumb" aria-label="Breadcrumb">
      <Link href="/company-setup?step=3">← Locations and registrations</Link>
    </nav>
    <header className="setup-location-heading">
      <h1>Add location</h1>
      <p>Choose country, state and city, and the state rules fill in. Registration numbers are added on Locations and registrations.</p>
    </header>
    {error&&<p className="error-banner" role="alert">{error}</p>}
    {setupReturn&&!setupCompanyId&&!form.company_id&&companies.length===0&&<p className="error-banner" role="alert">No company is linked to this setup. Return to Company setup and try again.</p>}
    {referenceError&&<p className="error-banner" role="alert">{referenceError} Configure these values in <a href="/platform/masters/reference-data">Reference masters</a>.</p>}
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {referencesBusy&&<div className="setup-location-loading" role="status"><i/><i/><i/>Loading location masters…</div>}
    <div className="setup-location-layout">
      <form className="setup-location-form" onSubmit={event=>void save(event)}>
        <section className="setup-location-card">
          <header className="setup-location-card-head"><span>1</span><div><h2>Location</h2><p>Name it, then choose country, state and city in that order.</p></div></header>
          <div className="setup-location-fields">
            <label><span>Company <b>*</b></span><select required value={form.company_id} onChange={event=>setForm({...form,company_id:event.target.value})}>
              <option value="">Select company</option>
              {companies.map(company=><option key={company.id} value={company.id}>{company.name||company.legal_name||company.trade_name||company.code}</option>)}
            </select></label>
            <label><span>Location name <b>*</b></span><input required maxLength={120} autoFocus value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>
            <label><span>Code{meta?.ready&&<b> *</b>}</span><input list="setup-location-code-options" required={Boolean(meta?.ready)} value={form.code} disabled={referencesBusy||!meta?.ready||!availableLocationCodes.length} onChange={event=>setForm({...form,code:event.target.value})}/>
              <datalist id="setup-location-code-options">{availableLocationCodes.map(value=><option key={value.id} value={value.code}/>)}</datalist>
              <small>{form.code?"Auto-generated, you can change it.":referencesBusy?"Loading available codes…":"No unused codes are available in the Location codes master."}</small></label>
            <label><span>Type <b>*</b></span><select required value={form.is_head_office?"head":"branch"} onChange={event=>setForm({...form,is_head_office:event.target.value==="head"})}>
              <option value="branch">Branch office</option><option value="head">Head office</option>
            </select></label>
            <label><span>Country <b>*</b></span><select required value={form.country_code} disabled={referencesBusy} onChange={event=>{
              const value=event.target.value;setForm({...form,country_code:value,state:"",city:"",minimum_wage_zone:""});
              const selectedCountry=countries.find(option=>option.code===value);setStates([]);setCities([]);setMinimumWageZones([]);
              if(selectedCountry)void loadStatesCombined(selectedCountry).then(setStates).catch(problem=>setReferenceError(errorText(problem,"Could not load states.")));
            }}>
              <option value="">Choose a country</option>
              {form.country_code&&!countries.some(value=>value.code===form.country_code)&&<option value={form.country_code}>{form.country_code}</option>}
              {countries.map(value=><option key={value.id} value={value.code}>{value.name}</option>)}
            </select><small>Step 1 · sets the list of states</small></label>
            <label><span>State <b>*</b></span><select required value={form.state} disabled={!form.country_code||referencesBusy} onChange={event=>{
              const value=event.target.value;setForm({...form,state:value,city:"",minimum_wage_zone:""});
              const selectedState=states.find(option=>option.name===value);setCities([]);setMinimumWageZones([]);
              if(selectedState)void loadCitiesCombined(form.country_code,selectedState).then(setCities).catch(problem=>setReferenceError(errorText(problem,"Could not load cities.")));
              if(selectedState)void loadMinimumWageZones(form.country_code,selectedState.name).then(setMinimumWageZones).catch(()=>setMinimumWageZones([]));
            }}>
              <option value="">Choose a state</option>
              {form.state&&!states.some(value=>value.name===form.state)&&<option value={form.state}>{form.state} · current value</option>}
              {states.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
            </select><small>Step 2 · sets PT, LWF and minimum wages</small></label>
            <label><span>City <b>*</b></span><select required value={form.city} disabled={!form.state||referencesBusy} onChange={event=>setForm({...form,city:event.target.value})}>
              <option value="">Choose a city</option>
              {form.city&&!cities.some(value=>value.name===form.city)&&<option value={form.city}>{form.city} · current value</option>}
              {cities.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
            </select><small>Step 3 · cities in the selected state, or add a new one</small></label>
            <label><span>Address <b>*</b></span><input required maxLength={500} value={form.address} onChange={event=>setForm({...form,address:event.target.value})}/></label>
            <label><span>Pincode <b>*</b></span><input required maxLength={20} value={form.postal_code} onChange={event=>setForm({...form,postal_code:event.target.value})}/></label>
            <label>Time zone<select required value={form.timezone} onChange={event=>setForm({...form,timezone:event.target.value})}>
              <option value="">Choose a time zone</option>
              {!availableTimeZones.includes(form.timezone)&&form.timezone&&<option value={form.timezone}>{form.timezone}</option>}
              {availableTimeZones.map(value=><option key={value} value={value}>{value}</option>)}
            </select></label>
            {meta?.minimum_wage_zone_ready&&<label>Minimum wage zone<select value={form.minimum_wage_zone} disabled={!form.state||referencesBusy} onChange={event=>setForm({...form,minimum_wage_zone:event.target.value})}>
              <option value="">Not assigned</option>
              {form.minimum_wage_zone&&!minimumWageZones.some(value=>value.name===form.minimum_wage_zone)&&<option value={form.minimum_wage_zone}>{form.minimum_wage_zone} · current value</option>}
              {minimumWageZones.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
            </select></label>}
          </div>
        </section>
        <div className="setup-location-actions">
          <button type="button" className="secondary-button" onClick={closeForm}>Cancel</button>
          <button type="submit" className="secondary-button" data-again="true" disabled={busy||referencesBusy||!meta?.ready||!form.company_id||!availableLocationCodes.length}>Save and add another</button>
          <button type="submit" className="primary-button" disabled={busy||referencesBusy||!meta?.ready||!form.company_id||!availableLocationCodes.length}>{busy?"Saving…":"Save location"}</button>
        </div>
      </form>
      <aside className="setup-location-help">
        <h2>About this location</h2>
        <p>A location is a place where your people work. Once saved, you can assign employees to it, set its holidays and add its registration details.</p>
        <ul><li>Assign staff from Employees, or use the location column in the import.</li><li>Registration details are added later on Locations and registrations.</li></ul>
      </aside>
    </div>
  </div>;

  if(embedded)return <>
    <ListHead count={page?page.items.length:null} more={Boolean(page?.next_cursor)} showArchived={showArchived} onArchived={value=>{setShowArchived(value);void load(undefined,false,value);}}>
      <button className="al-button is-primary" onClick={()=>void start()}>Add location</button>
      {canImport&&<Link className="al-button" href="/imports/locations">Import</Link>}
    </ListHead>
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {error&&!showForm&&<p className="error-banner" role="alert">{error} <button type="button" onClick={()=>void load()}>Retry</button></p>}
    <div className="al-table"><table>
      <thead><tr><th>Location name</th><th>Code</th><th>City</th><th>State</th><th>Time zone</th><th>Users</th><th><span className="al-sr">Actions</span></th></tr></thead>
      <tbody>
        {page?.items.map(item=><tr key={item.id}>
          <td><strong>{item.name}</strong>{item.archived_at&&<em>Archived</em>}</td><td>{item.code??"—"}</td><td>{item.city??"—"}</td><td>{item.state??"—"}</td><td>{item.timezone}</td><td className="al-count">{item.employee_count}</td>
          <td className="al-actions"><button onClick={()=>void start(item)}>Edit</button><button disabled={busy} onClick={()=>void toggleArchive(item)}>{item.archived_at?"Restore":"Archive"}</button></td>
        </tr>)}
        {!page?.items.length&&<tr><td colSpan={7} className="al-empty">{busy?"Loading…":page?"No locations yet.":"Locations are unavailable."}</td></tr>}
      </tbody>
    </table></div>
    {page?.next_cursor&&<button className="al-button" disabled={busy} onClick={()=>void load(page.next_cursor??undefined,true)}>Load more</button>}
    {showForm&&<AccountDialog title={editing?"Edit Location":"Add Location"} onClose={()=>setShowForm(false)}>
      <form onSubmit={event=>void save(event)}>
        <div className="al-body">
          {error&&<p className="error-banner" role="alert">{error}</p>}
          {referenceError&&<p className="error-banner" role="alert">{referenceError}</p>}
          <section><h3>Location details</h3><div className="al-columns">
            <div>
              {text("name","Location name *",{required:true,maxLength:120})}
              <label>Location code{meta?.ready&&(!editing||editing.code)?" *":""}<select required={Boolean(meta?.ready)&&(!editing||Boolean(editing.code))} value={form.code} disabled={!meta?.ready||referencesBusy} onChange={event=>setForm({...form,code:event.target.value})}>
                <option value="">Select</option>
                {currentLocationCodeIsLegacy&&<option value={editing?.code??""}>{editing?.code} · current</option>}
                {availableLocationCodes.map(value=><option key={value.id} value={value.code}>{value.code}</option>)}
              </select></label>
              {text("contact_email","Mail alias",{type:"email",maxLength:254,disabled:!meta?.ready})}
              <label>Description<textarea rows={3} disabled placeholder="Not available yet"/></label>
            </div>
            <div>
              {text("address","Address line 1",{maxLength:500,placeholder:"Address line 1",disabled:!meta?.ready})}
              <label>Address line 2<input disabled placeholder="Not available yet"/></label>
              <label>City<input list="al-cities" maxLength={120} placeholder="City" value={form.city} onChange={event=>setForm({...form,city:event.target.value})}/></label>
              <datalist id="al-cities">{cities.map(value=><option key={value.id} value={value.name}/>)}</datalist>
              <div className="al-pair">
                <label>Country *<select required value={form.country_code} disabled={referencesBusy} onChange={event=>{
                  const value=event.target.value;setForm({...form,country_code:value,state:"",city:"",minimum_wage_zone:""});
                  const selected=countries.find(option=>option.code===value);setStates([]);setCities([]);setMinimumWageZones([]);
                  if(selected)void loadStatesCombined(selected).then(setStates).catch(problem=>setReferenceError(errorText(problem,"Could not load states.")));
                }}>
                  <option value="">Select country</option>
                  {form.country_code&&!countries.some(value=>value.code===form.country_code)&&<option value={form.country_code}>{form.country_code}</option>}
                  {countries.map(value=><option key={value.id} value={value.code}>{value.name}</option>)}
                </select></label>
                <label>State<select value={form.state} disabled={!form.country_code||referencesBusy} onChange={event=>{
                  const value=event.target.value;setForm({...form,state:value,city:"",minimum_wage_zone:""});
                  const selected=states.find(option=>option.name===value);setCities([]);setMinimumWageZones([]);
                  if(selected)void loadCitiesCombined(form.country_code,selected).then(setCities).catch(problem=>setReferenceError(errorText(problem,"Could not load cities.")));
                  if(selected)void loadMinimumWageZones(form.country_code,selected.name).then(setMinimumWageZones).catch(()=>setMinimumWageZones([]));
                }}>
                  <option value="">Select</option>
                  {form.state&&!states.some(value=>value.name===form.state)&&<option value={form.state}>{form.state}</option>}
                  {states.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
                </select></label>
              </div>
              {meta?.minimum_wage_zone_ready&&<label>Minimum wage zone<select value={form.minimum_wage_zone} disabled={!form.state||referencesBusy} onChange={event=>setForm({...form,minimum_wage_zone:event.target.value})}>
                <option value="">Not assigned</option>
                {form.minimum_wage_zone&&!minimumWageZones.some(value=>value.name===form.minimum_wage_zone)&&<option value={form.minimum_wage_zone}>{form.minimum_wage_zone} · current value</option>}
                {minimumWageZones.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
              </select></label>}
              {text("postal_code","Postal code",{maxLength:20,disabled:!meta?.ready})}
              <label>Time zone *<select required value={form.timezone} onChange={event=>setForm({...form,timezone:event.target.value})}>
                <option value="">Select</option>
                {!availableTimeZones.includes(form.timezone)&&form.timezone&&<option value={form.timezone}>{form.timezone}</option>}
                {availableTimeZones.map(value=><option key={value} value={value}>{value}</option>)}
              </select></label>
            </div>
          </div></section>
          {meta?.ready&&<details><summary>More details</summary><div className="al-grid">
            {!editing?<label>Company<select value={form.company_id} onChange={event=>setForm({...form,company_id:event.target.value})}>
              <option value="">Unassigned</option>{options.map(company=><option key={company.id} value={company.id}>{company.label}</option>)}
            </select></label>:<label>Company<input readOnly value={editing.company_name??"Unassigned"}/></label>}
            {text("gst_state_code","GST state code",{maxLength:2,minLength:2,pattern:"[0-9]{2}"})}
            <label>Professional tax<select value={form.professional_tax_applicable} onChange={event=>setForm({...form,professional_tax_applicable:event.target.value as Form["professional_tax_applicable"]})}>
              <option value="">Not confirmed</option><option value="true">Applicable</option><option value="false">Not applicable</option>
            </select></label>
            {text("latitude","Latitude",{type:"number",step:"any",min:-90,max:90})}
            {text("longitude","Longitude",{type:"number",step:"any",min:-180,max:180})}
            {text("contact_name","Contact name",{maxLength:160})}
            {text("contact_phone","Contact phone",{maxLength:40})}
            <label className="al-check"><input type="checkbox" checked={form.is_head_office} onChange={event=>setForm({...form,is_head_office:event.target.checked})}/>Head-office location</label>
          </div></details>}
        </div>
        <DialogActions busy={busy||referencesBusy} editing={Boolean(editing)} onCancel={()=>setShowForm(false)}/>
      </form>
    </AccountDialog>}
  </>;

  return <div className="locations-page">
    {!embedded && <nav className="adm-subnav locations-subnav" aria-label="Admin pages">
      <Link href="/">Admin dashboard</Link>
      <Link href="/team">Users and roles</Link>
      <Link href="/company-setup">Company setup</Link>
      <Link href="/locations?setupReturn=locations&create=1" aria-current="page">Locations</Link>
      <Link href="/masters/approval-workflows">Workflows</Link>
      <Link href="/settings/more">Settings</Link>
    </nav>}
    <PageHeading title="Work locations" description="Manage company locations, local tax references, and office details." action={<div className="core-master-actions">{session.user?.permissionCodes?.includes("hrms.masters.import")&&session.user?.permissionCodes?.includes("hrms.masters.create")&&<Link className="secondary-button" href="/imports/locations">Import</Link>}<button className="primary-button" onClick={()=>start()}><CirclePlus size={16}/>Add location</button></div>} />
    {notice&&<p className="success-banner" role="status">{notice}</p>}
    {error&&<p className="error-banner" role="alert">{error}</p>}

    {meta?.ready&&<section className="panel hr-form-panel location-catalogue">
      <div className="section-heading"><div><h2>Top up office locations</h2><p>Preview and add missing city-level references for an active company. Existing data and edits are never overwritten.</p></div></div>
      {companyError&&<p className="error-banner" role="alert">{companyError}</p>}
      <div className="hr-toolbar">
        <label>Company<select value={seedCompany} onChange={event=>{setSeedCompany(event.target.value);setPreview(null);}}>
          <option value="">Select a company</option>
          {options.map(company=><option key={company.id} value={company.id}>{company.label}</option>)}
        </select></label>
        <button className="secondary-button" disabled={busy||!seedCompany||!meta.can_seed||!!companyError} onClick={()=>void previewCatalogue()}>Preview locations</button>
      </div>
      <p className="location-note">The catalogue leaves street address, pincode, coordinates, contact details, weekly-off pattern, and holiday calendar blank. Professional-tax flags are references only and do not calculate payroll tax.</p>
      {preview&&<>
        <div className="reporting-summary location-seed-summary">
          <article className="panel reporting-stat"><div><strong>{preview.totals.to_create}</strong><span>To add</span></div></article>
          <article className="panel reporting-stat"><div><strong>{preview.totals.matched}</strong><span>Already present</span></div></article>
          <article className="panel reporting-stat"><div><strong>{preview.totals.blocked}</strong><span>Needs review</span></div></article>
        </div>
        <div className="location-preview-list">{preview.items.map(item=><div key={item.seed_code} className={`location-preview-row ${item.action}`}>
          <div><strong>{item.name}</strong><span>{item.code} · GST state {item.gst_state_code} · Professional tax {item.professional_tax_applicable?"applicable":"not marked applicable"}</span><small>{item.reason}</small></div>
          <span className={`hr-status ${item.action==="create"?"active":item.action==="blocked"?"disabled":"pending"}`}>{item.action}</span>
        </div>)}</div>
        <button className="primary-button" disabled={busy||!preview.can_commit||preview.totals.to_create===0} onClick={()=>void commitCatalogue()}>
          Add {preview.totals.to_create} missing locations
        </button>
      </>}
    </section>}

    {showForm&&<section className="panel hr-form-panel">
      <div className="section-heading"><div><h2>{editing?"Edit work location":"Add work location"}</h2><p>Use an IANA time zone, for example Asia/Kolkata.</p></div><button className="icon-button" aria-label="Close location form" onClick={closeForm}><X size={17}/></button></div>
      {referencesBusy&&<p className="location-note" role="status">Loading country, state, city, and location-code masters…</p>}
      {referenceError&&<p className="error-banner" role="alert">{referenceError} Configure these values in <a href="/platform/masters/reference-data">Reference masters</a>.</p>}
      <form className="hr-form-grid" onSubmit={event=>void save(event)}>
        <label>Location name<input required maxLength={120} autoFocus={setupReturn&&!editing} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>
        <label>City<select value={form.city} disabled={!form.state||referencesBusy} onChange={event=>setForm({...form,city:event.target.value})}>
          <option value="">Choose a city</option>
          {form.city&&!cities.some(value=>value.name===form.city)&&<option value={form.city}>{form.city} · current value not in master</option>}
          {cities.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
        </select></label>
        <label>State or region<select value={form.state} disabled={!form.country_code||referencesBusy} onChange={event=>{
          const value=event.target.value;setForm({...form,state:value,city:"",minimum_wage_zone:""});
          const selected=states.find(option=>option.name===value);setCities([]);setMinimumWageZones([]);
          if(selected)void loadCitiesCombined(form.country_code,selected).then(setCities).catch(problem=>setReferenceError(errorText(problem,"Could not load cities.")));
          if(selected)void loadMinimumWageZones(form.country_code,selected.name).then(setMinimumWageZones).catch(()=>setMinimumWageZones([]));
        }}>
          <option value="">Choose a state or region</option>
          {form.state&&!states.some(value=>value.name===form.state)&&<option value={form.state}>{form.state} · current value not in master</option>}
          {states.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
        </select></label>
        <label>Country code<select required value={form.country_code} disabled={referencesBusy} onChange={event=>{
          const value=event.target.value;setForm({...form,country_code:value,state:"",city:"",minimum_wage_zone:""});
          const selected=countries.find(option=>option.code===value);setStates([]);setCities([]);setMinimumWageZones([]);
          if(selected)void loadStatesCombined(selected).then(setStates).catch(problem=>setReferenceError(errorText(problem,"Could not load states.")));
        }}>
          <option value="">Choose a country</option>
          {form.country_code&&!countries.some(value=>value.code===form.country_code)&&<option value={form.country_code}>{form.country_code} · current value not in master</option>}
          {countries.map(value=><option key={value.id} value={value.code}>{value.name} ({value.code})</option>)}
        </select></label>
        {meta?.minimum_wage_zone_ready&&<label>Minimum wage zone<select value={form.minimum_wage_zone} disabled={!form.state||referencesBusy} onChange={event=>setForm({...form,minimum_wage_zone:event.target.value})}>
          <option value="">Not assigned</option>
          {form.minimum_wage_zone&&!minimumWageZones.some(value=>value.name===form.minimum_wage_zone)&&<option value={form.minimum_wage_zone}>{form.minimum_wage_zone} · current value</option>}
          {minimumWageZones.map(value=><option key={value.id} value={value.name}>{value.name}</option>)}
        </select></label>}
        <label>Time zone<select required value={form.timezone} onChange={event=>setForm({...form,timezone:event.target.value})}>
          <option value="">Choose a time zone</option>
          {!availableTimeZones.includes(form.timezone)&&form.timezone&&<option value={form.timezone}>{form.timezone} · current value</option>}
          {availableTimeZones.map(value=><option key={value} value={value}>{value}</option>)}
        </select></label>
        {meta?.ready&&<>
          {!editing?<label>Company<select value={form.company_id} onChange={event=>setForm({...form,company_id:event.target.value})}>
            <option value="">Unassigned legacy location</option>{options.map(company=><option key={company.id} value={company.id}>{company.label}</option>)}
          </select><span className="location-note">Company assignment cannot be changed after creation.</span></label>:
          <label>Company<input readOnly value={editing.company_name??"Unassigned"} /></label>}
          <label>Location code<select required={!editing||Boolean(editing.code)} value={form.code} disabled={referencesBusy} onChange={event=>setForm({...form,code:event.target.value})}>
            <option value="">Choose an available code</option>
            {currentLocationCodeIsLegacy&&<option value={editing?.code??""}>{editing?.code} · current, not in master</option>}
            {availableLocationCodes.map(value=><option key={value.id} value={value.code}>{value.code}</option>)}
          </select></label>
          <label className="wide-field">Street address<textarea maxLength={500} rows={2} value={form.address} onChange={event=>setForm({...form,address:event.target.value})}/></label>
          <label>Pincode<input maxLength={20} value={form.postal_code} onChange={event=>setForm({...form,postal_code:event.target.value})}/></label>
          <label>GST state code<input maxLength={2} minLength={2} pattern="[0-9]{2}" value={form.gst_state_code} onChange={event=>setForm({...form,gst_state_code:event.target.value})}/></label>
          <label>Professional tax applicability<select value={form.professional_tax_applicable} onChange={event=>setForm({...form,professional_tax_applicable:event.target.value as Form["professional_tax_applicable"]})}>
            <option value="">Not confirmed</option><option value="true">Applicable</option><option value="false">Not applicable</option>
          </select><span className="location-note">This reference flag does not determine an employee’s liability.</span></label>
          <label className="location-checkbox"><input type="checkbox" checked={form.is_head_office} onChange={event=>setForm({...form,is_head_office:event.target.checked})}/>Head-office location</label>
          <label>Latitude<input type="number" step="any" min="-90" max="90" value={form.latitude} onChange={event=>setForm({...form,latitude:event.target.value})}/></label>
          <label>Longitude<input type="number" step="any" min="-180" max="180" value={form.longitude} onChange={event=>setForm({...form,longitude:event.target.value})}/></label>
          <label>Contact name<input maxLength={160} value={form.contact_name} onChange={event=>setForm({...form,contact_name:event.target.value})}/></label>
          <label>Contact email<input type="email" maxLength={254} value={form.contact_email} onChange={event=>setForm({...form,contact_email:event.target.value})}/></label>
          <label>Contact phone<input maxLength={40} value={form.contact_phone} onChange={event=>setForm({...form,contact_phone:event.target.value})}/></label>
          <p className="location-note wide-field">Weekly-off pattern and holiday calendar remain “Not configured” until those Phase 3 masters are connected.</p>
        </>}
        <div className="hr-form-actions"><button className="primary-button" disabled={busy}>{editing?"Save changes":"Create location"}</button><button type="button" className="secondary-button" onClick={closeForm}>{setupReturn?"Return to Company setup":"Cancel"}</button></div>
      </form>
    </section>}

    <div className="locations-toolbar hr-toolbar">
      <label className="hr-search"><Search size={16}/><input aria-label="Search work locations" placeholder="Search location, city, code, or region" value={search} onChange={event=>setSearch(event.target.value)} onKeyDown={event=>{if(event.key==="Enter")void load();}}/></label>
      <label className="archive-filter"><input type="checkbox" checked={showArchived} onChange={event=>{const value=event.target.checked;setShowArchived(value);void load(undefined,false,value);}}/>Show archived</label>
      <button className="secondary-button" disabled={busy} onClick={()=>void load()}>Search</button>
    </div>
    {page&&<div className="locations-list-meta" aria-live="polite">
      <span><strong>{page.items.length}</strong> {page.items.length===1?"location":"locations"} on this page</span>
      <span className="locations-list-meta-note">{showArchived?"Including archived records":"Active records"} · 50 records per page</span>
    </div>}
    {busy&&!page?<LoadingState/>:!page?<section className="panel"><EmptyState title="Work locations are unavailable">Check your connection and try loading the list again.</EmptyState><button className="secondary-button" onClick={()=>void load()}>Try again</button></section>:
      page.items.length===0?<section className="panel"><EmptyState title={search?"No matching locations":"No work locations yet"}>{search?"Try another search or clear the filter.":"Add office locations with their local time zone."}</EmptyState>{!search&&<button className="primary-button" onClick={()=>start()}><CirclePlus size={15}/>Add your first location</button>}</section>:
      <div className="hr-card-list">{page.items.map(item=><article key={item.id} className="hr-list-card">
        <span className="module-icon blue"><MapPin size={18}/></span>
        <div className="hr-list-main">
          <div className="hr-list-title"><h2>{item.name}</h2>{item.is_head_office&&<span className="hr-status active">Head office</span>}{item.archived_at&&<span className="hr-status disabled">Archived</span>}</div>
          <p>{[item.code,item.city,item.state,item.country_code,item.timezone].filter(Boolean).join(" · ")} · {item.employee_count} {item.employee_count===1?"employee":"employees"}</p>
          {item.company_name&&<p>Company: {item.company_name}</p>}
          {(item.address||item.postal_code)&&<p>{[item.address,item.postal_code].filter(Boolean).join(" · ")}</p>}
          {item.gst_state_code&&<p>GST state {item.gst_state_code} · Professional tax {item.professional_tax_applicable===null?"not confirmed":item.professional_tax_applicable?"applicable":"not marked applicable"}</p>}
          <p>Weekly off: {item.weekly_off_pattern_id?"Configured":"Not configured"} · Holiday calendar: {item.holiday_calendar_id?"Configured":"Not configured"}</p>
          {item.source_references?.length>0&&<div className="location-source-links">{item.source_references.map((source,index)=>{
            let href="";try{const url=new URL(source.url);if(url.protocol==="https:")href=url.href;}catch{/* Ignore malformed source data. */}
            return href?<a key={`${source.label}-${index}`} href={href} target="_blank" rel="noreferrer">{source.label}<ExternalLink size={12}/></a>:null;
          })}</div>}
        </div>
        <div className="hr-card-actions"><button className="secondary-button compact-button" onClick={()=>start(item)}><Edit3 size={14}/>Edit</button><button className="secondary-button compact-button" disabled={busy} onClick={()=>void toggleArchive(item)}>{item.archived_at?"Restore":"Archive"}</button></div>
      </article>)}</div>}
    {page?.next_cursor&&<div className="hr-pagination"><button className="secondary-button" disabled={busy} onClick={()=>void load(page.next_cursor??undefined,true)}>Load more locations</button></div>}
  </div>;
}
