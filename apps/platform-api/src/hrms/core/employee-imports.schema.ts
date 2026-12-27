import type { CoreUser } from "./core.service.js";
import type { WorkbookFieldGuide } from "../master-files.js";

export type EmployeeImportField=WorkbookFieldGuide&{
  kind?:"boolean"|"number";
  sensitive?:boolean;
  textOnly?:boolean;
};
export type EmployeeImportSheet={
  name:string;
  label:string;
  repeatable:boolean;
  module?:"attendance"|"leave"|"payroll";
  ownerOnly?:boolean;
  required:string[];
  fields:EmployeeImportField[];
};

const key=(field:string,requirement:"Required"|"Optional"|"Conditional"="Optional",notes="")=>({
  field,label:field.replaceAll("_"," ").replace(/\b\w/g,letter=>letter.toUpperCase()),requirement,notes,
});
const sensitive=(field:string,notes:string)=>({
  ...key(field,"Optional",notes),sensitive:true,textOnly:true,
});
const number=(field:string,notes:string)=>({...key(field,"Optional",notes),kind:"number" as const});
const flag=(field:string,notes:string)=>({...key(field,"Optional",notes),kind:"boolean" as const});
const employeeCode=()=>({...key("employee_code","Required","Must exactly match employee_code on the Employees sheet."),textOnly:true});

const sheets:EmployeeImportSheet[]=[
  {
    name:"Employees",label:"Basic & personal",repeatable:false,
    required:["employee_code","first_name","last_name","guardian_name","gender","date_of_birth","hire_date","work_email","employment_type"],
    fields:[
      {...key("employee_code","Required","Unique employee identifier. Keep as text to preserve leading zeros."),textOnly:true},
      key("title","Optional","Salutation; defaults to Mr. when blank."),
      {...key("first_name","Required","First name as shown in Add Employee."),requirement:"Required"},
      key("middle_name"),{...key("last_name","Required"),requirement:"Required"},
      {...key("guardian_name","Required","Father's or spouse name."),requirement:"Required"},
      key("guardian_relation","Conditional","Father or Spouse."),
      {...key("gender","Required","Use male, female, or transgender."),requirement:"Required"},
      {...key("date_of_birth","Required","Date in YYYY-MM-DD format."),requirement:"Required"},
      {...key("hire_date","Required","Date in YYYY-MM-DD format."),requirement:"Required"},
      {...key("employment_type","Required","Use full_time, part_time, contractor, or intern."),requirement:"Required"},
      key("nick_name"),key("marital_status","Optional","single, married, divorced, widowed, or prefer_not_to_say."),
      key("blood_group","Optional","A+, A-, B+, B-, AB+, AB-, O+, or O-."),
      key("nationality","Optional","Use Indian, Nepali, Bhutanese, or Other; defaults to Indian."),
      key("differently_abled","Optional","Use yes or no."),
      key("status","Optional","active, on_leave, or terminated; defaults to active."),
      {...key("work_email","Required","Creates a pending employee login; no setup email is sent unless requested on Owner access."),requirement:"Required"},
    ],
  },
  {
    name:"Work information",label:"Work information & hierarchy",repeatable:false,required:[employeeCode().field],
    fields:[
      employeeCode(),key("company_id","Optional","UUID from Companies. Company assignment is checked."),
      key("department_id","Optional","UUID from Departments in the same company."),
      key("designation_id","Optional","UUID from Designations in the same company."),
      key("location_id","Optional","UUID from Work Locations in the same company."),
      key("employee_category_id","Optional","UUID from Employee Categories in the same company."),
      key("skill_category","Optional","Unskilled, Semi-skilled, Skilled or Highly skilled. Decides the minimum wage."),
      key("manager_id","Optional","UUID of an active employee in this workspace."),
      key("functional_manager"),key("sub_department"),key("job_title"),key("grade"),
      key("source_of_hire"),key("work_effective_from","Optional","Date in YYYY-MM-DD format."),
      key("confirmation_date","Optional","Date in YYYY-MM-DD format; overrides the calculated probation date."),
      number("probation_months","Whole months from 0 to 60; confirmation date is calculated from hire_date."),
    ],
  },
  {
    name:"Contact & address",label:"Contact & address",repeatable:false,
    required:[employeeCode().field,"phone","emergency_contact_name","emergency_contact_phone","current_line1","current_city","current_postal_code"],
    fields:[
      employeeCode(),{...key("phone","Required"),requirement:"Required",textOnly:true},{...key("alternate_mobile"),textOnly:true},key("personal_email"),
      {...key("emergency_contact_name","Required"),requirement:"Required"},key("emergency_contact_relationship"),{...key("emergency_contact_phone","Required"),requirement:"Required",textOnly:true},
      {...key("current_line1","Required"),requirement:"Required"},key("current_line2"),{...key("current_city","Required"),requirement:"Required"},key("current_district"),key("current_state","Conditional","Required when the selected country has state options."),
      key("current_country_code","Optional","Two-letter country code, for example IN; defaults to IN."),{...key("current_postal_code","Required"),requirement:"Required",textOnly:true},
      key("permanent_line1"),key("permanent_line2"),key("permanent_city"),key("permanent_district"),key("permanent_state"),
      key("permanent_country_code","Optional","Two-letter country code, for example IN."),{...key("permanent_postal_code"),textOnly:true},
      flag("permanent_same_as_current","Use true/false or yes/no; blank follows Add Employee's same-as-current default."),
    ],
  },
  {
    name:"Statutory & KYC",label:"Statutory, KYC & bank",repeatable:false,
    required:[employeeCode().field,"pan","aadhaar","account_number","ifsc"],
    fields:[
      employeeCode(),sensitive("uan","Stored encrypted; preview never shows this value."),
      sensitive("pf_number","Stored encrypted; preview never shows this value."),
      key("pf_joining_date","Optional","Date in YYYY-MM-DD format."),key("previous_pf_member","Optional","Use yes or no."),
      key("eps_eligible","Optional","Use yes or no."),key("vpf_percent","Optional","0 to 100."),
      sensitive("esi_number","Stored encrypted; preview never shows this value."),key("esi_dispensary"),
      key("pt_state"),key("pt_joining_date","Optional","Date in YYYY-MM-DD format."),
      key("lwf_state"),key("lwf_joining_date","Optional","Date in YYYY-MM-DD format."),
      key("gratuity_applicable","Optional","Use yes or no."),key("tax_regime","Optional","new or old."),
      sensitive("pan","Stored encrypted; use a valid PAN. Preview never shows this value."),
      sensitive("aadhaar","Stored encrypted; use 12 digits. Preview never shows this value."),
      sensitive("account_number","Stored encrypted; enter as text to preserve leading zeros."),
      {...key("ifsc","Required","11-character Indian IFSC code."),requirement:"Required",textOnly:true},
      key("account_holder"),key("bank_name"),key("branch"),
      key("aadhaar_name"),key("pan_name"),
      sensitive("passport_number","Stored encrypted; preview never shows this value."),key("passport_name"),
      sensitive("licence_number","Stored encrypted; preview never shows this value."),key("licence_name"),
      sensitive("voter_number","Stored encrypted; preview never shows this value."),key("voter_name"),
      key("visa_type","Conditional","Complete only for foreign nationals."),
      sensitive("visa_number","Stored encrypted; preview never shows this value."),
      key("visa_expiry","Conditional","Date in YYYY-MM-DD format."),
      sensitive("frro_number","Stored encrypted; preview never shows this value."),
      key("frro_valid_until","Conditional","Date in YYYY-MM-DD format."),
      sensitive("coc_number","Stored encrypted; preview never shows this value."),
      key("coc_country"),key("coc_valid_until","Conditional","Date in YYYY-MM-DD format."),
    ],
  },
  {
    name:"Bank & pay",label:"Pay structure",repeatable:false,module:"payroll",required:[employeeCode().field],
    fields:[
      employeeCode(),key("salary_structure_id","Optional","UUID of an active salary structure for the employee's company."),
      {...key("annual_ctc","Optional","Positive amount; stored encrypted and never returned in preview."),sensitive:true},
      key("pay_effective_from","Optional","Date in YYYY-MM-DD format."),key("monthly_gross","Optional","Stored as additional pay information."),
    ],
  },
  {
    name:"Attendance",label:"Attendance, shift & leave settings",repeatable:false,required:[employeeCode().field],
    fields:[
      employeeCode(),key("shift_id","Optional","UUID of an active shift. Starts on the employee's hire date."),
      key("shift","Optional","Display name stored in the employee profile."),
      {...key("weekly_off"),textOnly:true},{...key("device_id"),textOnly:true},
      key("attendance_capture"),key("attendance_rule"),key("overtime_eligible","Optional","Use yes or no."),
      key("holiday_calendar"),
    ],
  },
  {
    name:"Leave balances",label:"Leave opening balances",repeatable:true,module:"leave",
    required:["employee_code","leave_type_id","accrual_start_on","opening_balance"],
    fields:[
      employeeCode(),key("leave_type_id","Required","UUID of an active leave type for this workspace."),
      {...key("accrual_start_on","Required","Date in YYYY-MM-DD format."),requirement:"Required"},
      {...number("opening_balance","Opening balance in days; 0 or greater."),requirement:"Required"},
    ],
  },
  {
    name:"Family members",label:"Family details",repeatable:true,required:["employee_code","name","relationship"],
    fields:[
      employeeCode(),{...key("name","Required"),requirement:"Required"},
      {...key("relationship","Required"),requirement:"Required"},key("date_of_birth","Optional","Date in YYYY-MM-DD format."),
      key("gender","Optional","male, female, or transgender."),
      sensitive("aadhaar","Stored encrypted; preview never shows this value."),
      flag("dependent","Use true/false or yes/no."),key("esi_cover"),
    ],
  },
  {
    name:"Nominees",label:"Nominees",repeatable:true,required:["employee_code","name","relationship","share_percent"],
    fields:[
      employeeCode(),{...key("name","Required"),requirement:"Required"},
      {...key("relationship","Required"),requirement:"Required"},
      {...number("share_percent","Each nominee share is 0–100%; total cannot exceed 100%."),requirement:"Required"},
      key("applies_to"),key("guardian"),key("form"),
    ],
  },
  {
    name:"Assets",label:"Assets issued",repeatable:true,required:[employeeCode().field],
    fields:[
      employeeCode(),key("type"),key("model"),{...key("serial"),textOnly:true},key("issued_on","Optional","Date in YYYY-MM-DD format."),
      key("condition","Optional","New, Good, or Used."),key("returnable","Optional","Use yes or no."),
      key("value","Optional","Non-negative value in rupees."),key("acknowledgement","Optional","Pending or Acknowledged."),
    ],
  },
  {
    name:"Asset details",label:"Asset issue details",repeatable:false,required:[employeeCode().field],
    fields:[employeeCode(),key("assets_issued_by"),key("assets_recovery"),key("assets_remarks")],
  },
  {
    name:"Previous employment",label:"Work experience",repeatable:true,required:["employee_code","employer_name"],
    fields:[
      employeeCode(),{...key("employer_name","Required"),requirement:"Required"},key("job_title"),
      key("from_month","Optional","Month in YYYY-MM format."),key("to_month","Optional","Month in YYYY-MM format."),
      sensitive("pf_member_id","Stored in encrypted employee details; preview never shows this value."),key("description"),
    ],
  },
  {
    name:"Education",label:"Education",repeatable:true,required:["employee_code","level","qualification"],
    fields:[
      employeeCode(),{...key("level","Required"),requirement:"Required"},
      {...key("qualification","Required"),requirement:"Required"},key("institution"),key("specialization"),
      number("year_of_passing","Year in YYYY format."),key("grade"),
    ],
  },
  {
    name:"Owner access",label:"User access & invitation",repeatable:false,ownerOnly:true,required:[employeeCode().field],
    fields:[
      employeeCode(),key("system_role","Optional","employee, manager, hr_admin, or payroll_admin."),
      key("portal_invite","Optional","Use yes or no. An invitation email is sent only after you confirm the import."),
    ],
  },
];

export function employeeImportSheets(user:Pick<CoreUser,"role"|"enabledModules">):EmployeeImportSheet[]{
  const enabled=new Set(user.enabledModules??[]);
  return sheets.filter(sheet=>
    (!sheet.module||enabled.has(sheet.module))&&(!sheet.ownerOnly||user.role==="owner"),
  ).map(sheet=>sheet.name==="Attendance"&&!enabled.has("attendance")
    ?{...sheet,fields:sheet.fields.filter(field=>field.field!=="shift_id")}
    :sheet);
}

export const employeeImportSheetNames=()=>sheets.map(sheet=>sheet.name);
