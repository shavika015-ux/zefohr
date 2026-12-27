import { dayOf } from "../../../lib/dates";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronRight,
  Fingerprint,
  LockKeyhole,
  MapPin,
  ShieldCheck,
  UserRound,
  WalletCards,
} from "lucide-react";
import { api } from "../../../lib/api";
import "./employee-master-wizard.css";

export type EmployeeMasterFormData = {
  company_id: string;
  employee_code: string;
  full_name: string;
  title: string;
  middle_name: string;
  last_name: string;
  work_email: string;
  company_email: string;
  phone: string;
  employment_type: "full_time" | "part_time" | "contractor" | "intern";
  status: "active" | "on_leave" | "terminated";
  hire_date: string;
  confirmation_date: string;
  job_title: string;
  department_id: string;
  designation_id: string;
  employee_category_id: string;
  skill_option_id: string;
  location_id: string;
  manager_id: string;
  date_of_birth: string;
  gender: "male" | "female" | "transgender" | "non_binary" | "prefer_not_to_say" | "";
  marital_status: "single" | "married" | "divorced" | "widowed" | "prefer_not_to_say" | "";
  religion: string;
  marriage_date: string;
  nationality: string;
  country_of_birth: string;
  state_of_birth: string;
  city_of_birth: string;
  blood_group: string;
  identification_mark: string;
  extra_activity: string;
  personal_email: string;
  current_address: string;
  current_city: string;
  current_state: string;
  current_postal_code: string;
  current_country_code: string;
  permanent_address: string;
  permanent_city: string;
  permanent_state: string;
  permanent_postal_code: string;
  permanent_country_code: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  emergency_contact_relationship: string;
  permanent_same_as_current: boolean;
  pan: string | null | undefined;
  aadhaar: string | null | undefined;
};

type DirectoryOption = { id: string; name: string; company_id?: string | null };
type DesignationOption = DirectoryOption & { level: string | null };
type LocationOption = DirectoryOption & { city: string | null };
type ManagerOption = { id: string; employee_code: string; full_name: string; company_id?: string | null };
type CompanyOption = { id: string; code: string; legal_name: string | null; status: string; effective_from: string | null; effective_to: string | null };
type EmployeeCategoryOption={id:string;name:string};
export type GeographyOption={id:string;code:string;name:string;status:"active"|"inactive"};
type EmployeeRecordForWizard = Omit<Partial<EmployeeMasterFormData>,"company_id"> & {company_id?:string|null;skill_name?:string|null};

type EmployeeMasterWizardProps = {
  employee: EmployeeRecordForWizard | null;
  submitting: boolean;
  savedGovernmentIds: boolean;
  departments: DirectoryOption[];
  designations: DesignationOption[];
  locations: LocationOption[];
  managers: ManagerOption[];
  companies: CompanyOption[];
  employeeCategories:EmployeeCategoryOption[];
  initialStep?: number;
  /** Shows these sections together, without the page header and stepper, for editing inside a profile tab. */
  inlineSections?: number[];
  /** Called when saving is blocked by a section that is not currently shown. */
  onHiddenError?(): void;
  onCancel(): void;
  onSubmit(data: EmployeeMasterFormData): Promise<void>;
};

type FormField = keyof EmployeeMasterFormData;
type StepErrors = Partial<Record<FormField, string>>;

const emptyForm: EmployeeMasterFormData = {
  company_id: "",
  employee_code: "",
  full_name: "",
  title: "",
  middle_name: "",
  last_name: "",
  work_email: "",
  company_email: "",
  phone: "",
  employment_type: "full_time",
  status: "active",
  hire_date: "",
  confirmation_date: "",
  job_title: "",
  department_id: "",
  designation_id: "",
  employee_category_id: "",
  skill_option_id: "",
  location_id: "",
  manager_id: "",
  date_of_birth: "",
  gender: "",
  marital_status: "",
  religion: "",
  marriage_date: "",
  nationality: "",
  country_of_birth: "",
  state_of_birth: "",
  city_of_birth: "",
  blood_group: "",
  identification_mark: "",
  extra_activity: "",
  personal_email: "",
  current_address: "",
  current_city: "",
  current_state: "",
  current_postal_code: "",
  current_country_code: "",
  permanent_address: "",
  permanent_city: "",
  permanent_state: "",
  permanent_postal_code: "",
  permanent_country_code: "",
  emergency_contact_name: "",
  emergency_contact_phone: "",
  emergency_contact_relationship: "",
  permanent_same_as_current: false,
  pan: "",
  aadhaar: "",
};

const steps = [
  { title: "Basic Information", icon: UserRound, description: "Employee identity and work contact" },
  { title: "Personal Information", icon: CalendarDays, description: "Personal details and contact" },
  { title: "Address Information", icon: MapPin, description: "Addresses and emergency contact" },
  { title: "Assignments", icon: BriefcaseBusiness, description: "Role, team and reporting" },
  { title: "Statutory Information", icon: Fingerprint, description: "Optional government identifiers" },
  { title: "Pay Structure", icon: WalletCards, description: "Employee confirmation date" },
];

export async function loadGeographyOptions(kind:"countries"|"states"|"cities",parentId?:string){
  const options:GeographyOption[]=[];
  for(let page=1;page<=100;page++){
    const params=new URLSearchParams({page:String(page),page_size:"100",status:"active"});
    if(parentId)params.set("parent_id",parentId);
    const result=await api<{items:GeographyOption[];total:number}>(`/hrms/reference-masters/${kind}?${params}`);
    options.push(...result.items);
    if(options.length>=result.total)return options;
    if(!result.items.length)throw new Error(`The complete ${kind} list could not be loaded.`);
  }
  throw new Error(`The ${kind} list is too large to load.`);
}

const addressPairs: Partial<Record<FormField, FormField>> = {
  current_address: "permanent_address",
  current_city: "permanent_city",
  current_state: "permanent_state",
  current_postal_code: "permanent_postal_code",
  current_country_code: "permanent_country_code",
};

function fromEmployee(employee: EmployeeRecordForWizard | null): EmployeeMasterFormData {
  if (!employee) return { ...emptyForm };
  const dateInput=(value:string|undefined)=>value?dayOf(value):"";
  return {
    company_id: employee.company_id ?? "",
    employee_code: employee.employee_code ?? "",
    full_name: employee.full_name ?? "",
    title: employee.title ?? "",
    middle_name: employee.middle_name ?? "",
    last_name: employee.last_name ?? "",
    work_email: employee.work_email ?? "",
    company_email: employee.company_email ?? "",
    phone: employee.phone ?? "",
    employment_type: employee.employment_type ?? "full_time",
    status: employee.status ?? "active",
    hire_date: dateInput(employee.hire_date),
    confirmation_date: dateInput(employee.confirmation_date),
    job_title: employee.job_title ?? "",
    department_id: employee.department_id ?? "",
    designation_id: employee.designation_id ?? "",
    employee_category_id: employee.employee_category_id ?? "",
    skill_option_id: employee.skill_option_id ?? "",
    location_id: employee.location_id ?? "",
    manager_id: employee.manager_id ?? "",
    date_of_birth: dateInput(employee.date_of_birth),
    gender: employee.gender ?? "",
    marital_status: employee.marital_status ?? "",
    religion: employee.religion ?? "",
    marriage_date: dateInput(employee.marriage_date),
    nationality: employee.nationality ?? "",
    country_of_birth: employee.country_of_birth ?? "",
    state_of_birth: employee.state_of_birth ?? "",
    city_of_birth: employee.city_of_birth ?? "",
    blood_group: employee.blood_group ?? "",
    identification_mark: employee.identification_mark ?? "",
    extra_activity: employee.extra_activity ?? "",
    personal_email: employee.personal_email ?? "",
    current_address: employee.current_address ?? "",
    current_city: employee.current_city ?? "",
    current_state: employee.current_state ?? "",
    current_postal_code: employee.current_postal_code ?? "",
    current_country_code: employee.current_country_code ?? "",
    permanent_address: employee.permanent_address ?? "",
    permanent_city: employee.permanent_city ?? "",
    permanent_state: employee.permanent_state ?? "",
    permanent_postal_code: employee.permanent_postal_code ?? "",
    permanent_country_code: employee.permanent_country_code ?? "",
    emergency_contact_name: employee.emergency_contact_name ?? "",
    emergency_contact_phone: employee.emergency_contact_phone ?? "",
    emergency_contact_relationship: employee.emergency_contact_relationship ?? "",
    permanent_same_as_current: employee.permanent_same_as_current ?? false,
    // Government identifiers are deliberately never initialized from the employee record.
    pan: "",
    aadhaar: "",
  };
}

function Field({
  id,
  label,
  required,
  hint,
  error,
  className = "",
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`ew-field ${className}`}>
      <label className="ew-field-label" htmlFor={id}>
        {label}
        {required ? <span className="ew-required" aria-hidden="true">*</span> : <span className="ew-optional">Optional</span>}
      </label>
      {children}
      {hint && <p className="ew-hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="ew-error" id={`${id}-error`}>{error}</p>}
    </div>
  );
}

function describedBy(id: string, hint?: string, error?: string) {
  return [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
}

function validateStep(index: number, form: EmployeeMasterFormData, requireWorkEmail = false): StepErrors {
  const errors: StepErrors = {};
  if (index === 0) {
    if (!form.employee_code.trim()) errors.employee_code = "Enter an employee ID.";
    else if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(form.employee_code.trim())) errors.employee_code = "Use letters, numbers, dots, hyphens, underscores or slashes.";
    if (!form.full_name.trim()) errors.full_name = "Enter the employee’s full name.";
    if (requireWorkEmail && !form.work_email.trim()) {
      errors.work_email = "Enter a work email to create the employee login.";
    } else if (form.work_email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.work_email.trim())) {
      errors.work_email = "Enter a valid work email address.";
    }
  }
  if (index === 1 && form.personal_email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.personal_email.trim())) {
    errors.personal_email = "Enter a valid personal email address.";
  }
  if(index===1&&form.date_of_birth&&form.date_of_birth>new Date().toISOString().slice(0,10)) {
    errors.date_of_birth="Date of birth cannot be in the future.";
  }
  if(index===1&&form.marriage_date&&form.marriage_date>new Date().toISOString().slice(0,10)) {
    errors.marriage_date="Marriage date cannot be in the future.";
  }
  if(index===2) {
    for(const field of ["current_country_code","permanent_country_code"] as const) {
      if(form[field]&&!/^[A-Za-z]{2}$/.test(form[field]))errors[field]="Enter a two-letter country code.";
    }
  }
  if(index===5&&form.confirmation_date&&form.hire_date&&form.confirmation_date<form.hire_date) {
    errors.confirmation_date="Confirmation date cannot be before the joining date.";
  }
  if (index === 4) {
    const pan = (form.pan ?? "").trim().toUpperCase();
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      errors.pan = "Use the Indian PAN format: 5 letters, 4 digits, then 1 letter.";
    }
    const aadhaar = (form.aadhaar ?? "").trim();
    if (aadhaar && !/^[0-9]{12}$/.test(aadhaar)) {
      errors.aadhaar = "Aadhaar must contain exactly 12 digits.";
    }
  }
  return errors;
}

export function EmployeeMasterWizard({
  employee,
  submitting,
  savedGovernmentIds,
  departments,
  designations,
  locations,
  managers,
  companies,
  employeeCategories,
  initialStep = 0,
  inlineSections,
  onHiddenError,
  onCancel,
  onSubmit,
}: EmployeeMasterWizardProps) {
  const [form, setForm] = useState<EmployeeMasterFormData>(() => fromEmployee(employee));
  const [activeStep, setActiveStep] = useState(initialStep);
  const [errors, setErrors] = useState<StepErrors>({});
  const [removePan, setRemovePan] = useState(false);
  const [removeAadhaar, setRemoveAadhaar] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [visitedSteps,setVisitedSteps]=useState<number[]>([]);
  const [skills,setSkills]=useState<EmployeeCategoryOption[]>([]);
  const [countries,setCountries]=useState<GeographyOption[]>([]);
  const [currentStates,setCurrentStates]=useState<GeographyOption[]>([]);
  const [currentCities,setCurrentCities]=useState<GeographyOption[]>([]);
  const [permanentStates,setPermanentStates]=useState<GeographyOption[]>([]);
  const [permanentCities,setPermanentCities]=useState<GeographyOption[]>([]);
  const [geographyLoading,setGeographyLoading]=useState(false);
  const [geographyError,setGeographyError]=useState("");

  useEffect(() => {
    let active = true;
    void api<{items:EmployeeCategoryOption[]}>("/hrms/core/department-options?kind=skills")
      .then((result) => { if (active) setSkills(result.items); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    setForm(fromEmployee(employee));
    setActiveStep(initialStep);
    setErrors({});
    setRemovePan(false);
    setRemoveAadhaar(false);
    setSubmitError("");
    setVisitedSteps([]);
  }, [employee,initialStep]);

  useEffect(()=>{
    let active=true;
    const load=async()=>{
      setGeographyLoading(true);
      setGeographyError("");
      try{
        await api("/hrms/reference-masters/geography/seed-india-defaults",{method:"POST",body:"{}"}).catch(()=>undefined);
        const countryOptions=await loadGeographyOptions("countries");
        if(!active)return;
        setCountries(countryOptions);
        const initial=fromEmployee(employee);
        const loadAddressOptions=async(countryCode:string,stateName:string)=>{
          const country=countryOptions.find(option=>option.code===countryCode);
          if(!country)return {states:[] as GeographyOption[],cities:[] as GeographyOption[]};
          const states=await loadGeographyOptions("states",country.id);
          const state=states.find(option=>option.name===stateName);
          const cities=state?await loadGeographyOptions("cities",state.id):[];
          return {states,cities};
        };
        const [current,permanent]=await Promise.all([
          loadAddressOptions(initial.current_country_code,initial.current_state),
          loadAddressOptions(initial.permanent_country_code,initial.permanent_state),
        ]);
        if(active){
          setCurrentStates(current.states);setCurrentCities(current.cities);
          setPermanentStates(permanent.states);setPermanentCities(permanent.cities);
        }
      }catch(problem){
        if(active)setGeographyError(problem instanceof Error?problem.message:"Could not load the country, state, and city masters.");
      }finally{
        if(active)setGeographyLoading(false);
      }
    };
    void load();
    return()=>{active=false;};
  },[employee]);

  const setField = <K extends FormField>(key: K, value: EmployeeMasterFormData[K]) => {
    setForm((current) => {
      const updated = { ...current, [key]: value };
      if (current.permanent_same_as_current && addressPairs[key]) {
        const pairedKey = addressPairs[key] as FormField;
        (updated as Record<FormField, unknown>)[pairedKey] = value;
      }
      return updated;
    });
    setErrors((current) => ({ ...current, [key]: undefined }));
    setSubmitError("");
  };
  const changeCompany=(value:string)=>{
    setForm(current=>({
      ...current,company_id:value,department_id:"",designation_id:"",location_id:"",manager_id:"",
    }));
    setErrors(current=>({...current,company_id:undefined,department_id:undefined,designation_id:undefined,location_id:undefined,manager_id:undefined}));
    setSubmitError("");
  };
  const changeAddressCountry=async(address:"current"|"permanent",code:string)=>{
    const countryKey=address==="current"?"current_country_code":"permanent_country_code";
    const stateKey=address==="current"?"current_state":"permanent_state";
    const cityKey=address==="current"?"current_city":"permanent_city";
    setField(countryKey,code);
    setField(stateKey,"");
    setField(cityKey,"");
    if(address==="current"){setCurrentStates([]);setCurrentCities([]);}
    else{setPermanentStates([]);setPermanentCities([]);}
    const country=countries.find(option=>option.code===code);
    if(!country)return;
    try{
      const nextStates=await loadGeographyOptions("states",country.id);
      if(address==="current")setCurrentStates(nextStates);else setPermanentStates(nextStates);
    }catch(problem){
      setGeographyError(problem instanceof Error?problem.message:"Could not load states for this country.");
    }
  };
  const changeAddressState=async(address:"current"|"permanent",name:string)=>{
    const stateKey=address==="current"?"current_state":"permanent_state";
    const cityKey=address==="current"?"current_city":"permanent_city";
    const stateOptions=address==="current"?currentStates:permanentStates;
    setField(stateKey,name);
    setField(cityKey,"");
    if(address==="current")setCurrentCities([]);else setPermanentCities([]);
    const state=stateOptions.find(option=>option.name===name);
    if(!state)return;
    try{
      const nextCities=await loadGeographyOptions("cities",state.id);
      if(address==="current")setCurrentCities(nextCities);else setPermanentCities(nextCities);
    }catch(problem){
      setGeographyError(problem instanceof Error?problem.message:"Could not load cities for this state.");
    }
  };
  const visibleDepartments=form.company_id?departments.filter(item=>item.company_id===form.company_id):departments;
  const visibleDesignations=form.company_id?designations.filter(item=>item.company_id===form.company_id):designations;
  const visibleLocations=form.company_id?locations.filter(item=>item.company_id===form.company_id):locations;
  const visibleManagers=form.company_id?managers.filter(item=>item.company_id===form.company_id):managers;
  const validCompanies=companies.filter(company=>company.status==="active"
    &&(!company.effective_from||company.effective_from<=new Date().toISOString().slice(0,10))
    &&(!company.effective_to||company.effective_to>=new Date().toISOString().slice(0,10)));
  const validate = (index: number, values: EmployeeMasterFormData = form) =>
    validateStep(index, values, employee === null);

  const changeStep = (nextStep: number) => {
    setVisitedSteps(current=>Object.keys(validate(activeStep)).length===0?[...new Set([...current,activeStep])]:current.filter(index=>index!==activeStep));
    setActiveStep(Math.max(0, Math.min(steps.length - 1, nextStep)));
    setErrors({});
    setSubmitError("");
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError("");
    const completeErrors = steps.reduce<StepErrors>((allErrors, _step, index) => ({
      ...allErrors,
      ...validate(index),
    }), {});
    setErrors(completeErrors);
    const firstInvalidStep = steps.findIndex((_step, index) => Object.keys(validate(index)).length > 0);
    if (firstInvalidStep !== -1) {
      setActiveStep(firstInvalidStep);
      if (inlineSections && steps.some((_step, index) => !inlineSections.includes(index) && Object.keys(validate(index)).length > 0)) onHiddenError?.();
      return;
    }

    const payload: EmployeeMasterFormData = {
      ...form,
      employee_code: form.employee_code.trim(),
      full_name: form.full_name.trim(),
      work_email: form.work_email.trim(),
      personal_email: form.personal_email.trim(),
      pan: removePan ? null : (form.pan ?? "").trim().toUpperCase() || undefined,
      aadhaar: removeAadhaar ? null : (form.aadhaar ?? "").trim() || undefined,
    };
    try {
      await onSubmit(payload);
    } catch (problem) {
      setSubmitError(problem instanceof Error ? problem.message : "The employee record could not be saved. Try again.");
    }
  };

  const current = steps[activeStep];
  const StepIcon = current.icon;
  const errorFor = (key: FormField) => errors[key];
  const selectHint = "Choose an option, or leave unassigned.";
  const isEditing = employee !== null;
  const renderSection = (index: number, content: ReactNode) => {
    if (!inlineSections) return activeStep === index ? content : null;
    return inlineSections.includes(index)
      ? <section className="ew-inline-section" aria-label={steps[index].title}><h3>{steps[index].title}</h3>{content}</section>
      : null;
  };

  return (
    <section className={`ew-wizard${inlineSections ? " ew-inline" : ""}`} aria-label="Employee Master form">
      {!inlineSections && <><nav className="ew-breadcrumb" aria-label="Breadcrumb">
        <span>HRMS</span><ChevronRight size={13} aria-hidden="true" />
        <span>Employee Master</span><ChevronRight size={13} aria-hidden="true" />
        <strong>{isEditing ? "Edit employee" : "New employee"}</strong>
      </nav>

      <header className="ew-heading">
        <div>
          <div className="ew-kicker">Employee Master</div>
          <h1>{isEditing ? "Update employee record" : "Add an employee"}</h1>
          <p>Work through each section to build a complete, accurate employee record. You can move between sections without losing your entries.</p>
        </div>
        <div className="ew-heading-meta"><LockKeyhole size={14} aria-hidden="true" /> Secure employee record</div>
      </header>

      <nav className="ew-stepper" aria-label="Employee record sections">
        {steps.map((step, index) => {
          const completed = visitedSteps.includes(index)&&Object.keys(validate(index)).length===0&&index!==activeStep;
          return (
            <button
              className={`ew-step-button${completed ? " is-complete" : ""}`}
              type="button"
              key={step.title}
              aria-current={index === activeStep ? "step" : undefined}
              aria-label={`Section ${index + 1}: ${step.title}${completed ? ", completed" : ""}`}
              onClick={() => changeStep(index)}
              disabled={submitting}
            >
              <span className="ew-step-number">{completed ? <Check size={15} aria-hidden="true" /> : index + 1}</span>
              <span className="ew-step-label">{step.title}</span>
            </button>
          );
        })}
      </nav></>}

      <form className="ew-form-card" onSubmit={(event) => void handleSubmit(event)} noValidate>
        {!inlineSections && <div className="ew-section-head">
          <span className="ew-section-index" aria-hidden="true"><StepIcon size={17} /></span>
          <div>
            <h2>{current.title}</h2>
            <p>{current.description}</p>
          </div>
        </div>}

        {Object.values(errors).some(Boolean) && (
          <div className="ew-error-summary" role="alert">
            {inlineSections ? "Please review the highlighted fields before saving." : "Please review the highlighted information in this section before continuing."}
          </div>
        )}

        <div className="ew-section-body">
          {renderSection(0, (
            <div className="ew-fields">
              <Field id="ew-employee-code" label="Employee ID" required error={errorFor("employee_code")}>
                <input id="ew-employee-code" autoComplete="off" maxLength={40} value={form.employee_code} onChange={(event) => setField("employee_code", event.target.value)} aria-required="true" aria-invalid={!!errorFor("employee_code")} aria-describedby={describedBy("ew-employee-code", undefined, errorFor("employee_code"))} />
              </Field>
              <Field id="ew-full-name" label="Full name" required error={errorFor("full_name")}>
                <input id="ew-full-name" autoComplete="name" maxLength={160} value={form.full_name} onChange={(event) => setField("full_name", event.target.value)} aria-required="true" aria-invalid={!!errorFor("full_name")} aria-describedby={describedBy("ew-full-name", undefined, errorFor("full_name"))} />
              </Field>
              <Field id="ew-title" label="Title">
                <select id="ew-title" value={form.title} onChange={(event)=>setField("title",event.target.value)}>
                  <option value="">Select</option><option>Mr.</option><option>Ms.</option><option>Mrs.</option><option>Dr.</option><option>Prof.</option>
                </select>
              </Field>
              <Field id="ew-middle-name" label="Middle name"><input id="ew-middle-name" maxLength={80} value={form.middle_name} onChange={(event)=>setField("middle_name",event.target.value)}/></Field>
              <Field id="ew-last-name" label="Last name"><input id="ew-last-name" maxLength={80} value={form.last_name} onChange={(event)=>setField("last_name",event.target.value)}/></Field>
              <Field id="ew-work-email" label="Work email (login)" hint="Required for the employee login. A Super Admin can send the setup invitation later." error={errorFor("work_email")}>
                <input id="ew-work-email" type="email" autoComplete="work email" maxLength={254} value={form.work_email} onChange={(event) => setField("work_email", event.target.value)} aria-invalid={!!errorFor("work_email")} aria-describedby={describedBy("ew-work-email", "Used for work-related communication.", errorFor("work_email"))} />
              </Field>
              <Field id="ew-company-email" label="Company email" error={errorFor("company_email")}>
                <input id="ew-company-email" type="email" maxLength={254} value={form.company_email} onChange={(event)=>setField("company_email",event.target.value)} aria-invalid={!!errorFor("company_email")}/>
              </Field>
              <Field id="ew-phone" label="Work phone">
                <input id="ew-phone" type="tel" autoComplete="work tel" maxLength={40} value={form.phone} onChange={(event) => setField("phone", event.target.value)} />
              </Field>
            </div>
          ))}

          {renderSection(1, (
            <div className="ew-fields">
               <Field id="ew-dob" label="Date of birth" error={errorFor("date_of_birth")}>
                 <input id="ew-dob" type="date" max={new Date().toISOString().slice(0,10)} autoComplete="bday" value={form.date_of_birth} onChange={(event) => setField("date_of_birth", event.target.value)} aria-invalid={!!errorFor("date_of_birth")} aria-describedby={describedBy("ew-dob",undefined,errorFor("date_of_birth"))}/>
              </Field>
              <Field id="ew-gender" label="Gender">
                <select id="ew-gender" value={form.gender} onChange={(event) => setField("gender", event.target.value as EmployeeMasterFormData["gender"])}>
                  <option value="">Select if provided</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="transgender">Transgender</option>
                  <option value="non_binary">Non-binary</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </Field>
              <Field id="ew-marital-status" label="Marital status">
                <select id="ew-marital-status" value={form.marital_status} onChange={(event) => setField("marital_status", event.target.value as EmployeeMasterFormData["marital_status"])}>
                  <option value="">Select if provided</option>
                  <option value="single">Single</option>
                  <option value="married">Married</option>
                  <option value="divorced">Divorced</option>
                  <option value="widowed">Widowed</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </Field>
              <Field id="ew-nationality" label="Nationality">
                <input id="ew-nationality" autoComplete="country-name" maxLength={80} value={form.nationality} onChange={(event) => setField("nationality", event.target.value)} />
              </Field>
               <Field id="ew-religion" label="Religion"><input id="ew-religion" maxLength={80} value={form.religion} onChange={(event)=>setField("religion",event.target.value)}/></Field>
               <Field id="ew-marriage-date" label="Marriage date" error={errorFor("marriage_date")}>
                 <input id="ew-marriage-date" type="date" max={new Date().toISOString().slice(0,10)} value={form.marriage_date} onChange={(event)=>setField("marriage_date",event.target.value)} aria-invalid={!!errorFor("marriage_date")}/>
               </Field>
               <Field id="ew-country-birth" label="Country of birth"><input id="ew-country-birth" maxLength={120} value={form.country_of_birth} onChange={(event)=>setField("country_of_birth",event.target.value)}/></Field>
               <Field id="ew-state-birth" label="State of birth"><input id="ew-state-birth" maxLength={120} value={form.state_of_birth} onChange={(event)=>setField("state_of_birth",event.target.value)}/></Field>
               <Field id="ew-city-birth" label="City of birth"><input id="ew-city-birth" maxLength={120} value={form.city_of_birth} onChange={(event)=>setField("city_of_birth",event.target.value)}/></Field>
               <Field id="ew-blood-group" label="Blood group">
                 <select id="ew-blood-group" value={form.blood_group} onChange={(event)=>setField("blood_group",event.target.value)}>
                   <option value="">Select</option>{["A+","A-","B+","B-","AB+","AB-","O+","O-"].map(item=><option key={item}>{item}</option>)}
                 </select>
               </Field>
               <Field id="ew-identification-mark" label="Identification mark"><input id="ew-identification-mark" maxLength={160} value={form.identification_mark} onChange={(event)=>setField("identification_mark",event.target.value)}/></Field>
               <Field id="ew-extra-activity" label="Extra activity"><input id="ew-extra-activity" maxLength={500} value={form.extra_activity} onChange={(event)=>setField("extra_activity",event.target.value)}/></Field>
              <Field id="ew-personal-email" label="Personal email" hint="Optional; kept separate from work email." error={errorFor("personal_email")}>
                <input id="ew-personal-email" type="email" autoComplete="email" maxLength={254} value={form.personal_email} onChange={(event) => setField("personal_email", event.target.value)} aria-invalid={!!errorFor("personal_email")} aria-describedby={describedBy("ew-personal-email", "Optional; kept separate from work email.", errorFor("personal_email"))} />
              </Field>
            </div>
          ))}

          {renderSection(2, (
            <div className="ew-fields">
              {geographyLoading&&<p className="ew-hint ew-span-2" role="status">Loading country, state, and city masters…</p>}
              {geographyError&&<p className="ew-error ew-span-2" role="alert">{geographyError} Check the Reference masters setup.</p>}
              <div className="ew-group-title">Current address</div>
              <Field id="ew-current-address" label="Address" className="ew-span-2">
                <textarea id="ew-current-address" autoComplete="street-address" maxLength={500} value={form.current_address} onChange={(event) => setField("current_address", event.target.value)} />
              </Field>
              <Field id="ew-current-city" label="City">
                <select id="ew-current-city" autoComplete="address-level2" value={form.current_city} disabled={geographyLoading||!form.current_state} onChange={(event) => setField("current_city", event.target.value)}>
                  <option value="">Choose a city</option>
                  {form.current_city&&!currentCities.some(option=>option.name===form.current_city)&&<option value={form.current_city}>{form.current_city} · current value not in master</option>}
                  {currentCities.map(option=><option key={option.id} value={option.name}>{option.name}</option>)}
                </select>
              </Field>
              <Field id="ew-current-state" label="State / province">
                <select id="ew-current-state" autoComplete="address-level1" value={form.current_state} disabled={geographyLoading||!form.current_country_code} onChange={(event) => void changeAddressState("current",event.target.value)}>
                  <option value="">Choose a state or province</option>
                  {form.current_state&&!currentStates.some(option=>option.name===form.current_state)&&<option value={form.current_state}>{form.current_state} · current value not in master</option>}
                  {currentStates.map(option=><option key={option.id} value={option.name}>{option.name}</option>)}
                </select>
              </Field>
              <Field id="ew-current-postal" label="Postal code">
                <input id="ew-current-postal" autoComplete="postal-code" maxLength={20} value={form.current_postal_code} onChange={(event) => setField("current_postal_code", event.target.value)} />
              </Field>
               <Field id="ew-current-country" label="Country code" hint="Choose from the country master." error={errorFor("current_country_code")}>
                <select id="ew-current-country" autoComplete="country" value={form.current_country_code} disabled={geographyLoading} onChange={(event) => void changeAddressCountry("current",event.target.value)}>
                  <option value="">Choose a country</option>
                  {form.current_country_code&&!countries.some(option=>option.code===form.current_country_code)&&<option value={form.current_country_code}>{form.current_country_code} · current value not in master</option>}
                  {countries.map(option=><option key={option.id} value={option.code}>{option.name} ({option.code})</option>)}
                </select>
              </Field>

              <label className="ew-address-toggle">
                <input
                  type="checkbox"
                  checked={form.permanent_same_as_current}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setForm((currentForm) => ({
                      ...currentForm,
                      permanent_same_as_current: checked,
                      ...(checked ? {
                        permanent_address: currentForm.current_address,
                        permanent_city: currentForm.current_city,
                        permanent_state: currentForm.current_state,
                        permanent_postal_code: currentForm.current_postal_code,
                        permanent_country_code: currentForm.current_country_code,
                      } : {}),
                    }));
                  }}
                />
                <span><strong>Permanent address is the same as current</strong>Permanent address fields will mirror current address details and cannot be edited separately.</span>
              </label>

              <div className="ew-group-title">Permanent address</div>
              <Field id="ew-permanent-address" label="Address" className="ew-span-2">
                <textarea id="ew-permanent-address" autoComplete="street-address" maxLength={500} value={form.permanent_address} disabled={form.permanent_same_as_current} onChange={(event) => setField("permanent_address", event.target.value)} />
              </Field>
              <Field id="ew-permanent-city" label="City">
                <select id="ew-permanent-city" autoComplete="address-level2" value={form.permanent_city} disabled={form.permanent_same_as_current||geographyLoading||!form.permanent_state} onChange={(event) => setField("permanent_city", event.target.value)}>
                  <option value="">Choose a city</option>
                  {form.permanent_city&&!((form.permanent_same_as_current?currentCities:permanentCities).some(option=>option.name===form.permanent_city))&&<option value={form.permanent_city}>{form.permanent_city} · current value not in master</option>}
                  {(form.permanent_same_as_current?currentCities:permanentCities).map(option=><option key={option.id} value={option.name}>{option.name}</option>)}
                </select>
              </Field>
              <Field id="ew-permanent-state" label="State / province">
                <select id="ew-permanent-state" autoComplete="address-level1" value={form.permanent_state} disabled={form.permanent_same_as_current||geographyLoading||!form.permanent_country_code} onChange={(event) => void changeAddressState("permanent",event.target.value)}>
                  <option value="">Choose a state or province</option>
                  {form.permanent_state&&!((form.permanent_same_as_current?currentStates:permanentStates).some(option=>option.name===form.permanent_state))&&<option value={form.permanent_state}>{form.permanent_state} · current value not in master</option>}
                  {(form.permanent_same_as_current?currentStates:permanentStates).map(option=><option key={option.id} value={option.name}>{option.name}</option>)}
                </select>
              </Field>
              <Field id="ew-permanent-postal" label="Postal code">
                <input id="ew-permanent-postal" autoComplete="postal-code" maxLength={20} value={form.permanent_postal_code} disabled={form.permanent_same_as_current} onChange={(event) => setField("permanent_postal_code", event.target.value)} />
              </Field>
               <Field id="ew-permanent-country" label="Country code" hint="Choose from the country master." error={errorFor("permanent_country_code")}>
                <select id="ew-permanent-country" autoComplete="country" value={form.permanent_country_code} disabled={form.permanent_same_as_current||geographyLoading} onChange={(event) => void changeAddressCountry("permanent",event.target.value)}>
                  <option value="">Choose a country</option>
                  {form.permanent_country_code&&!countries.some(option=>option.code===form.permanent_country_code)&&<option value={form.permanent_country_code}>{form.permanent_country_code} · current value not in master</option>}
                  {countries.map(option=><option key={option.id} value={option.code}>{option.name} ({option.code})</option>)}
                </select>
              </Field>

              <div className="ew-group-title">Emergency contact</div>
              <Field id="ew-emergency-name" label="Contact name">
                <input id="ew-emergency-name" autoComplete="off" maxLength={160} value={form.emergency_contact_name} onChange={(event) => setField("emergency_contact_name", event.target.value)} />
              </Field>
              <Field id="ew-emergency-phone" label="Contact phone">
                <input id="ew-emergency-phone" type="tel" autoComplete="off" maxLength={40} value={form.emergency_contact_phone} onChange={(event) => setField("emergency_contact_phone", event.target.value)} />
              </Field>
              <Field id="ew-emergency-relationship" label="Relationship">
                <input id="ew-emergency-relationship" maxLength={80} value={form.emergency_contact_relationship} onChange={(event) => setField("emergency_contact_relationship", event.target.value)} />
              </Field>
            </div>
          ))}

          {renderSection(3, (
            <div className="ew-fields">
              <Field id="ew-company" label="Company" hint="Company assignment scopes employee references and additional reporting links.">
                <select id="ew-company" value={form.company_id} disabled={Boolean(employee?.company_id)} onChange={(event) => changeCompany(event.target.value)}>
                  <option value="">Unassigned legacy employee</option>
                  {validCompanies.map((company) => <option key={company.id} value={company.id}>{company.code} · {company.legal_name ?? "Legal name not provided"}</option>)}
                  {form.company_id&&!validCompanies.some(company=>company.id===form.company_id)&&<option value={form.company_id}>Current company assignment</option>}
                </select>
              </Field>
              <Field id="ew-employment-type" label="Employment type">
                <select id="ew-employment-type" value={form.employment_type} onChange={(event) => setField("employment_type", event.target.value as EmployeeMasterFormData["employment_type"])}>
                  <option value="full_time">Full time</option>
                  <option value="part_time">Part time</option>
                  <option value="contractor">Contractor</option>
                  <option value="intern">Intern</option>
                </select>
              </Field>
              <Field id="ew-status" label="Employment status">
                <select id="ew-status" value={form.status} onChange={(event) => setField("status", event.target.value as EmployeeMasterFormData["status"])}>
                  <option value="active">Active</option>
                  <option value="on_leave">On leave</option>
                  <option value="terminated">Terminated</option>
                </select>
              </Field>
              <Field id="ew-job-title" label="Job title">
                <input id="ew-job-title" maxLength={120} value={form.job_title} onChange={(event) => setField("job_title", event.target.value)} />
              </Field>
              <Field id="ew-hire-date" label="Joining date">
                <input id="ew-hire-date" type="date" value={form.hire_date} onChange={(event) => setField("hire_date", event.target.value)} />
              </Field>
              <Field id="ew-department" label="Department" hint={selectHint}>
                <select id="ew-department" value={form.department_id} onChange={(event) => setField("department_id", event.target.value)}>
                  <option value="">Not assigned</option>
                  {visibleDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                </select>
              </Field>
              <Field id="ew-designation" label="Designation" hint={selectHint}>
                <select id="ew-designation" value={form.designation_id} onChange={(event) => setField("designation_id", event.target.value)}>
                  <option value="">Not assigned</option>
                  {visibleDesignations.map((designation) => <option key={designation.id} value={designation.id}>{designation.name}{designation.level ? ` · ${designation.level}` : ""}</option>)}
                </select>
              </Field>
              <Field id="ew-employee-category" label="Employee category">
                <select id="ew-employee-category" value={form.employee_category_id} onChange={(event)=>setField("employee_category_id",event.target.value)}>
                  <option value="">Not assigned</option>
                  {employeeCategories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}
                  {form.employee_category_id&&!employeeCategories.some(category=>category.id===form.employee_category_id)&&
                    <option value={form.employee_category_id}>Current category assignment</option>}
                </select>
              </Field>
              <Field id="ew-skill" label="Skill category" hint="Decides the minimum wage rate">
                <select id="ew-skill" value={form.skill_option_id} onChange={(event)=>setField("skill_option_id",event.target.value)}>
                  <option value="">Not assigned</option>
                  {skills.map(skill=><option key={skill.id} value={skill.id}>{skill.name}</option>)}
                  {form.skill_option_id&&!skills.some(skill=>skill.id===form.skill_option_id)&&
                    <option value={form.skill_option_id}>{employee?.skill_name??"Current skill"}</option>}
                </select>
              </Field>
              <Field id="ew-location" label="Location" hint={selectHint}>
                <select id="ew-location" value={form.location_id} onChange={(event) => setField("location_id", event.target.value)}>
                  <option value="">Not assigned</option>
                  {visibleLocations.map((location) => <option key={location.id} value={location.id}>{location.name}{location.city ? ` · ${location.city}` : ""}</option>)}
                </select>
              </Field>
              <Field id="ew-manager" label="Reporting manager" hint={selectHint}>
                <select id="ew-manager" value={form.manager_id} onChange={(event) => setField("manager_id", event.target.value)}>
                  <option value="">Not assigned</option>
                  {visibleManagers.map((manager) => <option key={manager.id} value={manager.id}>{manager.full_name} · {manager.employee_code}</option>)}
                </select>
              </Field>
            </div>
          ))}

          {renderSection(4, (
            <>
              <div className="ew-inline-note">
                <ShieldCheck size={16} aria-hidden="true" />
                <span><strong>Government identifiers are optional and handled with care.</strong> In edit mode, saved values are not returned to this form. Leave a field blank to keep its saved value unchanged.</span>
              </div>
              <div className="ew-fields">
                <Field
                  id="ew-pan"
                  label="PAN"
                  hint="Indian PAN format: ABCDE1234F. Leave blank if not being added or changed."
                  error={errorFor("pan")}
                >
                  <input
                    id="ew-pan"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={10}
                    value={form.pan ?? ""}
                    onChange={(event) => {
                      setField("pan", event.target.value.toUpperCase());
                      if (event.target.value) setRemovePan(false);
                    }}
                    aria-invalid={!!errorFor("pan")}
                    aria-describedby={describedBy("ew-pan", "Indian PAN format: ABCDE1234F. Leave blank if not being added or changed.", errorFor("pan"))}
                  />
                  {savedGovernmentIds && <span className="ew-id-state"><LockKeyhole size={12} aria-hidden="true" /> A saved value, if present, is not shown here</span>}
                  {savedGovernmentIds && (
                    <label className="ew-privacy-row">
                      <input type="checkbox" checked={removePan} onChange={(event) => { setRemovePan(event.target.checked); if (event.target.checked) setField("pan", ""); }} />
                      <span className="ew-privacy-copy"><strong>Remove saved PAN</strong><p>This is an explicit removal request. The saved PAN will be cleared when you save.</p></span>
                    </label>
                  )}
                </Field>
                <Field
                  id="ew-aadhaar"
                  label="Aadhaar"
                  hint="Enter 12 digits. Leave blank if not being added or changed."
                  error={errorFor("aadhaar")}
                >
                  <input
                    id="ew-aadhaar"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={12}
                    pattern="[0-9]{12}"
                    value={form.aadhaar ?? ""}
                    onChange={(event) => {
                      setField("aadhaar", event.target.value);
                      if (event.target.value) setRemoveAadhaar(false);
                    }}
                    aria-invalid={!!errorFor("aadhaar")}
                    aria-describedby={describedBy("ew-aadhaar", "Enter 12 digits. Leave blank if not being added or changed.", errorFor("aadhaar"))}
                  />
                  {savedGovernmentIds && <span className="ew-id-state"><LockKeyhole size={12} aria-hidden="true" /> A saved value, if present, is not shown here</span>}
                  {savedGovernmentIds && (
                    <label className="ew-privacy-row">
                      <input type="checkbox" checked={removeAadhaar} onChange={(event) => { setRemoveAadhaar(event.target.checked); if (event.target.checked) setField("aadhaar", ""); }} />
                      <span className="ew-privacy-copy"><strong>Remove saved Aadhaar</strong><p>This is an explicit removal request. The saved Aadhaar will be cleared when you save.</p></span>
                    </label>
                  )}
                </Field>
              </div>
            </>
          ))}

          {renderSection(5, (
            <div className="ew-fields">
               <Field id="ew-confirmation-date" label="Confirmation date" hint="Optional. Record the date when employment was confirmed." error={errorFor("confirmation_date")}>
                 <input id="ew-confirmation-date" type="date" value={form.confirmation_date} onChange={(event) => setField("confirmation_date", event.target.value)} aria-invalid={!!errorFor("confirmation_date")} aria-describedby={describedBy("ew-confirmation-date","Optional",errorFor("confirmation_date"))}/>
              </Field>
              <div className="ew-pay-note ew-field ew-span-2">
                <span className="ew-pay-note-icon"><WalletCards size={17} aria-hidden="true" /></span>
                <div>
                  <h3>Pay details are managed separately</h3>
                  <p>This section records the confirmation date only. Compensation amounts, banking details, and payroll calculations are handled in the appropriate payroll workflow and are not collected here.</p>
                </div>
              </div>
            </div>
          ))}
        </div>

        {submitError && <p className="ew-submit-error" role="alert">{submitError}</p>}
        <footer className="ew-footer">
          <span className="ew-footer-note"><span className="ew-required" aria-hidden="true">*</span> Required fields{inlineSections ? "" : ` · Section ${activeStep + 1} of ${steps.length}`}</span>
          <div className="ew-actions">
            <button className="ew-button ew-button-quiet" type="button" onClick={onCancel} disabled={submitting}>Cancel</button>
            {!inlineSections && activeStep > 0 && (
              <button className="ew-button" type="button" onClick={() => changeStep(activeStep - 1)} disabled={submitting}>
                <ArrowLeft size={14} aria-hidden="true" /> Previous
              </button>
            )}
            <button key="save-employee" className="ew-button ew-button-primary" type="submit" disabled={submitting}>
              {submitting ? "Saving…" : isEditing ? "Save changes" : "Create employee"}
              {!submitting && <Check size={14} aria-hidden="true" />}
            </button>
          </div>
        </footer>
      </form>
    </section>
  );
}
