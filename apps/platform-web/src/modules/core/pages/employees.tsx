import { dayOf } from "../../../lib/dates";
import {EmployeeAdditionalDetails} from "./employee-additional-details";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { AlignJustify, ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, BriefcaseBusiness, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, CirclePlus, ClipboardList, CreditCard, Download, Edit3, Eye, FileText, GraduationCap, History, Landmark, LayoutGrid, List, MapPin, MoreHorizontal, Search, ShieldCheck, Trash2, Upload, UserCheck, UserRound, UsersRound, WalletCards, X } from "lucide-react";
import { api, apiResponse, downloadBlob } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { EmployeeMasterWizard, type EmployeeMasterFormData } from "./employee-master-wizard";
import { EmployeeDetailSectionEditor, type EmployeeDetailSectionKey } from "./employee-detail-section-editor";
import { EmployeeFields, EmployeeProfileTabContent, type EmployeeProfileTab } from "./employee-profile-tab-content";
import { EmployeeWall } from "./employee-wall";
import { Link, useLocation, useRoute } from "wouter";
import { useSession } from "../../../lib/session";

type Department={id:string;name:string;company_id:string|null};
type Designation={id:string;name:string;level:string|null;company_id:string|null};
type Location={id:string;name:string;city:string|null;country_code:string;timezone:string;company_id:string|null};
type EmployeeCategory={id:string;name:string};
type Employee=Omit<Partial<EmployeeMasterFormData>,"company_id"|"work_email"|"phone"|"hire_date"|"job_title"|"department_id"|"designation_id"|"location_id"|"manager_id">&{id:string;company_id:string|null;employee_code:string;full_name:string;work_email:string|null;phone:string|null;employment_type:"full_time"|"part_time"|"contractor"|"intern";status:"active"|"on_leave"|"terminated";hire_date:string|null;job_title:string|null;department_id:string|null;department_name:string|null;designation_id?:string|null;designation_name?:string|null;skill_name?:string|null;location_id?:string|null;location_name?:string|null;manager_id:string|null;manager_name:string|null;government_ids_saved?:boolean;pay_group_id?:string|null;pay_group_name?:string|null;tax_location_id?:string|null;tax_location_name?:string|null};
type Page={items:Employee[];next_cursor:string|null;total?:number;page?:number;page_size?:number;total_pages?:number};
type EmployeeSortKey="name"|"department"|"role"|"employment_type"|"status";
type Summary={employees:number;active_employees:number;departments:number;employee_limit:number|null};
type EmployeeHistory={id:string;change_type:string;effective_date:string;details:Record<string,unknown>;created_at:string;created_by_name:string|null};
type EmployeeProfile={employee:Employee;history:EmployeeHistory[]};
type EmployeeDocument={id:string;document_type_id:string|null;document_type_name:string|null;file_name:string;media_type:string;byte_size:number;created_at:string};
type EmployeeDocumentType=MasterRecord&{name:string;allowed_formats:string;max_size_mb:number;applicable_employee_types:string};
type HistoryForm={change_type:"promotion"|"transfer"|"status_change"|"manager_change"|"other";effective_date:string;details:string};
type DirectoryOption={value:string;label:string};
const profileFormSections:Partial<Record<EmployeeProfileTab,number[]>>={profile:[0,1,2,3,4,5],department:[3],jobs:[3,5]};
function DirectorySelect({label,value,options,onChange,ariaLabel,className=""}:{label?:string;value:string;options:DirectoryOption[];onChange:(value:string)=>void;ariaLabel:string;className?:string}){
  const [open,setOpen]=useState(false);
  const listId=useId();
  const rootRef=useRef<HTMLDivElement|null>(null);
  const triggerRef=useRef<HTMLButtonElement|null>(null);
  const optionRefs=useRef<Array<HTMLButtonElement|null>>([]);
  const selectedIndex=Math.max(0,options.findIndex(option=>option.value===value));
  const selected=options.find(option=>option.value===value)??options[0];
  const close=(restoreFocus=false)=>{setOpen(false);if(restoreFocus)triggerRef.current?.focus();};
  useEffect(()=>{
    if(!open)return;
    const onPointerDown=(event:PointerEvent)=>{if(!rootRef.current?.contains(event.target as Node))close();};
    const onKeyDown=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();close(true);}};
    document.addEventListener("pointerdown",onPointerDown);
    document.addEventListener("keydown",onKeyDown);
    optionRefs.current[selectedIndex]?.focus();
    return()=>{document.removeEventListener("pointerdown",onPointerDown);document.removeEventListener("keydown",onKeyDown);};
  },[open,selectedIndex]);
  const moveFocus=(from:number,direction:number)=>optionRefs.current[(from+direction+options.length)%options.length]?.focus();
  const onTriggerKeyDown=(event:ReactKeyboardEvent<HTMLButtonElement>)=>{
    if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();setOpen(true);}
    else if(event.key===" "){event.preventDefault();setOpen(current=>!current);}
  };
  const onOptionKeyDown=(event:ReactKeyboardEvent<HTMLButtonElement>,index:number)=>{
    if(event.key==="ArrowDown"){event.preventDefault();moveFocus(index,1);}
    else if(event.key==="ArrowUp"){event.preventDefault();moveFocus(index,-1);}
    else if(event.key==="Home"){event.preventDefault();optionRefs.current[0]?.focus();}
    else if(event.key==="End"){event.preventDefault();optionRefs.current[options.length-1]?.focus();}
  };
  return <div ref={rootRef} className={`directory-select ${className}${open?" is-open":""}`} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOpen(false);}}>
    {label&&<span className="directory-select-label">{label}</span>}
    <button ref={triggerRef} type="button" className="directory-select-trigger" aria-label={`${ariaLabel}: ${selected?.label??""}`} aria-haspopup="listbox" aria-controls={listId} aria-expanded={open} onClick={()=>setOpen(current=>!current)} onKeyDown={onTriggerKeyDown}>
      <span className="directory-select-value">{selected?.label??""}</span><ChevronDown size={13} aria-hidden="true"/>
    </button>
    {open&&<div className="directory-select-menu" id={listId} role="listbox" aria-label={ariaLabel}>
      {options.map((option,index)=><button ref={element=>{optionRefs.current[index]=element;}} type="button" role="option" tabIndex={-1} aria-selected={option.value===value} className={`directory-select-option${option.value===value?" is-selected":""}`} key={option.value||"all"} onKeyDown={event=>onOptionKeyDown(event,index)} onClick={()=>{onChange(option.value);close(true);}}>
        <span>{option.label}</span>{option.value===value&&<Check size={14} aria-hidden="true"/>}
      </button>)}
    </div>}
  </div>;
}
const employmentNames={full_time:"Full time",part_time:"Part time",contractor:"Contractor",intern:"Intern"};
const statusNames={active:"Active",on_leave:"On leave",terminated:"Terminated"};
const historyNames:Record<string,string>={employee_created:"Employee record created",employment_status:"Employment status updated",manager_changed:"Reporting manager updated",work_assignment:"Work assignment updated",profile_updated:"Employee profile updated",promotion:"Promotion",transfer:"Transfer",status_change:"Status change",manager_change:"Manager change",other:"Other change"};
const employeeDetailSections:{key:EmployeeDetailSectionKey;label:string;icon:typeof MapPin}[]=[
  {key:"address",label:"Address",icon:MapPin},{key:"assignments",label:"Assignments",icon:BriefcaseBusiness},{key:"bank_details",label:"Bank Details",icon:CreditCard},
  {key:"document",label:"Document",icon:FileText},{key:"family_details",label:"Family Details",icon:UsersRound},{key:"joining",label:"Joining",icon:CalendarDays},
  {key:"leave_structure",label:"Leave Structure",icon:ClipboardList},{key:"nominee_details",label:"Nominee Details",icon:UserRound},{key:"pf_tax_location",label:"PF Tax Location",icon:Landmark},
  {key:"pay_structure",label:"Pay Structure",icon:WalletCards},{key:"personal_info",label:"Personal Info",icon:UserRound},{key:"previous_details",label:"Previous Details",icon:History},
  {key:"qualification_details",label:"Qualification Details",icon:GraduationCap},{key:"reporting_manager",label:"Reporting Manager",icon:UserCheck},{key:"statutory_info",label:"Statutory Info",icon:ShieldCheck},
];

type EmployeeProfileField={label:string;value:ReactNode};
function profileText(value:unknown):string{
  if(value===null||value===undefined||(typeof value==="string"&&!value.trim()))return "Not recorded";
  if(typeof value==="boolean")return value?"Yes":"No";
  return String(value);
}
function profileDate(value:string|null|undefined):string{
  if(!value)return "Not recorded";
  const date=new Date(`${dayOf(value)}T00:00:00`);
  return Number.isNaN(date.getTime())?value:date.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
}
function addressText(...parts:Array<string|null|undefined>):string{
  return parts.filter((part):part is string=>Boolean(part?.trim())).join(", ")||"Not recorded";
}
function EmployeeProfileCategory({title,fields,note,children}:{title:string;fields?:EmployeeProfileField[];note?:string;children?:ReactNode}){
  return <section className="employee-profile-category">
    <h3>{title}</h3>
    {fields&&<EmployeeFields fields={fields}/>}
    {note&&<p className="employee-profile-category-note">{note}</p>}
    {children}
  </section>;
}
function EmployeeProfileCategories({employee,companyName,employeeCategoryName}:{employee:Employee;companyName:string;employeeCategoryName:string}){
  const genderLabels:Record<string,string>={male:"Male",female:"Female",transgender:"Transgender",non_binary:"Non-binary",prefer_not_to_say:"Prefer not to say"};
  const maritalLabels:Record<string,string>={single:"Single",married:"Married",divorced:"Divorced",widowed:"Widowed",prefer_not_to_say:"Prefer not to say"};
  return <div className="employee-profile-categories">
    <EmployeeProfileCategory title="Basic Information" fields={[
      {label:"Employee ID",value:profileText(employee.employee_code)},
      {label:"Full name",value:profileText(employee.full_name)},
      {label:"Title",value:profileText(employee.title)},
      {label:"Middle name",value:profileText(employee.middle_name)},
      {label:"Last name",value:profileText(employee.last_name)},
      {label:"Work email",value:profileText(employee.work_email)},
      {label:"Company email",value:profileText(employee.company_email)},
      {label:"Work phone",value:profileText(employee.phone)},
    ]}/>
    <EmployeeProfileCategory title="Personal Information" fields={[
      {label:"Date of birth",value:profileDate(employee.date_of_birth)},
      {label:"Gender",value:profileText(employee.gender?genderLabels[employee.gender]??employee.gender:null)},
      {label:"Marital status",value:profileText(employee.marital_status?maritalLabels[employee.marital_status]??employee.marital_status:null)},
      {label:"Religion",value:profileText(employee.religion)},
      {label:"Marriage date",value:profileDate(employee.marriage_date)},
      {label:"Nationality",value:profileText(employee.nationality)},
      {label:"Country of birth",value:profileText(employee.country_of_birth)},
      {label:"State of birth",value:profileText(employee.state_of_birth)},
      {label:"City of birth",value:profileText(employee.city_of_birth)},
      {label:"Blood group",value:profileText(employee.blood_group)},
      {label:"Identification mark",value:profileText(employee.identification_mark)},
      {label:"Extra activity",value:profileText(employee.extra_activity)},
      {label:"Personal email",value:profileText(employee.personal_email)},
    ]}/>
    <EmployeeProfileCategory title="Address Information" fields={[
      {label:"Current address",value:addressText(employee.current_address,employee.current_city,employee.current_state,employee.current_postal_code,employee.current_country_code)},
      {label:"Permanent address same as current",value:profileText(employee.permanent_same_as_current)},
      {label:"Permanent address",value:addressText(employee.permanent_address,employee.permanent_city,employee.permanent_state,employee.permanent_postal_code,employee.permanent_country_code)},
      {label:"Emergency contact",value:addressText(employee.emergency_contact_name,employee.emergency_contact_phone,employee.emergency_contact_relationship)},
    ]}/>
    <EmployeeProfileCategory title="Assignments" fields={[
      {label:"Company",value:companyName},
      {label:"Employment type",value:profileText(employee.employment_type?employmentNames[employee.employment_type]:null)},
      {label:"Employment status",value:profileText(employee.status?statusNames[employee.status]:null)},
      {label:"Job title",value:profileText(employee.job_title)},
      {label:"Joining date",value:profileDate(employee.hire_date)},
      {label:"Department",value:profileText(employee.department_name)},
      {label:"Designation",value:profileText(employee.designation_name)},
      {label:"Employee category",value:employeeCategoryName},
      {label:"Skill category",value:profileText(employee.skill_name)},
      {label:"Location",value:profileText(employee.location_name)},
      {label:"Reporting manager",value:profileText(employee.manager_name)},
    ]}/>
    <EmployeeProfileCategory title="Statutory Information" fields={[
      {label:"Government identifiers",value:employee.government_ids_saved?"Stored securely · values hidden":"No saved identifiers indicated"},
    ]} note="PAN and Aadhaar values are never shown in the profile."/>
    <EmployeeProfileCategory title="Pay Structure" fields={[
      {label:"Confirmation date",value:profileDate(employee.confirmation_date)},
    ]} note="Compensation, bank details, and payroll calculations are managed separately."/>
    <EmployeeProfileCategory title="Additional Details">
      <EmployeeAdditionalDetails employeeId={employee.id} embedded/>
    </EmployeeProfileCategory>
  </div>;
}

export async function fetchActiveManagers(){
  const all:Employee[]=[];let cursor:string|null=null;
  for(let page=0;page<200;page++){
    const params=new URLSearchParams({limit:"100",status:"active"});
    if(cursor)params.set("cursor",cursor);
    const result=await api<Page>(`/hrms/core/employees?${params}`);
    all.push(...result.items);
    if(!result.next_cursor)return all;
    cursor=result.next_cursor;
  }
  throw new Error("The active employee manager list exceeds 20,000 records.");
}

 export function EmployeesPage({detailsMode=false}:{detailsMode?:boolean}){
   const [,setLocation]=useLocation();
    const [profileRoute,profileRouteParams]=useRoute("/employees/:employeeId");
    const profileRouteId=profileRoute?profileRouteParams.employeeId:null;
    const [editRoute,editRouteParams]=useRoute("/employees/:employeeId/edit");
    const editRouteId=editRoute?editRouteParams.employeeId:null;
    const routeEmployeeId=profileRouteId??editRouteId;
    const routeEmployeeRef=useRef(routeEmployeeId);routeEmployeeRef.current=routeEmployeeId;
   const session=useSession();
   const permissionCodes=session.user?.permissionCodes??[];
   const privilegedRole=["owner","admin","hr_admin"].includes(session.user?.role??"");
   const managerDataAccess=privilegedRole||permissionCodes.some(code=>["hrms.attendance.record","hrms.attendance.edit","hrms.attendance.manage","hrms.leave.approve","hrms.leave.manage"].includes(code));
   const canViewProfileFiles=permissionCodes.includes("hrms.documents.view");
   const canUploadProfileFiles=permissionCodes.includes("hrms.documents.upload");
   const canDeleteProfileFiles=permissionCodes.includes("hrms.documents.delete");
   const canEditEmployee=permissionCodes.includes("hrms.employees.edit");
   const canViewLeaveTab=Boolean(session.user?.enabledModules?.includes("leave")&&permissionCodes.includes("hrms.leave.view")&&managerDataAccess);
   const canViewAttendanceTabs=Boolean(session.user?.enabledModules?.includes("attendance")&&permissionCodes.includes("hrms.attendance.view")&&managerDataAccess);
   const canViewRelatedData=permissionCodes.includes("hrms.employee_details.view");
   const canEditRelatedData=privilegedRole||permissionCodes.includes("hrms.employee_details.edit");
   const leaveModuleEnabled=Boolean(session.user?.enabledModules?.includes("leave"));
   const payrollModuleEnabled=Boolean(session.user?.enabledModules?.includes("payroll"));
   const visibleEmployeeDetailSections=useMemo(()=>employeeDetailSections.filter(({key})=>
     (key!=="leave_structure"||leaveModuleEnabled)&&
     (key!=="pay_structure"||payrollModuleEnabled)),[leaveModuleEnabled,payrollModuleEnabled]);
    const allProfileTabs:Array<{id:EmployeeProfileTab;label:string;visible:boolean}>=[
     {id:"activities",label:"Activities",visible:true},
     {id:"profile",label:"Profile",visible:true},
     {id:"career_history",label:"Career History",visible:true},
     {id:"department",label:"Department",visible:true},
     {id:"peers",label:"Peers",visible:permissionCodes.includes("hrms.employees.view")},
     {id:"leave",label:"Leave",visible:canViewLeaveTab},
     {id:"attendance",label:"Attendance",visible:canViewAttendanceTabs},
     {id:"time_logs",label:"Time Logs",visible:canViewAttendanceTabs},
     {id:"timesheets",label:"Timesheets",visible:canViewAttendanceTabs},
     {id:"jobs",label:"Jobs",visible:true},
     {id:"files",label:"Files",visible:canViewProfileFiles},
     {id:"related_data",label:"Related Data",visible:canViewRelatedData},
    ];
    const profileTabs=allProfileTabs.filter(tab=>tab.visible);
    const [page,setPage]=useState<Page|null>(null);const [pageNumber,setPageNumber]=useState(1);const [pageSize,setPageSize]=useState(10);const [sortKey,setSortKey]=useState<EmployeeSortKey>("name");const [sortDirection,setSortDirection]=useState<"asc"|"desc">("asc");const [departments,setDepartments]=useState<Department[]>([]);const [designations,setDesignations]=useState<Designation[]>([]);const [locations,setLocations]=useState<Location[]>([]);const [managerCandidates,setManagerCandidates]=useState<Employee[]>([]);const [companies,setCompanies]=useState<MasterRecord[]>([]);const [employeeCategories,setEmployeeCategories]=useState<EmployeeCategory[]>([]);const [companyLoadError,setCompanyLoadError]=useState("");const [summary,setSummary]=useState<Summary|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [search,setSearch]=useState("");const [status,setStatus]=useState("");const [department,setDepartment]=useState("");const [location,setLocationFilter]=useState("");const [directoryView,setDirectoryView]=useState<"list"|"grid"|"compact">("list");const [editing,setEditing]=useState<Employee|null>(null);const [showForm,setShowForm]=useState(false);const [savedGovernmentIds,setSavedGovernmentIds]=useState(false);const [notice,setNotice]=useState("");const [profile,setProfile]=useState<EmployeeProfile|null>(null);const [profileBusy,setProfileBusy]=useState(false);const [profileError,setProfileError]=useState("");const [profileSection,setProfileSection]=useState<EmployeeProfileTab>("profile");const [historyForm,setHistoryForm]=useState<HistoryForm>({change_type:"other",effective_date:new Date().toISOString().slice(0,10),details:""});
   const [employeeLookup,setEmployeeLookup]=useState("");const [employeeLookupResults,setEmployeeLookupResults]=useState<Employee[]>([]);const [employeeLookupBusy,setEmployeeLookupBusy]=useState(false);const [employeeLookupError,setEmployeeLookupError]=useState("");const [employeeLookupOpen,setEmployeeLookupOpen]=useState(false);const [employeeLookupIndex,setEmployeeLookupIndex]=useState(0);const [selectedEmployeeId,setSelectedEmployeeId]=useState<string|null>(null);
   const [detailsSectionsExpanded,setDetailsSectionsExpanded]=useState(true);
   const [detailEditor,setDetailEditor]=useState<EmployeeDetailSectionKey|null>(null);const [wizardInitialStep,setWizardInitialStep]=useState(0);
   const [relatedVersion,setRelatedVersion]=useState(0);const relatedSaved=useRef(false);
    const [documents,setDocuments]=useState<EmployeeDocument[]>([]);const [documentTypes,setDocumentTypes]=useState<EmployeeDocumentType[]>([]);const [documentTypesBusy,setDocumentTypesBusy]=useState(false);const [documentTypesError,setDocumentTypesError]=useState("");const [documentBusy,setDocumentBusy]=useState(false);const [deletingDocument,setDeletingDocument]=useState<string|null>(null);const [documentError,setDocumentError]=useState("");const [documentNotice,setDocumentNotice]=useState("");const [documentTypeId,setDocumentTypeId]=useState("");const [selectedDocumentFile,setSelectedDocumentFile]=useState<File|null>(null);const [preview,setPreview]=useState<{url:string;blob:Blob;document:EmployeeDocument}|null>(null);const [previewBusy,setPreviewBusy]=useState<string|null>(null);
  const managerCandidatesRequest=useRef<Promise<Employee[]>|null>(null);
   const documentFileInput=useRef<HTMLInputElement|null>(null);
  const wizardEmployee=useMemo(()=>editing?{...editing,work_email:editing.work_email??"",phone:editing.phone??"",hire_date:editing.hire_date??"",job_title:editing.job_title??"",department_id:editing.department_id??"",designation_id:editing.designation_id??"",location_id:editing.location_id??"",manager_id:editing.manager_id??""}:null,[editing]);
  const getManagerCandidates=()=>{if(!managerCandidatesRequest.current)managerCandidatesRequest.current=fetchActiveManagers().catch(problem=>{managerCandidatesRequest.current=null;throw problem;});return managerCandidatesRequest.current;};
     const load=async(targetPage=pageNumber,overrides:Partial<{pageSize:number;sort:EmployeeSortKey;direction:"asc"|"desc";search:string;status:string;department:string;location:string}>={})=>{setBusy(true);setError("");try{const activePageSize=overrides.pageSize??pageSize;const activeSort=overrides.sort??sortKey;const activeDirection=overrides.direction??sortDirection;const activeSearch=overrides.search??search;const activeStatus=overrides.status??status;const activeDepartment=overrides.department??department;const activeLocation=overrides.location??location;const params=new URLSearchParams({limit:String(activePageSize),page:String(targetPage),sort:activeSort,direction:activeDirection});if(activeSearch.trim())params.set("search",activeSearch.trim());if(activeStatus)params.set("status",activeStatus);if(activeDepartment)params.set("department_id",activeDepartment);if(activeLocation)params.set("location_id",activeLocation);const companyParams=new URLSearchParams({page:"1",page_size:"100",status:"all",sort:"code",direction:"asc"});const activeMasterParams=new URLSearchParams({page:"1",page_size:"100",status:"active",sort:"name",direction:"asc"});const companyPagePromise=masters.list("companies",companyParams).catch(()=>null);const categoriesPromise=masters.list("employee-categories",activeMasterParams).catch(()=>null);const [employees,teams,roles,sites,managers,counts,companyPage,categoriesPage]=await Promise.all([api<Page>(`/hrms/core/employees?${params}`),api<{items:Department[]}>(`/hrms/core/departments?limit=100`),api<{items:Designation[]}>(`/hrms/core/designations?limit=100`),api<{items:Location[]}>(`/hrms/core/locations?limit=100`),getManagerCandidates(),api<Summary>("/hrms/core/summary"),companyPagePromise,categoriesPromise]);setPage(employees);setPageNumber(targetPage);setDepartments(teams.items);setDesignations(roles.items);setLocations(sites.items);setManagerCandidates(managers);setSummary(counts);setCompanies(companyPage?.items??[]);setEmployeeCategories((categoriesPage?.items??[]).flatMap(item=>item.id&&item.name?[{id:item.id,name:item.name}]:[]));setCompanyLoadError(companyPage?"":"Company assignment choices are unavailable; other employee profile fields remain available.");}catch(e){setError(e instanceof Error?e.message:"Could not load employees.");}finally{setBusy(false);}};
   useEffect(()=>{void load(1);},[]);
   const changeSort=(key:EmployeeSortKey)=>{
     const nextDirection=sortKey===key&&sortDirection==="asc"?"desc":"asc";
     setSortKey(key);setSortDirection(nextDirection);setPageNumber(1);
     void load(1,{sort:key,direction:nextDirection});
   };
   const sortHeader=(label:string,key:EmployeeSortKey)=>{
     const active=sortKey===key;
     const SortIcon=active?(sortDirection==="asc"?ArrowUp:ArrowDown):ArrowUpDown;
     const nextDirection=active&&sortDirection==="asc"?"desc":"asc";
     return <th aria-sort={active?(sortDirection==="asc"?"ascending":"descending"):"none"}><button type="button" className="hr-sort-button" aria-label={`Sort by ${label} ${nextDirection}`} onClick={()=>changeSort(key)}>{label}<SortIcon size={12} aria-hidden="true"/></button></th>;
   };
   const totalPages=page?.total_pages??1;
   const visiblePageNumbers=Array.from(new Set([1,pageNumber-1,pageNumber,pageNumber+1,totalPages]))
     .filter(number=>number>=1&&number<=totalPages)
     .sort((left,right)=>left-right);
    const [selectedEmployeeIds,setSelectedEmployeeIds]=useState<string[]>([]);
    const selectableEmployees=page?.items??[];
    const selectedEmployees=selectableEmployees.filter(employee=>selectedEmployeeIds.includes(employee.id));
    const allVisibleSelected=selectableEmployees.length>0&&selectableEmployees.every(employee=>selectedEmployeeIds.includes(employee.id));
    useEffect(()=>{setSelectedEmployeeIds([]);},[page?.items]);
    const toggleEmployeeSelection=(id:string)=>{
      setSelectedEmployeeIds(current=>current.includes(id)?current.filter(item=>item!==id):[...current,id]);
    };
    const toggleVisibleSelection=()=>{
      setSelectedEmployeeIds(current=>allVisibleSelected
        ?current.filter(id=>!selectableEmployees.some(employee=>employee.id===id))
        :[...new Set([...current,...selectableEmployees.map(employee=>employee.id)])]);
    };
    const exportEmployees=(employees:Employee[],label:string)=>{
      if(!employees.length)return;
      const columns=["Employee","Employee ID","Work email","Department","Designation","Location","Joined","Status"];
      const rows=employees.map(employee=>[
        employee.full_name,employee.employee_code,employee.work_email??"",employee.department_name??"",
        employee.designation_name??"",employee.location_name??"",employee.hire_date?dayOf(employee.hire_date):"",statusNames[employee.status]??employee.status,
      ]);
      const csv=[columns,...rows].map(row=>row.map(value=>{
        const text=String(value);
        const safeText=/^[\s\u0000-\u001f]*[=+\-@]/.test(text)?`'${text}`:text;
        return `"${safeText.replaceAll('"','""')}"`;
      }).join(",")).join("\r\n");
      downloadBlob(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}),`zefohr-${label}-${new Date().toISOString().slice(0,10)}.csv`);
    };
  useEffect(()=>{
    const term=employeeLookup.trim();
    if(!detailsMode||selectedEmployeeId||term.length<2){setEmployeeLookupResults([]);setEmployeeLookupBusy(false);return;}
    let cancelled=false;
    const timer=window.setTimeout(async()=>{
      setEmployeeLookupBusy(true);setEmployeeLookupError("");
      try{
        const params=new URLSearchParams({limit:"20",search:term});
        const result=await api<Page>(`/hrms/core/employees?${params}`);
        if(!cancelled){setEmployeeLookupResults(result.items);setEmployeeLookupIndex(0);setEmployeeLookupOpen(true);}
      }catch(problem){
        if(!cancelled)setEmployeeLookupError(problem instanceof Error?problem.message:"Could not search employees.");
      }finally{if(!cancelled)setEmployeeLookupBusy(false);}
    },250);
    return()=>{cancelled=true;window.clearTimeout(timer);};
  },[detailsMode,employeeLookup,selectedEmployeeId]);
   const start=async(employee?:Employee,initialStep=0)=>{const startedOn=routeEmployeeRef.current;setNotice("");setError("");if(!startedOn)setProfile(null);setWizardInitialStep(initialStep);if(!employee){setEditing(null);setSavedGovernmentIds(false);setShowForm(true);return;}setBusy(true);try{const result=await api<EmployeeProfile>(`/hrms/core/employees/${employee.id}`);if(routeEmployeeRef.current!==startedOn)return;setEditing(result.employee);setSavedGovernmentIds(Boolean(result.employee.government_ids_saved));setShowForm(true);}catch(e){setError(e instanceof Error?e.message:"Could not load this employee for editing.");}finally{setBusy(false);}};
      const save=async(data:EmployeeMasterFormData)=>{
        const savedEmployeeId=editing?.id;setBusy(true);setError("");
        try{
          const body={company_id:data.company_id||null,employee_code:data.employee_code.trim(),full_name:data.full_name.trim(),title:data.title.trim()||null,middle_name:data.middle_name.trim()||null,last_name:data.last_name.trim()||null,work_email:data.work_email.trim()||null,company_email:data.company_email.trim()||null,phone:data.phone.trim()||null,employment_type:data.employment_type,status:data.status,hire_date:data.hire_date||null,confirmation_date:data.confirmation_date||null,job_title:data.job_title.trim()||null,department_id:data.department_id||null,designation_id:data.designation_id||null,employee_category_id:data.employee_category_id||null,skill_option_id:data.skill_option_id||null,location_id:data.location_id||null,manager_id:data.manager_id||null,date_of_birth:data.date_of_birth||null,gender:data.gender||null,marital_status:data.marital_status||null,religion:data.religion.trim()||null,marriage_date:data.marriage_date||null,nationality:data.nationality.trim()||null,country_of_birth:data.country_of_birth.trim()||null,state_of_birth:data.state_of_birth.trim()||null,city_of_birth:data.city_of_birth.trim()||null,blood_group:data.blood_group||null,identification_mark:data.identification_mark.trim()||null,extra_activity:data.extra_activity.trim()||null,personal_email:data.personal_email.trim()||null,current_address:data.current_address.trim()||null,current_city:data.current_city.trim()||null,current_state:data.current_state.trim()||null,current_postal_code:data.current_postal_code.trim()||null,current_country_code:data.current_country_code.trim()||null,permanent_address:data.permanent_address.trim()||null,permanent_city:data.permanent_city.trim()||null,permanent_state:data.permanent_state.trim()||null,permanent_postal_code:data.permanent_postal_code.trim()||null,permanent_country_code:data.permanent_country_code.trim()||null,permanent_same_as_current:data.permanent_same_as_current,emergency_contact_name:data.emergency_contact_name.trim()||null,emergency_contact_phone:data.emergency_contact_phone.trim()||null,emergency_contact_relationship:data.emergency_contact_relationship.trim()||null,...(data.pan!==undefined?{pan:data.pan}:{}),...(data.aadhaar!==undefined?{aadhaar:data.aadhaar}:{})};
          const result=await api<{login?:{email:string;status:"pending";setup_invitation_sent:false}}>(editing?`/hrms/core/employees/${editing.id}`:"/hrms/core/employees",{method:editing?"PATCH":"POST",body:JSON.stringify(body)});
          if(routeEmployeeId){managerCandidatesRequest.current=null;await refreshSelectedProfile().catch(()=>setProfileError("Your changes were saved, but the latest details could not be loaded. Refresh the page."));}
          setShowForm(false);setEditing(null);setSavedGovernmentIds(false);
          setNotice(editing?"Employee record updated.":result.login
            ?`Employee added. Login created for ${result.login.email} and is pending. No setup email was sent; a Super Admin can send it later.`
            :"Employee added.");
          managerCandidatesRequest.current=null;
          await load(1);
           if(detailsMode&&savedEmployeeId){const [profileResult,files]=await Promise.all([api<EmployeeProfile>(`/hrms/core/employees/${savedEmployeeId}`),canViewProfileFiles?api<{items:EmployeeDocument[]}>(`/hrms/core/employees/${savedEmployeeId}/documents`):Promise.resolve({items:[] as EmployeeDocument[]})]);setProfile(profileResult);setDocuments(files.items);}
        }catch(e){throw new Error(e instanceof Error?e.message:"Could not save employee.");}
        finally{setBusy(false);}
      };
     const openProfile=async(id:string)=>{setProfileBusy(true);setProfileError("");setDocumentError("");setDocumentNotice("");setDocuments([]);setDocumentTypeId("");setSelectedDocumentFile(null);if(documentFileInput.current)documentFileInput.current.value="";setPreview(current=>{if(current)URL.revokeObjectURL(current.url);return null;});setProfile(null);setProfileSection(detailsMode?"profile":"activities");try{const [result,files]=await Promise.all([api<EmployeeProfile>(`/hrms/core/employees/${id}`),canViewProfileFiles?api<{items:EmployeeDocument[]}>(`/hrms/core/employees/${id}/documents`):Promise.resolve({items:[] as EmployeeDocument[]})]);setProfile(result);setDocuments(files.items);setHistoryForm({change_type:"other",effective_date:new Date().toISOString().slice(0,10),details:""});}catch(e){setProfileError(e instanceof Error?e.message:"Could not load employee profile.");}finally{setProfileBusy(false);}};
      const goToProfile=(id:string)=>{setNotice("");setLocation(`/employees/${encodeURIComponent(id)}`);};
      const goToEdit=(id:string)=>{setNotice("");setLocation(`/employees/${encodeURIComponent(id)}/edit`);};
      const goBack=()=>{
        if(showForm){cancelWizard();return;}
        setNotice("");setError("");setProfileError("");setDetailEditor(null);
        if(preview)URL.revokeObjectURL(preview.url);
        setPreview(null);setProfile(null);setLocation("/employees");
      };
      useEffect(()=>{
        setShowForm(false);setEditing(null);setSavedGovernmentIds(false);setDetailEditor(null);
        if(routeEmployeeId)void openProfile(routeEmployeeId);
      },[routeEmployeeId]);
     const chooseDetailSection=(section:EmployeeDetailSectionKey)=>{setNotice("");setProfileError("");if(section==="document"){setProfileSection("files");setDetailEditor(null);return;}setProfileSection(routeEmployeeId?"related_data":"profile");setDetailEditor(section);};
     const refreshSelectedProfile=async()=>{if(!profile)return;const id=profile.employee.id;managerCandidatesRequest.current=null;const [result,files,managers]=await Promise.all([api<EmployeeProfile>(`/hrms/core/employees/${id}`),canViewProfileFiles?api<{items:EmployeeDocument[]}>(`/hrms/core/employees/${id}/documents`):Promise.resolve({items:[] as EmployeeDocument[]}),fetchActiveManagers()]);setProfile(result);setDocuments(files.items);setManagerCandidates(managers);};
     const chooseEmployee=(employee:Employee)=>{setDetailEditor(null);setSelectedEmployeeId(employee.id);setEmployeeLookup(`${employee.full_name} · ${employee.employee_code}`);setEmployeeLookupOpen(false);setEmployeeLookupError("");void openProfile(employee.id);};
       const cancelWizard=()=>{const employeeId=editing?.id;setShowForm(false);setEditing(null);setSavedGovernmentIds(false);if(detailsMode&&employeeId)void openProfile(employeeId);};
      useEffect(()=>{
         if(!profile||profileSection!=="files"||!canViewProfileFiles||!canUploadProfileFiles)return;
        let active=true;
        setDocumentTypesBusy(true);setDocumentTypesError("");
        const query=new URLSearchParams({page:"1",page_size:"100",status:"active",sort:"name",direction:"asc"});
        masters.list("document-types",query)
          .then(result=>{if(active)setDocumentTypes(result.items as EmployeeDocumentType[]);})
          .catch(problem=>{if(active){setDocumentTypes([]);setDocumentTypesError(problem instanceof Error?problem.message:"Could not load document types.");}})
          .finally(()=>{if(active)setDocumentTypesBusy(false);});
        return()=>{active=false;};
       },[profile?.employee.id,profileSection,canViewProfileFiles,canUploadProfileFiles]);
      const applicableDocumentTypes=useMemo(()=>documentTypes.filter(type=>{
        const today=new Date().toISOString().slice(0,10);
        if(type.status!=="active"||(type.effective_from&&type.effective_from>today)||(type.effective_to&&type.effective_to<today))return false;
        const values=type.applicable_employee_types.split(/[,\n;]/).map(value=>value.trim().toLowerCase()).filter(Boolean);
        return !values.length||values.includes(profile?.employee.employment_type??"");
      }),[documentTypes,profile?.employee.employment_type]);
      const selectedDocumentType=documentTypes.find(type=>type.id===documentTypeId);
      const documentFileAccept=selectedDocumentType?.allowed_formats.split(/[,\n;]/).map(value=>value.trim().toLowerCase()).filter(Boolean).map(format=>`.${format}`).join(",")||".pdf,.jpg,.jpeg,.png";
      const uploadDocument=async()=>{
        if(!profile)return;
        const file=selectedDocumentFile;
        const type=applicableDocumentTypes.find(item=>item.id===documentTypeId);
        if(!type){setDocumentError("Choose an active document type for this employee.");return;}
        if(!file){setDocumentError("Choose a document file.");return;}
        if(file.size<1||file.size>Number(type.max_size_mb)*1024*1024){setDocumentError(`Choose a document no larger than ${type.max_size_mb} MB.`);return;}
        setDocumentBusy(true);setDocumentError("");setDocumentNotice("");
        try{
          await apiResponse(`/hrms/core/employees/${profile.employee.id}/documents`,{
            method:"POST",
            headers:{"Content-Type":"application/octet-stream","X-File-Name":encodeURIComponent(file.name),"X-File-Media-Type":file.type,"X-Document-Type-Id":type.id},
            body:file,
          });
          const result=await api<{items:EmployeeDocument[]}>(`/hrms/core/employees/${profile.employee.id}/documents`);
          setDocuments(result.items);setDocumentTypeId("");setSelectedDocumentFile(null);
          if(documentFileInput.current)documentFileInput.current.value="";
          setDocumentNotice("Employee document uploaded.");
        }catch(e){setDocumentError(e instanceof Error?e.message:"Could not upload the employee document.");}
        finally{setDocumentBusy(false);}
      };
      const deleteDocument=async(document:EmployeeDocument)=>{
        if(!profile||!window.confirm(`Delete ${document.document_type_name??document.file_name}? This cannot be undone.`))return;
        setDeletingDocument(document.id);setDocumentError("");setDocumentNotice("");
        try{
          await api(`/hrms/core/employees/${profile.employee.id}/documents/${document.id}`,{method:"DELETE"});
          setDocuments(items=>items.filter(item=>item.id!==document.id));
          setPreview(current=>{if(current?.document.id===document.id){URL.revokeObjectURL(current.url);return null;}return current;});
          setDocumentNotice("Employee document deleted.");
        }catch(e){setDocumentError(e instanceof Error?e.message:"Could not delete the employee document.");}
        finally{setDeletingDocument(null);}
      };
   const showDocument=async(document:EmployeeDocument)=>{if(!profile)return;setPreviewBusy(document.id);setDocumentError("");try{const response=await apiResponse(`/hrms/core/employees/${profile.employee.id}/documents/${document.id}/content`);const blob=await response.blob();const url=URL.createObjectURL(blob);setPreview(current=>{if(current)URL.revokeObjectURL(current.url);return {url,blob,document};});}catch(e){setDocumentError(e instanceof Error?e.message:"Could not open the employee document.");}finally{setPreviewBusy(null);}};
   useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
  const addHistory=async(event:FormEvent)=>{event.preventDefault();if(!profile)return;setBusy(true);setProfileError("");try{await api(`/hrms/core/employees/${profile.employee.id}/history`,{method:"POST",body:JSON.stringify(historyForm)});setProfile(await api<EmployeeProfile>(`/hrms/core/employees/${profile.employee.id}`));setHistoryForm({...historyForm,details:""});setNotice("Employment history added.");}catch(e){setProfileError(e instanceof Error?e.message:"Could not add employment history.");}finally{setBusy(false);}};
      const wallHistory=useMemo(()=>(profile?.history??[]).map(item=>({id:item.id,title:historyNames[item.change_type]??"Employment update",created_at:item.created_at,created_by_name:item.created_by_name})),[profile?.history]);
      // Tabs whose details come from the employee record, and the form sections each one edits.
      const formSections=profileFormSections[profileSection];
      const editingHere=Boolean(routeEmployeeId&&showForm&&formSections);
      const editInTab=(employee:Employee)=>{if(!formSections)setProfileSection("profile");setDetailEditor(null);void start(employee);};
      const closeDetailEditor=()=>{setDetailEditor(null);if(relatedSaved.current){relatedSaved.current=false;setRelatedVersion(version=>version+1);}};
      const detailSectionEditor=detailEditor&&profile?<EmployeeDetailSectionEditor inline={Boolean(routeEmployeeId)} section={detailEditor} employee={profile.employee} departments={departments} designations={designations} locations={locations} managers={managerCandidates} onClose={closeDetailEditor} onSaved={async()=>{await refreshSelectedProfile();relatedSaved.current=true;}}/>:null;
      const employeeForm=showForm?<EmployeeMasterWizard employee={wizardEmployee} submitting={busy} savedGovernmentIds={savedGovernmentIds} initialStep={wizardInitialStep} inlineSections={routeEmployeeId?formSections??profileFormSections.profile:undefined} onHiddenError={()=>setProfileSection("profile")} companies={companies} employeeCategories={employeeCategories}
      departments={editing?.department_id&&!departments.some(item=>item.id===editing.department_id)?[...departments,{id:editing.department_id,name:`${editing.department_name??"Current department"} · current assignment`,company_id:editing.company_id??null}]:departments}
      designations={editing?.designation_id&&!designations.some(item=>item.id===editing.designation_id)?[...designations,{id:editing.designation_id,name:`${editing.designation_name??"Current designation"} · current assignment`,level:null,company_id:editing.company_id??null}]:designations}
      locations={editing?.location_id&&!locations.some(item=>item.id===editing.location_id)?[...locations,{id:editing.location_id,name:`${editing.location_name??"Current location"} · current assignment`,city:null,country_code:"",timezone:"",company_id:editing.company_id??null}]:locations}
      managers={editing?.manager_id&&!managerCandidates.some(item=>item.id===editing.manager_id)?[...managerCandidates.filter(item=>item.id!==editing.id),{id:editing.manager_id,full_name:`${editing.manager_name??"Current manager"} · current assignment`,employee_code:""}]:managerCandidates.filter(item=>item.id!==editing?.id)}
        onCancel={cancelWizard} onSubmit={save}/>:null;
      const profileShell=(profile:EmployeeProfile,content:ReactNode)=>routeEmployeeId
        ?<EmployeeWall key={profile.employee.id} employee={profile.employee} history={wallHistory} documents={documents} tabs={profileTabs} section={profileSection} onSection={section=>{setDetailEditor(null);setProfileSection(section);}}
          loadActiveEmployees={getManagerCandidates} canViewAttendance={canViewAttendanceTabs} canViewLeave={canViewLeaveTab} canViewFiles={canViewProfileFiles}
          showEdit={canEditEmployee} editEnabled={editRoute} editBusy={busy||showForm} onEdit={()=>editInTab(profile.employee)} onBack={goBack}>{content}</EmployeeWall>
        :<section className="panel employee-profile-panel"><div className="section-heading"><div><h2>{profile.employee.full_name}</h2><p>{profile.employee.employee_code} · {profile.employee.work_email??"No work email"}</p></div><button className="icon-button" aria-label="Close employee profile" onClick={()=>{setDetailEditor(null);if(preview)URL.revokeObjectURL(preview.url);setPreview(null);setProfile(null);if(detailsMode){setSelectedEmployeeId(null);setEmployeeLookup("");}}}><X size={17}/></button></div>{content}</section>;
      return <>{routeEmployeeId&&!profile&&<button type="button" className="secondary-button employee-screen-back" onClick={goBack}><ArrowLeft size={16} aria-hidden="true"/>Back</button>}
  {detailsMode&&!showForm&&<PageHeading title="Employee Details" description="Search for an employee to view or add profile details."/>}
  {notice&&<p className="success-banner" role="status">{notice}</p>}{error&&<p className="error-banner" role="alert">{error}</p>}
    {detailsMode&&!showForm&&<section className="panel employee-lookup-panel" aria-labelledby="employee-lookup-heading">
      <div><h2 id="employee-lookup-heading">Find an employee</h2><p>Search by name, employee code, or work email.</p></div>
      <div className="employee-lookup-field">
        <label htmlFor="employee-lookup">Employee</label>
        <div className="employee-lookup-input-wrap"><Search size={17}/><input id="employee-lookup" role="combobox" aria-autocomplete="list" aria-expanded={employeeLookupOpen&&!selectedEmployeeId} aria-controls="employee-lookup-options" aria-activedescendant={employeeLookupOpen&&employeeLookupResults[employeeLookupIndex]?`employee-lookup-option-${employeeLookupIndex}`:undefined} autoComplete="off" placeholder="Start typing a name, ID, or email" value={employeeLookup}
          onFocus={()=>{if(!selectedEmployeeId&&employeeLookup.trim().length>=2)setEmployeeLookupOpen(true);}}
          onChange={event=>{setEmployeeLookup(event.target.value);setSelectedEmployeeId(null);setProfile(null);setEmployeeLookupResults([]);setEmployeeLookupIndex(0);setEmployeeLookupOpen(true);setEmployeeLookupError("");}}
          onKeyDown={event=>{if(event.key==="Escape"){setEmployeeLookupOpen(false);return;}if(event.key==="ArrowDown"&&employeeLookupResults.length){event.preventDefault();setEmployeeLookupIndex(index=>Math.min(employeeLookupResults.length-1,index+1));}if(event.key==="ArrowUp"&&employeeLookupResults.length){event.preventDefault();setEmployeeLookupIndex(index=>Math.max(0,index-1));}if(event.key==="Enter"&&employeeLookupOpen&&employeeLookupResults.length){event.preventDefault();chooseEmployee(employeeLookupResults[employeeLookupIndex]??employeeLookupResults[0]!);}}}/>
        </div>
        {employeeLookupOpen&&!selectedEmployeeId&&employeeLookup.trim().length>=2&&<div className="employee-lookup-results" id="employee-lookup-options" role="listbox" aria-label="Employee search results">
          {employeeLookupBusy&&<div className="employee-lookup-message" role="status">Searching employees…</div>}
          {!employeeLookupBusy&&employeeLookupResults.map((employee,index)=><button type="button" role="option" id={`employee-lookup-option-${index}`} aria-selected={index===employeeLookupIndex} key={employee.id} onClick={()=>chooseEmployee(employee)}>
            <span><strong>{employee.full_name}</strong><small>{employee.employee_code}{employee.work_email?` · ${employee.work_email}`:""}</small></span><span className="employee-lookup-result-meta">{employee.department_name??"Employee"}</span>
          </button>)}
          {!employeeLookupBusy&&!employeeLookupResults.length&&!employeeLookupError&&<div className="employee-lookup-message">No matching employees found.</div>}
        </div>}
        {employeeLookupError&&<p className="error-banner" role="alert">{employeeLookupError}</p>}
      </div>
      <p className="employee-lookup-note">Select an employee to review their profile, upload documents, add employment history, or use <strong>Add details</strong> to update their profile.</p>
    </section>}
   {showForm&&companyLoadError&&<p className="hr-directory-note" role="note">{companyLoadError}</p>}
      {!routeEmployeeId&&employeeForm}
   {(!showForm||routeEmployeeId)&&<>
     {!detailsMode&&!routeEmployeeId&&<section className="directory-console" aria-label="Employee directory controls">
     <div className="directory-console-top">
          <div className="directory-count"><DirectorySelect className="directory-scope-menu" ariaLabel="Employee group" value={status} options={[{value:"",label:"All employees"},...Object.entries(statusNames).map(([value,label])=>({value,label:`${label} employees`}))]} onChange={value=>{setStatus(value);setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{status:value});}}/><span>{page?.total??summary?.employees??0} employees</span></div>
       <div className="directory-console-actions">
         {canEditEmployee&&<Link className="secondary-button directory-skills" href="/employees/skills"><GraduationCap size={15}/>Skill categories</Link>}
         {session.user?.permissionCodes?.includes("hrms.employees.create")&&<Link className="secondary-button directory-import" href="/upload"><Upload size={15}/>Import</Link>}
           <button type="button" className="secondary-button directory-export" title="Export current page" aria-label="Export current page" disabled={!page?.items.length} onClick={()=>page&&exportEmployees(page.items,"current-page")}><Download size={15}/>Export</button>
         <button type="button" className="primary-button directory-add" onClick={()=>setLocation("/employees/new")}><CirclePlus size={16}/>Add employee</button>
       </div>
     </div>
     <div className="directory-toolbar">
       <label className="hr-search directory-search"><Search size={16}/><input aria-label="Search employees" placeholder="Search by name, ID or email" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){setPageNumber(1);setSelectedEmployeeIds([]);void load(1);}}}/></label>
        <DirectorySelect className="directory-filter directory-department-filter" label="Department" ariaLabel="Department filter" value={department} options={[{value:"",label:"All departments"},...departments.map(item=>({value:item.id,label:item.name}))]} onChange={value=>{setDepartment(value);setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{department:value});}}/>
        <DirectorySelect className="directory-filter directory-location-filter" label="Location" ariaLabel="Location filter" value={location} options={[{value:"",label:"All locations"},...locations.map(item=>({value:item.id,label:item.name}))]} onChange={value=>{setLocationFilter(value);setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{location:value});}}/>
        <DirectorySelect className="directory-filter directory-status-filter" label="Status" ariaLabel="Status filter" value={status} options={[{value:"",label:"All statuses"},...Object.entries(statusNames).map(([value,label])=>({value,label}))]} onChange={value=>{setStatus(value);setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{status:value});}}/>
        <DirectorySelect className="directory-sort" label="Sort" ariaLabel="Sort employees" value={sortKey} options={[{value:"name",label:"Name A–Z"},{value:"department",label:"Department"},{value:"role",label:"Designation"},{value:"employment_type",label:"Employment"},{value:"status",label:"Status"}]} onChange={value=>changeSort(value as EmployeeSortKey)}/>
        <div className="directory-view-toggle" role="group" aria-label="Employee display">
          <button type="button" aria-label="List view" title="List view" aria-pressed={directoryView==="list"} className={directoryView==="list"?"selected":""} onClick={()=>setDirectoryView("list")}><List size={16}/></button>
          <button type="button" aria-label="Grid view" title="Grid view" aria-pressed={directoryView==="grid"} className={directoryView==="grid"?"selected":""} onClick={()=>setDirectoryView("grid")}><LayoutGrid size={16}/></button>
          <button type="button" aria-label="Compact view" title="Compact view" aria-pressed={directoryView==="compact"} className={directoryView==="compact"?"selected":""} onClick={()=>setDirectoryView("compact")}><AlignJustify size={16}/></button>
        </div>
     </div>
      {(department||location||status)&&<div className="directory-applied-filters"><span>Filters applied:</span>{department&&<button type="button" onClick={()=>{setDepartment("");setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{department:""});}}>Department: {departments.find(item=>item.id===department)?.name??"Selected"} <X size={12}/></button>}{location&&<button type="button" onClick={()=>{setLocationFilter("");setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{location:""});}}>Location: {locations.find(item=>item.id===location)?.name??"Selected"} <X size={12}/></button>}{status&&<button type="button" onClick={()=>{setStatus("");setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{status:""});}}>Status: {statusNames[status as keyof typeof statusNames]??status} <X size={12}/></button>}<button className="directory-clear-filters" type="button" onClick={()=>{setDepartment("");setLocationFilter("");setStatus("");setPageNumber(1);setSelectedEmployeeIds([]);void load(1,{department:"",location:"",status:""});}}>Clear all</button></div>}
   </section>}
   {profileBusy&&(detailsMode||routeEmployeeId)&&<LoadingState label="Loading employee profile…"/>}
   {profileError&&<p className="error-banner" role="alert">{profileError}</p>}
    {profile&&(detailsMode||profile.employee.id===routeEmployeeId)&&profileShell(profile,<>
       {/* Stays mounted while other tabs are viewed so unsaved changes are kept. */}
       {routeEmployeeId&&employeeForm&&<div hidden={!editingHere}>{employeeForm}</div>}
       {detailsMode&&<section className="employee-legacy-details" aria-label="Employee detail sections">
         <div className="employee-legacy-details-heading">
           <span><ClipboardList size={14}/>Details</span>
           <div className="employee-legacy-details-actions">
              {canEditEmployee&&<button type="button" className="secondary-button compact-button" onClick={()=>void start(profile.employee)}><Edit3 size={13}/>Add details</button>}
             <button type="button" className="employee-legacy-collapse" aria-label={detailsSectionsExpanded?"Collapse details sections":"Expand details sections"} aria-expanded={detailsSectionsExpanded} aria-controls="employee-detail-section-grid" onClick={()=>setDetailsSectionsExpanded(value=>!value)}><ChevronDown size={15} className={detailsSectionsExpanded?"expanded":""}/></button>
           </div>
         </div>
         {detailsSectionsExpanded&&<div className="employee-legacy-details-grid" id="employee-detail-section-grid">{visibleEmployeeDetailSections.map(({key,label,icon:Icon})=><button type="button" className="employee-legacy-section-card" key={key} onClick={()=>chooseDetailSection(key)}><Icon size={13}/><span>{label}</span></button>)}</div>}
       </section>}
        {profileSection==="profile"&&routeEmployeeId&&!editingHere&&<EmployeeProfileCategories
         employee={profile.employee}
         companyName={profile.employee.company_id?companies.find(item=>item.id===profile.employee.company_id)?.legal_name??companies.find(item=>item.id===profile.employee.company_id)?.code??"Current company":"Unassigned"}
         employeeCategoryName={profile.employee.employee_category_id?employeeCategories.find(item=>item.id===profile.employee.employee_category_id)?.name??"Current category":"Not assigned"}
       />}
        {profileSection==="profile"&&!routeEmployeeId&&<EmployeeAdditionalDetails employeeId={profile.employee.id}/>}
        {profileSection==="profile"&&!detailsMode&&!routeEmployeeId&&<>
    <dl className="employee-profile-grid">
     <div><dt>Employment</dt><dd>{employmentNames[profile.employee.employment_type]}</dd></div><div><dt>Status</dt><dd>{statusNames[profile.employee.status]}</dd></div><div><dt>Job title</dt><dd>{profile.employee.job_title??"Not set"}</dd></div><div><dt>Department</dt><dd>{profile.employee.department_name??"Not assigned"}</dd></div><div><dt>Designation</dt><dd>{profile.employee.designation_name??"Not assigned"}</dd></div><div><dt>Location</dt><dd>{profile.employee.location_name??"Not assigned"}</dd></div><div><dt>Manager</dt><dd>{profile.employee.manager_name??"Not assigned"}</dd></div><div><dt>Hire date</dt><dd>{profile.employee.hire_date??"Not recorded"}</dd></div>
      <div><dt>Date of birth</dt><dd>{profile.employee.date_of_birth??"Not recorded"}</dd></div>
      <div><dt>Personal email</dt><dd>{profile.employee.personal_email??"Not recorded"}</dd></div>
      <div><dt>Nationality</dt><dd>{profile.employee.nationality??"Not recorded"}</dd></div>
      <div><dt>Confirmation date</dt><dd>{profile.employee.confirmation_date??"Not recorded"}</dd></div>
      <div><dt>Current address</dt><dd>{[profile.employee.current_address,profile.employee.current_city,profile.employee.current_state,profile.employee.current_postal_code,profile.employee.current_country_code].filter(Boolean).join(", ")||"Not recorded"}</dd></div>
      <div><dt>Permanent address</dt><dd>{[profile.employee.permanent_address,profile.employee.permanent_city,profile.employee.permanent_state,profile.employee.permanent_postal_code,profile.employee.permanent_country_code].filter(Boolean).join(", ")||"Not recorded"}</dd></div>
      <div><dt>Emergency contact</dt><dd>{[profile.employee.emergency_contact_name,profile.employee.emergency_contact_phone,profile.employee.emergency_contact_relationship].filter(Boolean).join(" · ")||"Not recorded"}</dd></div>
      <div><dt>Government identifiers</dt><dd>{profile.employee.government_ids_saved?"Stored securely · values hidden":"Not recorded"}</dd></div>
    </dl>
     </>}
        {profileSection==="files"&&<section className="employee-documents-section" aria-labelledby="employee-documents-heading">
         <div className="section-heading"><div><h3 id="employee-documents-heading">Employee files</h3><p>Private files are visible only to authorized HR users.</p></div>{permissionCodes.includes("hrms.masters.view")&&<Link className="secondary-button compact-button" href="/masters/document-types">Manage document types</Link>}</div>
        {canUploadProfileFiles&&<form className="employee-document-upload-form" onSubmit={event=>{event.preventDefault();void uploadDocument();}}>
          <label><span>Document type <strong aria-hidden="true">*</strong></span><select required value={documentTypeId} disabled={documentTypesBusy||documentBusy||!applicableDocumentTypes.length} onChange={event=>setDocumentTypeId(event.target.value)}><option value="">{documentTypesBusy?"Loading document types…":"Select document type"}</option>{applicableDocumentTypes.map(type=><option key={type.id} value={type.id}>{type.name}</option>)}</select></label>
          <label><span>Choose file <strong aria-hidden="true">*</strong></span><input ref={documentFileInput} type="file" required accept={documentFileAccept} disabled={documentBusy||!documentTypeId} onChange={event=>setSelectedDocumentFile(event.currentTarget.files?.[0]??null)} /></label>
          <button type="submit" className="primary-button" disabled={documentBusy||!documentTypeId||!selectedDocumentFile}><Upload size={14}/>{documentBusy?"Uploading…":"Upload document"}</button>
       </form>
        }
       {documentTypesError&&<p className="error-banner" role="alert">{documentTypesError}</p>}
       {!documentTypesBusy&&!documentTypesError&&!applicableDocumentTypes.length&&<p className="muted-copy">No active document types apply to this employee. Add standard types or create a type in Document Types.</p>}
       {documentError&&<p className="error-banner" role="alert">{documentError}</p>}{documentNotice&&<p className="success-banner" role="status">{documentNotice}</p>}
        {documents.length===0?<p className="muted-copy">No employee files have been uploaded.</p>:<ul className="employee-document-list">{documents.map(document=><li key={document.id}><span className="employee-document-icon"><FileText size={17}/></span><span className="employee-document-name"><strong>{document.document_type_name??document.file_name}</strong><small>{document.file_name} · {document.media_type} · {(document.byte_size/1024).toFixed(0)} KB · {new Date(document.created_at).toLocaleDateString()}</small></span><button type="button" className="secondary-button compact-button" disabled={previewBusy===document.id||deletingDocument===document.id} onClick={()=>void showDocument(document)}><Eye size={14}/>{previewBusy===document.id?"Opening…":"Preview"}</button>{canDeleteProfileFiles&&<button type="button" className="secondary-button compact-button" disabled={deletingDocument===document.id} onClick={()=>void deleteDocument(document)}><Trash2 size={14}/>{deletingDocument===document.id?"Deleting…":"Delete"}</button>}</li>)}</ul>}
      </section>}
     {preview&&<div className="employee-document-preview" role="dialog" aria-modal="true" aria-label={`Preview ${preview.document.file_name}`}><div className="employee-document-preview-heading"><strong>{preview.document.file_name}</strong><div><button className="secondary-button compact-button" onClick={()=>downloadBlob(preview.blob,preview.document.file_name)}><Download size={14}/>Download</button><button className="icon-button" aria-label="Close document preview" onClick={()=>{URL.revokeObjectURL(preview.url);setPreview(null);}}><X size={16}/></button></div></div>{preview.document.media_type.startsWith("image/")?<img src={preview.url} alt={`Preview of ${preview.document.file_name}`}/>:<iframe title={`Preview of ${preview.document.file_name}`} sandbox="" src={preview.url}/>}</div>}
      {profileSection==="career_history"&&!detailsMode&&<><div className="employee-history-section"><div className="employee-tab-heading"><h2>Career History</h2><strong>{profile.history.length} {profile.history.length===1?"entry":"entries"}</strong></div>
     {profile.history.length===0?<p className="muted-copy">No employment changes have been recorded.</p>:<ol className="employee-history-list">{profile.history.map(item=>{const after=item.details?.after&&typeof item.details.after==="object"?item.details.after as Record<string,unknown>:null;const detail=typeof item.details?.note==="string"?item.details.note:after?Object.entries(after).map(([key,value])=>`${key.replace(/_/g," ")}: ${String(value??"—")}`).join(" · "):typeof item.details?.employee_code==="string"?`Employee ID ${item.details.employee_code}`:"Record updated";return <li key={item.id}><div><strong>{historyNames[item.change_type]??"Employment update"}</strong><time dateTime={item.effective_date}>{profileDate(item.effective_date)}</time></div><p>{detail}</p>{item.created_by_name&&<small>Recorded by {item.created_by_name}</small>}</li>;})}</ol>}
    </div>
     {canEditRelatedData&&<details className="employee-history-add"><summary><CirclePlus size={14} aria-hidden="true"/>Add an employment change</summary><form className="history-entry-form" onSubmit={event=>void addHistory(event)}>
     <div className="hr-form-grid"><label>Change type<select value={historyForm.change_type} onChange={event=>setHistoryForm({...historyForm,change_type:event.target.value as HistoryForm["change_type"]})}><option value="promotion">Promotion</option><option value="transfer">Transfer</option><option value="status_change">Status change</option><option value="manager_change">Manager change</option><option value="other">Other</option></select></label><label>Effective date<input required type="date" value={historyForm.effective_date} onChange={event=>setHistoryForm({...historyForm,effective_date:event.target.value})}/></label><label className="history-details-field">Details<textarea required maxLength={2000} rows={2} value={historyForm.details} onChange={event=>setHistoryForm({...historyForm,details:event.target.value})}/></label></div>
     <button className="secondary-button" disabled={busy}>Add history entry</button>
     </form></details>}</>}
      {routeEmployeeId&&!editingHere&&profileSection!=="activities"&&profileSection!=="profile"&&profileSection!=="career_history"&&profileSection!=="files"&&<EmployeeProfileTabContent
        tab={profileSection}
        employee={profile.employee}
        companyName={profile.employee.company_id?companies.find(item=>item.id===profile.employee.company_id)?.legal_name??companies.find(item=>item.id===profile.employee.company_id)?.code??"Current company":"Unassigned"}
        employeeCategoryName={profile.employee.employee_category_id?employeeCategories.find(item=>item.id===profile.employee.employee_category_id)?.name??"Current category":"Not assigned"}
        relatedSections={visibleEmployeeDetailSections}
        canEditRelatedData={canEditRelatedData}
        editDisabled={canEditEmployee&&!editRoute}
        onEditSection={chooseDetailSection}
        editingSection={detailEditor}
        editor={detailSectionEditor}
        refreshKey={relatedVersion}
      />}
    </>)}
    {!routeEmployeeId&&detailSectionEditor}
      {!detailsMode&&!routeEmployeeId&&(busy&&!page?<LoadingState/>:!page?<section className="panel"><EmptyState title="Employees are unavailable">Check your connection and try loading the directory again.</EmptyState><button className="secondary-button" onClick={()=>void load()}>Try again</button></section>:page.items.length===0?<section className="panel"><EmptyState title={search||status||department||location?"No matching employees":"Your directory is ready"}>{search||status||department||location?"Adjust the filters or add a new employee.":"Add employee records here. No demo employees are inserted into your workspace."}</EmptyState><button className="primary-button" onClick={()=>setLocation("/employees/new")}><CirclePlus size={15}/>Add your first employee</button></section>:<>
      <div className={`employee-table-panel${directoryView==="grid"?" is-grid":""}${directoryView==="compact"?" is-compact":""}`}>
         {selectedEmployees.length>0&&<div className="directory-selection-bar"><strong>{selectedEmployees.length} selected</strong><span>Selection is limited to this page.</span><button type="button" onClick={()=>exportEmployees(selectedEmployees,"selected")}><Download size={14}/>Export selected</button><button type="button" className="directory-selection-clear" onClick={()=>setSelectedEmployeeIds([])}>Clear selection</button></div>}
         <div className="table-scroll hr-table-scroll directory-table-scroll"><table className="hr-table directory-table"><thead><tr><th className="directory-check-cell"><input type="checkbox" aria-label="Select all employees on this page" checked={allVisibleSelected} onChange={toggleVisibleSelection}/></th>{sortHeader("Employee","name")}<th>ID</th>{sortHeader("Department","department")}<th>Designation</th><th>Location</th><th>Joined</th>{sortHeader("Status","status")}<th className="directory-row-menu-cell"><span className="sr-only">Actions</span></th></tr></thead><tbody>{page.items.map(e=><tr key={e.id} className={selectedEmployeeIds.includes(e.id)?"directory-row-selected":""}><td className="directory-check-cell"><input type="checkbox" aria-label={`Select ${e.full_name}`} checked={selectedEmployeeIds.includes(e.id)} onChange={()=>toggleEmployeeSelection(e.id)}/></td><td><button type="button" className="directory-employee-link" onClick={()=>goToProfile(e.id)}><span className="directory-avatar" aria-hidden="true">{e.full_name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</span><span><strong>{e.full_name}</strong><small>{e.work_email??"No work email"}</small></span></button></td><td>{e.employee_code}</td><td>{e.department_name??"—"}</td><td>{e.designation_name??"—"}</td><td>{e.location_name??"—"}</td><td>{e.hire_date?new Date(`${dayOf(e.hire_date)}T00:00:00`).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}):"—"}</td><td><span className={`hr-status ${e.status}`}>{statusNames[e.status]}</span></td><td className="directory-row-menu-cell"><details className="directory-row-menu"><summary aria-label={`Actions for ${e.full_name}`}><MoreHorizontal size={18}/></summary><div role="menu" aria-label={`Actions for ${e.full_name}`}><button type="button" role="menuitem" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");goToProfile(e.id);}}>View profile</button>{canEditEmployee&&<button type="button" role="menuitem" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");goToEdit(e.id);}}>Edit employee</button>}</div></details></td></tr>)}</tbody></table></div>
         <div className="employee-card-list directory-mobile-list">{page.items.map(e=><article className="employee-mobile-card directory-mobile-card" key={e.id}><label className="directory-mobile-select"><input type="checkbox" aria-label={`Select ${e.full_name}`} checked={selectedEmployeeIds.includes(e.id)} onChange={()=>toggleEmployeeSelection(e.id)}/>Select row</label><div className="employee-mobile-heading"><div className="directory-mobile-person"><span className="directory-avatar" aria-hidden="true">{e.full_name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</span><span><strong>{e.full_name}</strong><span>{e.work_email??e.employee_code}</span></span></div><span className={`hr-status ${e.status}`}>{statusNames[e.status]}</span></div><dl><div><dt>ID</dt><dd>{e.employee_code}</dd></div><div><dt>Department</dt><dd>{e.department_name??"Not assigned"}</dd></div><div><dt>Designation</dt><dd>{e.designation_name??"Not assigned"}</dd></div><div><dt>Location</dt><dd>{e.location_name??"Not assigned"}</dd></div><div><dt>Joined</dt><dd>{e.hire_date??"—"}</dd></div></dl><div className="employee-row-actions"><button className="secondary-button compact-button" onClick={()=>goToProfile(e.id)}>View profile</button>{canEditEmployee&&<button className="secondary-button compact-button" onClick={()=>goToEdit(e.id)}><Edit3 size={14}/>Edit employee</button>}</div></article>)}</div>
        <div className="employee-table-footer">
          <span>Showing {(pageNumber-1)*pageSize+1}–{Math.min(pageNumber*pageSize,page.total??page.items.length)} of {page.total??page.items.length}</span>
          <div className="employee-table-footer-actions">
            <label className="hr-page-size">Rows per page<select aria-label="Rows per page" value={pageSize} onChange={event=>{const nextSize=Number(event.target.value);setPageSize(nextSize);setPageNumber(1);void load(1,{pageSize:nextSize});}}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label>
            <nav className="hr-directory-pagination" aria-label="Employee pages">
              <button type="button" className="secondary-button compact-button" aria-label="First page" title="First page" disabled={busy||pageNumber<=1} onClick={()=>void load(1)}><ChevronsLeft size={14}/><span className="pagination-button-text">First</span></button>
              <button type="button" className="secondary-button compact-button" aria-label="Previous page" disabled={busy||pageNumber<=1} onClick={()=>void load(pageNumber-1)}><ChevronLeft size={14}/><span className="pagination-button-text">Previous</span></button>
              {visiblePageNumbers.map((number,index)=><span className="hr-page-number-group" key={number}>{index>0&&number-visiblePageNumbers[index-1]!>1&&<span className="hr-page-ellipsis" aria-hidden="true">…</span>}<button type="button" className={`hr-page-number${number===pageNumber?" active":""}`} aria-label={`Page ${number}`} aria-current={number===pageNumber?"page":undefined} disabled={busy} onClick={()=>void load(number)}>{number}</button></span>)}
              <button type="button" className="secondary-button compact-button" aria-label="Next page" disabled={busy||pageNumber>=totalPages} onClick={()=>void load(pageNumber+1)}><span className="pagination-button-text">Next</span><ChevronRight size={14}/></button>
              <button type="button" className="secondary-button compact-button" aria-label="Last page" title="Last page" disabled={busy||pageNumber>=totalPages} onClick={()=>void load(totalPages)}><span className="pagination-button-text">Last</span><ChevronsRight size={14}/></button>
            </nav>
          </div>
        </div>
      </div>
    </>)}
   </>}
 </>;
}
