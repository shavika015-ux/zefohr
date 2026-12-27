import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { CirclePlus, LoaderCircle, Save, X } from "lucide-react";
import { api } from "../../../lib/api";
import type { EmployeeMasterFormData } from "./employee-master-wizard";
import "./employee-detail-section-editor.css";

export type EmployeeDetailSectionKey =
  | "address" | "assignments" | "bank_details" | "document" | "family_details"
  | "joining" | "leave_structure" | "nominee_details" | "pf_tax_location"
  | "pay_structure" | "personal_info" | "previous_details" | "qualification_details"
  | "reporting_manager" | "statutory_info";

export type EmployeeDetailEditorEmployee = Omit<Partial<EmployeeMasterFormData>,
  "company_id"|"work_email"|"phone"|"hire_date"|"job_title"|"department_id"|"designation_id"|"location_id"|"manager_id"> & {
  id:string;company_id?:string|null;employee_code:string;full_name:string;
  employee_category_name?:string|null;skill_name?:string|null;
  work_email?:string|null;phone?:string|null;hire_date?:string|null;job_title?:string|null;
  department_id?:string|null;designation_id?:string|null;location_id?:string|null;manager_id?:string|null;
  government_ids_saved?:boolean;tax_location_id?:string|null;pay_group_id?:string|null;
};
type Option={id:string;name:string;company_id?:string|null;city?:string|null;level?:string|null;archived_at?:string|null};
type SalaryStructureOption={id:string;code:string;name:string;grade_name:string;currency_code:string;status:"draft"|"active"|"inactive";effective_from:string|null;effective_to:string|null};
type PayStructureResponse={
  company_id:string|null;pay_group_id:string|null;salary_structure_id:string|null;
  annual_ctc:string|null;annual_ctc_ready:boolean;
  pay_groups:Option[];salary_structures:SalaryStructureOption[];
};
type ManagerOption={id:string;full_name:string;company_id?:string|null;employee_code?:string};
type Row=Record<string,unknown>;
type LeaveType={id:string;name:string;code:string;archived_at:string|null};
type LeaveItem={employee_id:string;accrual_start_on:string|null;opening_balance:number;configured:boolean;available_days:number|null};
type LeaveBalanceResponse={items:LeaveItem[]};
type Props={
  section:EmployeeDetailSectionKey;employee:EmployeeDetailEditorEmployee;departments:Option[];designations:Option[];
  locations:Option[];managers:ManagerOption[];onClose:()=>void;onSaved:()=>Promise<void>;
  /** Renders in place, without the dialog. */
  inline?:boolean;
};

const labels:Record<EmployeeDetailSectionKey,string>={
  address:"Address",assignments:"Assignments",bank_details:"Bank Details",document:"Document",
  family_details:"Family Details",joining:"Joining",leave_structure:"Leave Structure",
  nominee_details:"Nominee Details",pf_tax_location:"PF Tax Location",pay_structure:"Pay Structure",
  personal_info:"Personal Info",previous_details:"Previous Details",
  qualification_details:"Qualification Details",reporting_manager:"Reporting Manager",statutory_info:"Statutory Info",
};
const profileFields:Partial<Record<EmployeeDetailSectionKey,string[]>>={
  address:["current_address","current_city","current_state","current_postal_code","current_country_code","permanent_address","permanent_city","permanent_state","permanent_postal_code","permanent_country_code","permanent_same_as_current"],
  assignments:["job_title","department_id","designation_id","employee_category_id","skill_option_id","location_id"],
  joining:["hire_date","confirmation_date","employment_type","status"],
  personal_info:["title","middle_name","last_name","date_of_birth","gender","marital_status","religion","marriage_date","nationality","country_of_birth","state_of_birth","city_of_birth","blood_group","identification_mark","extra_activity","personal_email","company_email"],
  reporting_manager:["manager_id"],
};

function emptyFor(section:EmployeeDetailSectionKey,employee:EmployeeDetailEditorEmployee):Row {
  const employeeRecord=employee as unknown as Record<string,unknown>;
  if(section==="pay_structure")return {pay_group_id:employee.pay_group_id??"",salary_structure_id:"",annual_ctc:""};
  if(profileFields[section])return Object.fromEntries(profileFields[section]!.map(key=>[key,employeeRecord[key]??(key==="permanent_same_as_current"?false:"")]));
  if(section==="bank_details")return {account_holder:"",bank_name:"",branch:"",ifsc:"",account_number:"",account_number_saved:false,account_number_hint:""};
  if(section==="pf_tax_location")return {tax_location_id:employee.tax_location_id??"",uan:"",pf_number:"",esi_number:"",uan_saved:false,pf_number_saved:false,esi_number_saved:false};
  if(section==="family_details")return {members:[]};
  if(section==="nominee_details")return {nominees:[]};
  if(section==="previous_details")return {employments:[]};
  if(section==="qualification_details")return {qualifications:[]};
  return {};
}

function Field({label,children,className=""}:{label:string;children:ReactNode;className?:string}){
  return <label className={`employee-detail-field ${className}`}><span>{label}</span>{children}</label>;
}

export function EmployeeDetailSectionEditor({section,employee,departments,designations,locations,managers,onClose,onSaved,inline=false}:Props){
  const [form,setForm]=useState<Row>(()=>emptyFor(section,employee));
  const [payGroups,setPayGroups]=useState<Option[]>([]);
  const [salaryStructures,setSalaryStructures]=useState<SalaryStructureOption[]>([]);
  const [annualCtcReady,setAnnualCtcReady]=useState(false);
  const [leaveTypes,setLeaveTypes]=useState<LeaveType[]>([]);
  const [employeeCategories,setEmployeeCategories]=useState<Option[]>([]);
  const [skills,setSkills]=useState<Option[]>([]);
  const [lookupSuggestions,setLookupSuggestions]=useState<Record<string,string[]>>({});
  const [leaveRows,setLeaveRows]=useState<Row[]>([]);
  const [busy,setBusy]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  useEffect(()=>{
    let cancelled=false;
    setBusy(true);setError("");setNotice("");
    const load=async()=>{
      try{
        if(section==="family_details"||section==="nominee_details"||section==="previous_details"||section==="qualification_details"||section==="bank_details"||section==="pf_tax_location"){
          const result=await api<{data:Row}>(`/hrms/core/employees/${employee.id}/details/${section}`);
          if(!cancelled)setForm({...emptyFor(section,employee),...result.data});
        }else if(section==="pay_structure"){
          const result=await api<PayStructureResponse>(`/hrms/payroll/setup/employees/${employee.id}/pay-structure`);
          if(!cancelled){
            setPayGroups(result.pay_groups);
            setSalaryStructures(result.salary_structures);
            setAnnualCtcReady(result.annual_ctc_ready);
            setForm({
              pay_group_id:result.pay_group_id??"",
              salary_structure_id:result.salary_structure_id??"",
              annual_ctc:result.annual_ctc??"",
            });
          }
        }else if(section==="assignments"){
          const [options,skillOptions]=await Promise.all(["employee-categories","skills"].map(kind=>
            api<{items:Option[]}>(`/hrms/core/department-options?kind=${kind}&limit=100`).catch(()=>({items:[] as Option[]}))));
          if(!cancelled){setEmployeeCategories(options!.items);setSkills(skillOptions!.items);setForm(emptyFor(section,employee));}
        }else if(section==="leave_structure"){
          const result=await api<{items:LeaveType[]}>("/hrms/leave/types");
          const active=result.items.filter(item=>!item.archived_at);
          const balances=await Promise.all(active.map(type=>api<LeaveBalanceResponse>(`/hrms/leave/balances?leave_type_id=${encodeURIComponent(type.id)}`)));
          if(!cancelled){
            setLeaveTypes(active);
            setLeaveRows(active.map((type,index)=>{
              const item=balances[index]?.items.find(entry=>entry.employee_id===employee.id);
              return {leave_type_id:type.id,name:type.name,accrual_start_on:item?.accrual_start_on??"",opening_balance:item?.configured?String(item.opening_balance):"",available_days:item?.available_days};
            }));
          }
        }else if(!cancelled)setForm(emptyFor(section,employee));
      }catch(problem){
        if(!cancelled)setError(problem instanceof Error?problem.message:`Could not load ${labels[section].toLowerCase()}.`);
      }finally{if(!cancelled)setBusy(false);}
    };
    void load();
    return()=>{cancelled=true;};
  },[section,employee]);

  useEffect(()=>{
    const sources:Record<string,string>={
      relationship:"relationship-types",level:"education-levels",qualification:"qualifications",
      specialization:"specializations",institution:"institutions",skills:"skills",
    };
    const keys=section==="family_details"||section==="nominee_details"
      ?["relationship"]
      :section==="qualification_details"?["level","qualification","specialization","institution","skills"]:[];
    let cancelled=false;
    setLookupSuggestions({});
    if(!keys.length)return;
    void Promise.all(keys.map(async field=>{
      try{
        const query=new URLSearchParams({page:"1",page_size:"100",status:"active",sort:"name",direction:"asc"});
        const result=await api<{items:{name:string|null}[]}>(`/hrms/masters/${sources[field]}?${query}`);
        return [field,result.items.flatMap(item=>item.name?[item.name]:[])] as const;
      }catch{return [field,[]] as const;}
    })).then(entries=>{if(!cancelled)setLookupSuggestions(Object.fromEntries(entries));});
    return()=>{cancelled=true;};
  },[section]);

  const set=(key:string,value:unknown)=>setForm(current=>({...current,[key]:value}));
  const field=(key:string)=>String(form[key]??"");
  const matchesCompany=(item:Option)=>employee.company_id?item.company_id===employee.company_id:!item.company_id;
  const currentOptions=useMemo(()=>locations.filter(matchesCompany),[locations,employee.company_id]);
  const visibleDepartments=departments.filter(matchesCompany);
  const visibleDesignations=designations.filter(matchesCompany);
  const visibleManagers=employee.company_id?managers.filter(item=>item.company_id===employee.company_id):managers.filter(item=>!item.company_id);
  const rowsFor=(key:string)=>Array.isArray(form[key])?form[key] as Row[]:[];
  const addRow=(key:string,blank:Row)=>set(key,[...rowsFor(key),blank]);
  const updateRow=(key:string,index:number,name:string,value:unknown)=>set(key,rowsFor(key).map((row,i)=>i===index?{...row,[name]:value}:row));
  const removeRow=(key:string,index:number)=>set(key,rowsFor(key).filter((_,i)=>i!==index));
  const input=(label:string,key:string,type="text",className="")=><Field key={key} label={label} className={className}><input type={type} value={field(key)} onChange={event=>set(key,event.target.value)}/></Field>;
  const select=(label:string,key:string,options:{value:string;label:string}[])=><Field key={key} label={label}><select value={field(key)} onChange={event=>set(key,event.target.value)}><option value="">Select</option>{options.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>;

  const showSensitiveStatus=(name:string)=>Boolean(form[`${name}_saved`]);
  const renderRepeated=(key:string,items:{name:string;label:string;type?:string}[],blank:Row)=>{
    const rows=rowsFor(key);
    return <div className="employee-detail-repeater">
      <div className="employee-detail-repeater-heading"><div><h3>{labels[section]}</h3><p>Add, edit, or remove records for this employee.</p></div><button type="button" className="secondary-button compact-button" onClick={()=>addRow(key,blank)}><CirclePlus size={14}/>Add</button></div>
      {!rows.length&&<p className="muted-copy">No details added yet.</p>}
      {rows.map((row,index)=><fieldset className="employee-detail-row" key={`${key}-${index}`}><legend>{items[0]?.label} {index+1}</legend><button type="button" className="icon-button employee-detail-row-remove" aria-label={`Remove ${items[0]?.label} ${index+1}`} onClick={()=>removeRow(key,index)}><X size={14}/></button><div className="employee-detail-fields">{items.map(item=>{const suggestions=lookupSuggestions[item.name]??[];const listId=`employee-${section}-${item.name}-options`;return <Field key={item.name} label={item.label}><input type={item.type??"text"} list={suggestions.length?listId:undefined} value={String(row[item.name]??"")} onChange={event=>updateRow(key,index,item.name,item.type==="number"?(event.target.value===""?"":Number(event.target.value)):event.target.value)}/>{suggestions.length>0&&<datalist id={listId}>{suggestions.map(option=><option key={option} value={option}/>)}</datalist>}</Field>;})}</div>{typeof row.is_dependent==="boolean"&&<label className="employee-detail-checkbox"><input type="checkbox" checked={row.is_dependent===true} onChange={event=>updateRow(key,index,"is_dependent",event.target.checked)}/>Dependent</label>}</fieldset>)}
    </div>;
  };

  const content=()=>{
    switch(section){
      case "address":return <div className="employee-detail-fields">
        <Field label="Current address" className="employee-detail-span"><textarea rows={2} value={field("current_address")} onChange={event=>set("current_address",event.target.value)}/></Field>
        {input("Current city","current_city")}{input("Current state","current_state")}{input("Current postal code","current_postal_code")}{input("Current country code","current_country_code")}
        <label className="employee-detail-checkbox"><input type="checkbox" checked={Boolean(form.permanent_same_as_current)} onChange={event=>set("permanent_same_as_current",event.target.checked)}/>Permanent address same as current</label>
        {!Boolean(form.permanent_same_as_current)&&<><Field label="Permanent address" className="employee-detail-span"><textarea rows={2} value={field("permanent_address")} onChange={event=>set("permanent_address",event.target.value)}/></Field>{input("Permanent city","permanent_city")}{input("Permanent state","permanent_state")}{input("Permanent postal code","permanent_postal_code")}{input("Permanent country code","permanent_country_code")}</>}
      </div>;
      case "assignments":return <div className="employee-detail-fields">
        {input("Job title","job_title")}
        {select("Department","department_id",visibleDepartments.map(item=>({value:item.id,label:item.name})))}
        {select("Designation","designation_id",visibleDesignations.map(item=>({value:item.id,label:item.name})))}
        {select("Employee category","employee_category_id",[
          ...(employee.employee_category_id&&!employeeCategories.some(item=>item.id===employee.employee_category_id)
            ?[{value:employee.employee_category_id,label:employee.employee_category_name??"Current category (inactive)"}]:[]),
          ...employeeCategories.map(item=>({value:item.id,label:item.name})),
        ])}
        {select("Skill category","skill_option_id",[
          ...(employee.skill_option_id&&!skills.some(item=>item.id===employee.skill_option_id)
            ?[{value:employee.skill_option_id,label:employee.skill_name??"Current skill (inactive)"}]:[]),
          ...skills.map(item=>({value:item.id,label:item.name})),
        ])}
        {select("Work location","location_id",currentOptions.map(item=>({value:item.id,label:`${item.name}${item.city?` · ${item.city}`:""}`})))}
      </div>;
      case "joining":return <div className="employee-detail-fields">
        {input("Joining date","hire_date","date")}{input("Confirmation date","confirmation_date","date")}
        {select("Employment type","employment_type",[{value:"full_time",label:"Full time"},{value:"part_time",label:"Part time"},{value:"contractor",label:"Contractor"},{value:"intern",label:"Intern"}])}
        {select("Employment status","status",[{value:"active",label:"Active"},{value:"on_leave",label:"On leave"},{value:"terminated",label:"Terminated"}])}
      </div>;
      case "personal_info":return <div className="employee-detail-fields">
        {select("Title","title",["Mr.","Ms.","Mrs.","Dr.","Prof."].map(value=>({value,label:value})))}
        {input("Middle name","middle_name")}{input("Last name","last_name")}{input("Date of birth","date_of_birth","date")}
        {select("Gender","gender",[{value:"male",label:"Male"},{value:"female",label:"Female"},{value:"transgender",label:"Transgender"},{value:"non_binary",label:"Non-binary"},{value:"prefer_not_to_say",label:"Prefer not to say"}])}
        {select("Marital status","marital_status",[{value:"single",label:"Single"},{value:"married",label:"Married"},{value:"divorced",label:"Divorced"},{value:"widowed",label:"Widowed"},{value:"prefer_not_to_say",label:"Prefer not to say"}])}
        {input("Religion","religion")}{input("Marriage date","marriage_date","date")}{input("Nationality","nationality")}
        {input("Country of birth","country_of_birth")}{input("State of birth","state_of_birth")}{input("City of birth","city_of_birth")}
        {select("Blood group","blood_group",["A+","A-","B+","B-","AB+","AB-","O+","O-"].map(value=>({value,label:value})))}
        {input("Identification mark","identification_mark")}{input("Extra activity","extra_activity")}{input("Personal email","personal_email","email")}{input("Company email","company_email","email")}
      </div>;
      case "reporting_manager":return <div className="employee-detail-fields">{select("Reporting manager","manager_id",visibleManagers.filter(item=>item.id!==employee.id).map(item=>({value:item.id,label:`${item.full_name}${item.employee_code?` · ${item.employee_code}`:""}`})))}</div>;
      case "statutory_info":return <div className="employee-detail-fields">
        <div className="employee-detail-privacy-note employee-detail-span">Saved PAN and Aadhaar values are never shown. Leave a field blank to keep it unchanged; use the removal checkboxes to clear a saved value.</div>
        {input("PAN","pan")}{input("Aadhaar","aadhaar")}
        {Boolean(employee.government_ids_saved)&&<><label className="employee-detail-checkbox"><input type="checkbox" checked={Boolean(form.remove_pan)} onChange={event=>set("remove_pan",event.target.checked)}/>Remove saved PAN</label><label className="employee-detail-checkbox"><input type="checkbox" checked={Boolean(form.remove_aadhaar)} onChange={event=>set("remove_aadhaar",event.target.checked)}/>Remove saved Aadhaar</label></>}
      </div>;
      case "bank_details":return <div className="employee-detail-fields">
        <div className="employee-detail-privacy-note employee-detail-span">Bank account numbers are encrypted and write-only. {form.account_number_saved?`Saved account: ${String(form.account_number_hint??"")}.`:"No account number is saved."} Enter a new number to replace it; leave blank to keep it.</div>
        {input("Account holder","account_holder")}{input("Bank name","bank_name")}{input("Branch","branch")}{input("IFSC","ifsc")}{input("Account number","account_number")}
        {Boolean(form.account_number_saved)&&<label className="employee-detail-checkbox"><input type="checkbox" checked={Boolean(form.clear_account_number)} onChange={event=>set("clear_account_number",event.target.checked)}/>Remove saved account number</label>}
      </div>;
      case "pf_tax_location":return <div className="employee-detail-fields">
        <div className="employee-detail-privacy-note employee-detail-span">UAN, PF and ESI numbers are encrypted and write-only. Leave blank to keep saved values unchanged.</div>
        {select("Tax location","tax_location_id",currentOptions.map(item=>({value:item.id,label:`${item.name}${item.city?` · ${item.city}`:""}`})))}
        {input("UAN","uan")}{input("PF number","pf_number")}{input("ESI number","esi_number")}
        {(["uan","pf_number","esi_number"] as const).map(key=>showSensitiveStatus(key)&&<label className="employee-detail-checkbox" key={key}><input type="checkbox" checked={Boolean(form[`clear_${key}`])} onChange={event=>set(`clear_${key}`,event.target.checked)}/>Remove saved {key==="pf_number"?"PF number":key.toUpperCase()}</label>)}
      </div>;
      case "family_details":return renderRepeated("members",[
        {name:"name",label:"Name"},{name:"relationship",label:"Relationship"},{name:"date_of_birth",label:"Date of birth",type:"date"},
        {name:"gender",label:"Gender"},{name:"phone",label:"Phone"},{name:"email",label:"Email"},{name:"occupation",label:"Occupation"},
      ],{name:"",relationship:"",date_of_birth:"",gender:"",phone:"",email:"",occupation:"",is_dependent:false});
      case "nominee_details":return renderRepeated("nominees",[
        {name:"name",label:"Name"},{name:"relationship",label:"Relationship"},{name:"share_percent",label:"Share %",type:"number"},{name:"phone",label:"Phone"},{name:"address",label:"Address"},
      ],{name:"",relationship:"",share_percent:0,phone:"",address:""});
      case "previous_details":return renderRepeated("employments",[
        {name:"employer_name",label:"Employer"},{name:"job_title",label:"Job title"},{name:"start_date",label:"Start date",type:"date"},{name:"end_date",label:"End date",type:"date"},{name:"reason_for_leaving",label:"Reason for leaving"},
      ],{employer_name:"",job_title:"",start_date:"",end_date:"",reason_for_leaving:""});
      case "qualification_details":return renderRepeated("qualifications",[
        {name:"level",label:"Education level"},{name:"qualification",label:"Qualification"},{name:"specialization",label:"Specialization"},{name:"institution",label:"Institution"},{name:"skills",label:"Skills / certifications"},{name:"year_of_passing",label:"Year",type:"number"},{name:"grade",label:"Grade"},
      ],{level:"",qualification:"",specialization:"",institution:"",skills:"",year_of_passing:"",grade:""});
      case "leave_structure":return <div className="employee-detail-leave-list">
        {!leaveTypes.length?<p className="muted-copy">No active leave policies are configured yet.</p>:leaveRows.map((row,index)=><div className="employee-detail-leave-row" key={String(row.leave_type_id)}>
          <strong>{String(row.name)}</strong><Field label="Accrual start date"><input type="date" value={String(row.accrual_start_on??"")} onChange={event=>setLeaveRows(current=>current.map((item,i)=>i===index?{...item,accrual_start_on:event.target.value}:item))}/></Field>
          <Field label="Opening balance (days)"><input type="number" min="0" step="0.25" value={String(row.opening_balance??"")} onChange={event=>setLeaveRows(current=>current.map((item,i)=>i===index?{...item,opening_balance:event.target.value}:item))}/></Field>
          <span className="employee-detail-leave-available">{row.available_days===null?"Not set":`${row.available_days} days available`}</span>
        </div>)}
      </div>;
      case "pay_structure":return <div className="employee-detail-fields">
        <Field label="Pay group"><select value={field("pay_group_id")} onChange={event=>set("pay_group_id",event.target.value)}><option value="">No pay group</option>{payGroups.map(group=><option key={group.id} value={group.id}>{group.name}{group.archived_at?" (archived)":""}</option>)}</select></Field>
        <Field label="Salary structure"><select value={field("salary_structure_id")} onChange={event=>set("salary_structure_id",event.target.value)} disabled={!employee.company_id}>
          <option value="">No salary structure</option>{salaryStructures.map(structure=><option key={structure.id} value={structure.id}>{structure.grade_name} · {structure.name}{structure.status!=="active"?" (inactive)":""}</option>)}
        </select></Field>
        <Field label="Annual CTC (₹)"><input type="number" min="0.01" step="0.01" inputMode="decimal"
          value={field("annual_ctc")} disabled={!annualCtcReady||!field("salary_structure_id")}
          onChange={event=>set("annual_ctc",event.target.value)} placeholder="Enter approved annual CTC"/></Field>
        <div className="employee-detail-privacy-note employee-detail-span">
          The assigned template and annual CTC prefill editable payroll entries. CTC is stored encrypted; statutory deductions and LOP adjustments are not calculated here.
        </div>
        {!annualCtcReady&&<div className="employee-detail-privacy-note employee-detail-span">Employee CTC storage needs tenant migration 034 applied.</div>}
      </div>;
      case "document":return <p className="muted-copy">Use the employee’s private document library.</p>;
    }
  };

  const submit=async(event:FormEvent)=>{
    event.preventDefault();setSaving(true);setError("");setNotice("");
    try{
      if(section==="statutory_info"){
        const body:Row={};
        if(String(form.pan??"").trim())body.pan=String(form.pan).trim();
        if(String(form.aadhaar??"").trim())body.aadhaar=String(form.aadhaar).trim();
        if(form.remove_pan===true)body.pan=null;
        if(form.remove_aadhaar===true)body.aadhaar=null;
        if(!Object.keys(body).length)throw new Error("Enter a new value or select a saved value to remove.");
        await api(`/hrms/core/employees/${employee.id}`,{method:"PATCH",body:JSON.stringify(body)});
      }else if(section==="pay_structure"){
        await api(`/hrms/payroll/setup/employees/${employee.id}/pay-structure`,{
          method:"PUT",body:JSON.stringify({
            pay_group_id:String(form.pay_group_id??"")||null,
            salary_structure_id:String(form.salary_structure_id??"")||null,
            ...(annualCtcReady?{annual_ctc:String(form.annual_ctc??"").trim()||null}:{}),
          }),
        });
      }else if(profileFields[section]){
        const body:Row={};
        for(const key of profileFields[section]!){
          const value=form[key];
          body[key]=value===undefined||value===""?null:value;
        }
        await api(`/hrms/core/employees/${employee.id}`,{method:"PATCH",body:JSON.stringify(body)});
      }else if(section==="bank_details"||section==="family_details"||section==="nominee_details"||section==="previous_details"||section==="qualification_details"||section==="pf_tax_location"){
        const body={...form};
        if(section==="bank_details"&&typeof body.account_number==="string"&&!body.account_number.trim())delete body.account_number;
        for(const key of ["account_number_saved","account_number_hint","uan_saved","pf_number_saved","esi_number_saved"])delete body[key];
        for(const key of ["date_of_birth","start_date","end_date"])if(body[key]==="")body[key]=null;
        if(body.year_of_passing==="")body.year_of_passing=null;
        if(section==="bank_details")for(const key of ["account_holder","bank_name","branch","ifsc"])if(body[key]==="")body[key]=null;
        if(section==="pf_tax_location"&&body.tax_location_id==="")body.tax_location_id=null;
        if(section==="family_details"&&Array.isArray(body.members)){
          body.members=body.members.map(member=>{
            if(!member||typeof member!=="object")return member;
            const row={...(member as Record<string,unknown>)};
            if(row.email==="")row.email=null;
            return row;
          });
        }
        await api(`/hrms/core/employees/${employee.id}/details/${section}`,{method:"PUT",body:JSON.stringify(body)});
      }else if(section==="leave_structure"){
        for(const row of leaveRows){
          if(!String(row.accrual_start_on??"")||String(row.opening_balance??"")==="")continue;
          await api(`/hrms/leave/balances/${employee.id}/${String(row.leave_type_id)}`,{method:"PUT",body:JSON.stringify({accrual_start_on:row.accrual_start_on,opening_balance:Number(row.opening_balance)})});
        }
      }
      await onSaved();setNotice(`${labels[section]} saved.`);window.setTimeout(onClose,350);
    }catch(problem){setError(problem instanceof Error?problem.message:`Could not save ${labels[section].toLowerCase()}.`);}
    finally{setSaving(false);}
  };

  const editor=busy?<div className="employee-detail-editor-loading"><LoaderCircle size={18}/>Loading section…</div>:<form onSubmit={submit}>
        <div className="employee-detail-editor-body">{content()}</div>
        {error&&<p className="error-banner" role="alert">{error}</p>}{notice&&<p className="success-banner" role="status">{notice}</p>}
        <footer className="employee-detail-editor-footer"><button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className="primary-button" disabled={saving}><Save size={14}/>{saving?"Saving…":"Save changes"}</button></footer>
      </form>;
  if(inline)return <div className="employee-detail-inline">{editor}</div>;
  return <div className="employee-detail-editor-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!saving)onClose();}}>
    <section className="employee-detail-editor" role="dialog" aria-modal="true" aria-labelledby="employee-detail-editor-title">
      <header className="employee-detail-editor-heading"><div><span>Employee details</span><h2 id="employee-detail-editor-title">{labels[section]}</h2><p>{employee.full_name} · {employee.employee_code}</p></div><button type="button" className="icon-button" aria-label="Close section editor" onClick={onClose} disabled={saving}><X size={17}/></button></header>
      {editor}
    </section>
  </div>;
}
