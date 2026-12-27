import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { LeavePolicyService } from "../leave/leave-policy.service.js";
import { leaveBalanceSetupSchema } from "../leave/leave.schema.js";
import { WorkScheduleService } from "../attendance/work-schedule.service.js";
import { shiftRosterSchema } from "../attendance/attendance.schema.js";
import { SalaryStructuresService } from "../payroll/salary-structures.service.js";
import { employeePayStructureSchema } from "../payroll/payroll.schema.js";
import { TenantUsersService, type TenantUserActor } from "../tenant-users.service.js";
import { MAX_MASTER_FILE_BYTES, multiSheetWorkbook, parseMultiSheetMasterFile, type ParsedWorkbookRow, type WorkbookFieldGuide } from "../master-files.js";
import { employeeCreateSchema } from "./core.schema.js";
import { CoreService, type CoreUser } from "./core.service.js";
import { EmployeeDetailSectionsService } from "./employee-detail-sections.service.js";
import { parseEmployeeDetailSection } from "./employee-detail-sections.schema.js";
import { employeeImportSheets, type EmployeeImportField } from "./employee-imports.schema.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";

type RowData={row:number;values:Record<string,unknown>;errors:string[]};
type Candidate={
  row:number;
  employee_code:string;
  full_name:string;
  errors:string[];
  core:Record<string,unknown>;
  sheets:Map<string,RowData[]>;
};
type PreviewResult={
  digest:string;
  total:number;
  valid:boolean;
  invitation_count:number;
  sheets:{name:string;label:string;total:number;valid:number}[];
  rows:{row:number;employee_code:string;full_name:string;errors:string[];warnings:string[]}[];
};
type RelatedSaveResult={failures:string[];invited:boolean};
type ImportOutcome={imported:number;partial:number;failed:number;invited:number;rows:{
  row:number;employee_code:string;status:"created"|"partial"|"failed";message?:string;errors?:string[];invitation_sent?:boolean;
}[]};

const sensitiveText="This value must be entered as text so Excel preserves its exact characters.";
const boolSchema=z.boolean();
const emptyString=(value:unknown)=>value==null||String(value).trim()==="";
const str=(value:unknown)=>value==null?"":String(value).trim();
const dateSchema=z.string().date();
const monthSchema=z.string().regex(/^(19\d{2}|20\d{2})-(0[1-9]|1[0-2])$/);
const employeeCodeKey=(value:unknown)=>str(value).toLocaleLowerCase("en");
const issues=(error:z.ZodError)=>error.issues.map(issue=>`${issue.path.join(".")||"row"}: ${issue.message}`);
const allowedRole=new Set(["employee","manager","hr_admin","payroll_admin"]);

function errorMessage(error:unknown){
  if(error instanceof HttpException){
    const response=error.getResponse();
    if(typeof response==="string")return response;
    if(response&&typeof response==="object"&&"message" in response){
      const message=(response as {message?:unknown}).message;
      if(typeof message==="string")return message;
      if(Array.isArray(message))return message.filter((item):item is string=>typeof item==="string").join(" ");
    }
  }
  const code=(error as {code?:string}|null)?.code;
  if(code==="23505")return "A matching employee code, name, or email already exists. Existing records were not changed.";
  if(code==="23503"||code==="23514")return "A reference or company value is invalid for this workspace.";
  if(code==="42P01"||code==="42703")return "Some fields are waiting for an approved database migration.";
  return error instanceof Error?error.message:"This employee could not be imported.";
}

function asValue(field:EmployeeImportField,value:string){
  const normalized=value.trim();
  if(!normalized)return undefined;
  if(field.kind==="boolean"){
    if(["true","yes","1"].includes(normalized.toLowerCase()))return true;
    if(["false","no","0"].includes(normalized.toLowerCase()))return false;
    return normalized;
  }
  if(field.kind==="number"){
    const parsed=Number(normalized);
    return Number.isFinite(parsed)?parsed:normalized;
  }
  return normalized;
}

function addMonths(date:string,months:number){
  const [year,month,day]=date.split("-").map(Number) as [number,number,number];
  const last=new Date(Date.UTC(year,month-1+months+1,0)).getUTCDate();
  return new Date(Date.UTC(year,month-1+months,Math.min(day,last))).toISOString().slice(0,10);
}

function firstOfMonth(value:unknown){
  const month=str(value);
  if(!month)return null;
  const parsed=monthSchema.safeParse(month);
  return parsed.success?`${month}-01`:month;
}

function checkedSection(section:string,value:unknown){
  const parsed=parseEmployeeDetailSection(section,value);
  if(!parsed)throw new BadRequestException("An employee detail section is not supported.");
  if(!parsed.success)throw new BadRequestException(issues(parsed.error).join(" "));
  return parsed.data;
}

@Injectable()
export class EmployeeImportsService{
  constructor(
    @Inject(CoreService) private readonly core:CoreService,
    @Inject(EmployeeDetailSectionsService) private readonly details:EmployeeDetailSectionsService,
    @Inject(SalaryStructuresService) private readonly payroll:SalaryStructuresService,
    @Inject(LeavePolicyService) private readonly leave:LeavePolicyService,
    @Inject(WorkScheduleService) private readonly workSchedule:WorkScheduleService,
    @Inject(TenantUsersService) private readonly tenantUsers:TenantUsersService,
  ){}

  private requireDetailsPermission(user:CoreUser){
    const privileged=["owner","admin","hr_admin"].includes(user.role);
    if(!privileged&&!user.permissionCodes?.includes("hrms.employee_details.edit"))
      throw new ForbiddenException("Employee Details edit permission is required to import full employee profiles.");
  }

  metadata(user:CoreUser){
    this.requireDetailsPermission(user);
    return {
      title:"employees",
      sheets:employeeImportSheets(user).map(({name,label,repeatable,fields})=>({
        name,label,repeatable,
        fields:fields.map(({field,label:fieldLabel,requirement,notes,sensitive})=>({
          field,label:fieldLabel,requirement,notes,...(sensitive?{sensitive:true}:{}),
        })),
      })),
      max_file_bytes:MAX_MASTER_FILE_BYTES,
      max_rows:500,
      format:"xlsx",
    };
  }

  async template(user:CoreUser){
    this.requireDetailsPermission(user);
    const selected=employeeImportSheets(user);
    const bytes=await multiSheetWorkbook(
      selected.map(sheet=>({
        name:sheet.name,
        headers:sheet.fields.map(field=>field.field),
        fieldGuide:sheet.fields as WorkbookFieldGuide[],
      })),
      [
        "Download this workbook and keep each sheet name and header unchanged.",
        "Fill required columns on Employees, Contact & address, and Statutory & KYC. Other profile sheets are optional.",
        "Add repeated family, nominee, leave, asset, work-history and education rows using the matching employee_code.",
        "Use workspace UUIDs for company, department, designation, location, category, manager, leave type, salary structure and shift references.",
        "Enter employee codes, phone numbers, postal codes, identifiers, and bank numbers as text so Excel preserves their exact characters.",
        "Sensitive identifiers and bank numbers are encrypted when saved and are not shown in preview.",
        "Photos and supporting documents are not imported here; upload them manually from each employee profile.",
        "A successful employee row can have partial profile details if a related service rejects a section. Review row results before retrying.",
      ],
    );
    return {bytes,name:"employee-onboarding-template.xlsx"};
  }

  async preview(body:unknown,fileName:string,user:CoreUser):Promise<PreviewResult>{
    this.requireDetailsPermission(user);
    const {digest,candidates}=await this.parseCandidates(body,fileName,user);
    const activeSheets=employeeImportSheets(user);
    const summaries=activeSheets.map(sheet=>{
      const total=candidates.reduce((count,candidate)=>count+(candidate.sheets.get(sheet.name)?.length??0),0);
      const valid=candidates.reduce((count,candidate)=>
        count+(candidate.errors.length===0?candidate.sheets.get(sheet.name)?.length??0:0),0);
      return {name:sheet.name,label:sheet.label,total,valid};
    });
    return {
      digest,
      total:candidates.length,
      valid:candidates.length>0&&candidates.every(candidate=>candidate.errors.length===0),
      invitation_count:candidates.filter(candidate=>
        str(this.first(candidate,"Owner access").portal_invite).toLowerCase()==="yes",
      ).length,
      sheets:summaries,
      rows:candidates.map(candidate=>({
        row:candidate.row,employee_code:candidate.employee_code,full_name:candidate.full_name,
        errors:candidate.errors,warnings:[],
      })),
    };
  }

  async commit(body:unknown,fileName:string,expectedDigest:string|undefined,user:CoreUser,ip:string):Promise<ImportOutcome>{
    this.requireDetailsPermission(user);
    const {digest,candidates}=await this.parseCandidates(body,fileName,user);
    if(!expectedDigest||expectedDigest!==digest)
      throw new ConflictException("The selected workbook changed after preview. Preview it again before importing.");
    const invalid=candidates.filter(candidate=>candidate.errors.length);
    if(!candidates.length||invalid.length)
      throw new BadRequestException({
        message:"Review all employee rows. No employees were imported.",
        rows:candidates.map(candidate=>({
          row:candidate.row,employee_code:candidate.employee_code,full_name:candidate.full_name,errors:candidate.errors,
        })),
      });
    const results:ImportOutcome["rows"]=[];
    for(const candidate of candidates){
      try{
        const created=await this.core.createEmployee(user,candidate.core as never,ip) as {id?:string;employee_code?:string};
        if(!created.id)throw new Error("The employee record was created but its ID was not returned.");
        const related=await this.saveRelated(candidate,created.id,user,ip);
        const extraErrors=related.failures;
        results.push(extraErrors.length
          ?{row:candidate.row,employee_code:candidate.employee_code,status:"partial",message:"Employee created; some profile details need attention.",errors:extraErrors,...(related.invited?{invitation_sent:true}:{})}
          :{row:candidate.row,employee_code:candidate.employee_code,status:"created",...(related.invited?{invitation_sent:true}:{})});
      }catch(error){
        results.push({
          row:candidate.row,employee_code:candidate.employee_code,status:"failed",
          message:errorMessage(error),
        });
      }
    }
    return {
      imported:results.filter(row=>row.status==="created").length,
      partial:results.filter(row=>row.status==="partial").length,
      failed:results.filter(row=>row.status==="failed").length,
      invited:results.filter(row=>row.invitation_sent).length,
      rows:results,
    };
  }

  private async parseCandidates(body:unknown,fileName:string,user:CoreUser):Promise<{digest:string;candidates:Candidate[]}>{
    const workbook=await parseMultiSheetMasterFile(body,fileName);
    const defs=employeeImportSheets(user);
    const byName=new Map(defs.map(sheet=>[sheet.name,sheet]));
    const fileSheets=new Map(workbook.sheets.map(sheet=>[sheet.name,sheet]));
    const unknown=workbook.sheets.filter(sheet=>!byName.has(sheet.name)&&!["Read Me","Field guide"].includes(sheet.name));
    if(unknown.length)throw new BadRequestException(`Unsupported workbook sheet${unknown.length>1?"s":""}: ${unknown.map(sheet=>sheet.name).join(", ")}.`);
    const employeeSheet=fileSheets.get("Employees");
    if(!employeeSheet)throw new BadRequestException("The workbook must include the Employees sheet.");
    const rowDataBySheet=new Map<string,RowData[]>();
    for(const definition of defs){
      const sheet=fileSheets.get(definition.name);
      if(!sheet){
        if(definition.name==="Employees")throw new BadRequestException("The workbook must include the Employees sheet.");
        rowDataBySheet.set(definition.name,[]);
        continue;
      }
      const allowed=new Set(definition.fields.map(field=>field.field));
      const unsupported=sheet.headers.filter(header=>!allowed.has(header));
      if(unsupported.length)throw new BadRequestException(`Unsupported column${unsupported.length>1?"s":""} in ${definition.name}: ${unsupported.join(", ")}.`);
      const missing=definition.required.filter(field=>!sheet.headers.includes(field));
      if(missing.length)throw new BadRequestException(`Missing required column${missing.length>1?"s":""} in ${definition.name}: ${missing.join(", ")}.`);
      const fields=new Map(definition.fields.map(field=>[field.field,field]));
      const parsedRows:RowData[]=sheet.rows.map((row:ParsedWorkbookRow)=>{
        const values:Record<string,unknown>={};
        const errors:string[]=[];
        sheet.headers.forEach((header,index)=>{
          const field=fields.get(header)!;
          const cell=row.values[index]??"";
          if(field.textOnly&&row.cellTypes[index]==="number"&&cell){
            errors.push(`${header}: ${sensitiveText}`);
            return;
          }
          const value=asValue(field,cell);
          if(value!==undefined)values[header]=value;
          if(field.kind==="boolean"&&value!==undefined&&!boolSchema.safeParse(value).success)
            errors.push(`${header}: use true/false or yes/no.`);
          if(field.kind==="number"&&value!==undefined&&typeof value!=="number")
            errors.push(`${header}: enter a valid number.`);
          if(header.endsWith("_date")||header.endsWith("_on")||["hire_date","date_of_birth","work_effective_from","pay_effective_from","pf_joining_date","pt_joining_date","lwf_joining_date","visa_expiry","frro_valid_until","coc_valid_until","issued_on","accrual_start_on"].includes(header)){
            if(value!==undefined&&!dateSchema.safeParse(value).success)errors.push(`${header}: use YYYY-MM-DD.`);
          }
          if(header.endsWith("_month")&&value!==undefined&&!monthSchema.safeParse(value).success)
            errors.push(`${header}: use YYYY-MM.`);
        });
        for(const required of definition.required){
          if(emptyString(values[required]))errors.push(`${required}: required value is blank.`);
        }
        return {row:row.row,values,errors};
      }).filter(row=>definition.name==="Employees"||row.errors.length>0||Object.keys(row.values).some(field=>field!=="employee_code"));
      if(parsedRows.length>500)throw new BadRequestException(`${definition.label} is limited to 500 data rows.`);
      rowDataBySheet.set(definition.name,parsedRows);
    }

    const employeeRows=rowDataBySheet.get("Employees")??[];
    if(employeeRows.length>500)throw new BadRequestException("Employee imports are limited to 500 rows.");
    const candidates:Candidate[]=employeeRows.map(entry=>{
      const employee=entry.values;
      const employeeCode=str(employee.employee_code);
      const names=[employee.first_name,employee.middle_name,employee.last_name].map(str).filter(Boolean);
      return {
        row:entry.row,employee_code:employeeCode,full_name:names.join(" "),
        errors:[...entry.errors],core:{},sheets:new Map([["Employees",[entry]]]),
      };
    });
    const byCode=new Map<string,Candidate>();
    const byEmail=new Map<string,Candidate>();
    for(const candidate of candidates){
      if(!candidate.employee_code){
        candidate.errors.push("employee_code: required value is blank.");
        continue;
      }
      const key=employeeCodeKey(candidate.employee_code);
      const previous=byCode.get(key);
      if(previous){
        candidate.errors.push(`Duplicates row ${previous.row} in the Employees sheet.`);
        previous.errors.push(`Duplicates row ${candidate.row} in the Employees sheet.`);
      }else byCode.set(key,candidate);
      const email=str(this.first(candidate,"Employees").work_email).toLowerCase();
      if(email){
        const earlier=byEmail.get(email);
        if(earlier){
          candidate.errors.push(`Duplicates work_email in row ${earlier.row} of the Employees sheet.`);
          earlier.errors.push(`Duplicates work_email in row ${candidate.row} of the Employees sheet.`);
        }else byEmail.set(email,candidate);
      }
    }
    for(const definition of defs.filter(sheet=>sheet.name!=="Employees")){
      const rows=rowDataBySheet.get(definition.name)??[];
      const grouped=new Map<string,RowData[]>();
      for(const entry of rows){
        const code=str(entry.values.employee_code);
        if(!code){
          throw new BadRequestException(`${definition.name} row ${entry.row} is missing employee_code.`);
        }
        const candidate=byCode.get(employeeCodeKey(code));
        if(!candidate)throw new BadRequestException(`${definition.name} row ${entry.row} references an employee_code that is not on the Employees sheet.`);
        candidate.errors.push(...entry.errors.map(error=>`${definition.label} row ${entry.row}: ${error}`));
        const list=grouped.get(employeeCodeKey(code))??[];
        list.push(entry);
        grouped.set(employeeCodeKey(code),list);
      }
      for(const [code,group] of grouped){
        const candidate=byCode.get(code)!;
        candidate.sheets.set(definition.name,group);
        if(!definition.repeatable&&group.length>1)
          candidate.errors.push(`${definition.label}: use only one row per employee.`);
        const maximum=definition.name==="Nominees"?20:
          ["Family members","Assets","Previous employment","Education","Leave balances"].includes(definition.name)?30:1;
        if(group.length>maximum)candidate.errors.push(`${definition.label}: no more than ${maximum} rows are allowed for one employee.`);
      }
    }
    for(const candidate of candidates){
      this.buildCore(candidate);
      this.validateCandidate(candidate,user);
    }
    return {digest:workbook.digest,candidates};
  }

  private buildCore(candidate:Candidate){
    const employee=this.first(candidate,"Employees");
    const work=this.first(candidate,"Work information");
    const contact=this.first(candidate,"Contact & address");
    const statutory=this.first(candidate,"Statutory & KYC");
    const name=[employee.first_name,employee.middle_name,employee.last_name].map(str).filter(Boolean).join(" ");
    const currentAddress=[contact.current_line1,contact.current_line2].map(str).filter(Boolean).join("\n")||null;
    const sameAsCurrent=contact.permanent_same_as_current===undefined?true:contact.permanent_same_as_current===true;
    const permanentAddress=sameAsCurrent?currentAddress:
      [contact.permanent_line1,contact.permanent_line2].map(str).filter(Boolean).join("\n")||null;
    const probation=work.probation_months;
    let confirmationDate:unknown=employee.confirmation_date;
    if(!confirmationDate&&typeof probation==="number"){
      if(!Number.isInteger(probation)||probation<0||probation>60)candidate.errors.push("probation_months: use a whole number from 0 to 60.");
      else if(!employee.hire_date)candidate.errors.push("probation_months: hire_date is required to calculate confirmation.");
      else if(probation>0&&dateSchema.safeParse(employee.hire_date).success)confirmationDate=addMonths(str(employee.hire_date),probation);
    }
    const payload={
      employee_code:employee.employee_code,
      full_name:name,
      work_email:employee.work_email,
      employment_type:employee.employment_type,
      status:employee.status??"active",
      title:employee.title??"Mr.",
      middle_name:employee.middle_name,
      last_name:employee.last_name,
      hire_date:employee.hire_date,
      confirmation_date:confirmationDate,
      date_of_birth:employee.date_of_birth,
      gender:employee.gender,
      marital_status:employee.marital_status,
      blood_group:employee.blood_group,
      nationality:employee.nationality??"Indian",
      company_id:work.company_id,
      department_id:work.department_id,
      designation_id:work.designation_id,
      location_id:work.location_id,
      employee_category_id:work.employee_category_id,
      skill_option_id:work.skill_category,
      manager_id:work.manager_id,
      job_title:work.job_title,
      phone:contact.phone,
      personal_email:contact.personal_email,
      emergency_contact_name:contact.emergency_contact_name,
      emergency_contact_phone:contact.emergency_contact_phone,
      emergency_contact_relationship:contact.emergency_contact_relationship,
      current_address:currentAddress,
      current_city:contact.current_city,
      current_state:contact.current_state,
      current_postal_code:contact.current_postal_code,
      current_country_code:contact.current_country_code??"IN",
      permanent_address:permanentAddress,
      permanent_city:sameAsCurrent?contact.current_city:contact.permanent_city,
      permanent_state:sameAsCurrent?contact.current_state:contact.permanent_state,
      permanent_postal_code:sameAsCurrent?contact.current_postal_code:contact.permanent_postal_code,
      permanent_country_code:sameAsCurrent?(contact.current_country_code??"IN"):(contact.permanent_country_code??"IN"),
      permanent_same_as_current:sameAsCurrent,
      pan:statutory.pan?str(statutory.pan).toUpperCase():undefined,
      aadhaar:statutory.aadhaar?str(statutory.aadhaar).replace(/\s/g,""):undefined,
    };
    const parsed=employeeCreateSchema.safeParse(payload);
    if(!parsed.success)candidate.errors.push(...issues(parsed.error));
    else candidate.core=parsed.data as Record<string,unknown>;
    const contactValues=this.first(candidate,"Contact & address");
    if(!candidate.sheets.has("Contact & address"))
      for(const field of ["phone","emergency_contact_name","emergency_contact_phone","current_line1","current_city","current_postal_code"])
        candidate.errors.push(`${field}: required value is blank.`);
    const statutoryValues=this.first(candidate,"Statutory & KYC");
    if(!candidate.sheets.has("Statutory & KYC"))
      for(const field of ["pan","aadhaar","account_number","ifsc"])
        candidate.errors.push(`${field}: required value is blank.`);
    const permanentSame=contactValues.permanent_same_as_current===undefined||contactValues.permanent_same_as_current===true;
    if(!permanentSame){
      for(const field of ["permanent_line1","permanent_city","permanent_postal_code"])
        if(emptyString(contactValues[field]))candidate.errors.push(`${field}: required when permanent_same_as_current is false.`);
    }
    const dateOfBirth=str(employee.date_of_birth);
    const hireDate=str(employee.hire_date);
    if(dateOfBirth&&dateOfBirth>new Date().toISOString().slice(0,10))
      candidate.errors.push("date_of_birth: cannot be in the future.");
    if(dateOfBirth&&hireDate&&dateSchema.safeParse(dateOfBirth).success&&dateSchema.safeParse(hireDate).success&&addMonths(dateOfBirth,216)>hireDate)
      candidate.errors.push("date_of_birth: employee must be at least 18 on the date of joining.");
    candidate.full_name=name;
  }

  private validateCandidate(candidate:Candidate,user:CoreUser){
    const entries=(name:string)=>candidate.sheets.get(name)??[];
    const first=(name:string)=>entries(name)[0]?.values??{};
    const family=entries("Family members").map(row=>({
      name:row.values.name,relationship:row.values.relationship,date_of_birth:row.values.date_of_birth??null,
      gender:row.values.gender??null,is_dependent:row.values.dependent??false,
    }));
    const nominees=entries("Nominees").map(row=>({
      name:row.values.name,relationship:row.values.relationship,share_percent:row.values.share_percent,
    }));
    const jobs=entries("Previous employment").map(row=>({
      employer_name:row.values.employer_name,job_title:row.values.job_title??null,
      start_date:firstOfMonth(row.values.from_month),end_date:firstOfMonth(row.values.to_month),
    }));
    const education=entries("Education").map(row=>({
      level:row.values.level,qualification:row.values.qualification,specialization:row.values.specialization??null,
      institution:row.values.institution??null,year_of_passing:row.values.year_of_passing??null,grade:row.values.grade??null,
    }));
    const guardianName=str(first("Employees").guardian_name);
    const guardianRelation=str(first("Employees").guardian_relation)||(guardianName?"Father":"");
    if(guardianName&&!guardianRelation)candidate.errors.push("guardian_relation: required when guardian_name is provided.");
    if(guardianRelation&&!["father","spouse"].includes(guardianRelation.toLowerCase()))
      candidate.errors.push("guardian_relation: choose Father or Spouse.");
    const guardianIsAlreadyListed=family.some(row=>str(row.name).toLowerCase()===guardianName.toLowerCase());
    const familyMembers=[
      ...(guardianName&&guardianRelation&&!guardianIsAlreadyListed?[{
        name:guardianName,relationship:guardianRelation,date_of_birth:null,gender:null,is_dependent:false,
      }]:[]),
      ...family,
    ];
    const familyDetails=familyMembers.length
      ?parseEmployeeDetailSection("family_details",{members:familyMembers})
      :null;
    if(familyDetails&&!familyDetails.success)candidate.errors.push(...issues(familyDetails.error).map(error=>`Family details: ${error}`));
    const nomineeDetails=nominees.length
      ?parseEmployeeDetailSection("nominee_details",{nominees})
      :null;
    if(nomineeDetails&&!nomineeDetails.success)candidate.errors.push(...issues(nomineeDetails.error).map(error=>`Nominees: ${error}`));
    const previousDetails=jobs.length
      ?parseEmployeeDetailSection("previous_details",{employments:jobs})
      :null;
    if(previousDetails&&!previousDetails.success)candidate.errors.push(...issues(previousDetails.error).map(error=>`Previous employment: ${error}`));
    const qualificationDetails=education.length
      ?parseEmployeeDetailSection("qualification_details",{qualifications:education})
      :null;
    if(qualificationDetails&&!qualificationDetails.success)candidate.errors.push(...issues(qualificationDetails.error).map(error=>`Education: ${error}`));
    const bank=first("Statutory & KYC");
    const bankPayload={
      account_holder:bank.account_holder??null,bank_name:bank.bank_name??null,branch:bank.branch??null,
      ifsc:bank.ifsc?str(bank.ifsc).toUpperCase():null,account_number:bank.account_number??undefined,
    };
    if(Object.values(bankPayload).some(value=>!emptyString(value))){
      const parsed=parseEmployeeDetailSection("bank_details",bankPayload);
      if(parsed&&!parsed.success)candidate.errors.push(...issues(parsed.error).map(error=>`Bank details: ${error}`));
    }
    const statutory=first("Statutory & KYC");
    const pfPayload={
      uan:statutory.uan??null,pf_number:statutory.pf_number??null,esi_number:statutory.esi_number??null,
    };
    if(Object.values(pfPayload).some(value=>!emptyString(value))){
      const parsed=parseEmployeeDetailSection("pf_tax_location",pfPayload);
      if(parsed&&!parsed.success)candidate.errors.push(...issues(parsed.error).map(error=>`PF and ESI details: ${error}`));
    }
    const pay=first("Bank & pay");
    if(pay.salary_structure_id||pay.annual_ctc){
      const parsed=employeePayStructureSchema.safeParse({
        pay_group_id:null,salary_structure_id:pay.salary_structure_id??null,
        ...(pay.annual_ctc?{annual_ctc:String(pay.annual_ctc)}:{}),
      });
      if(!parsed.success)candidate.errors.push(...issues(parsed.error).map(error=>`Pay structure: ${error}`));
    }
    const attendance=first("Attendance");
    if(attendance.shift_id){
      const parsed=shiftRosterSchema.safeParse({
        employee_id:"00000000-0000-4000-8000-000000000000",
        shift_ids:[attendance.shift_id],starts_on:first("Employees").hire_date,ends_on:null,
      });
      if(!parsed.success)candidate.errors.push(...issues(parsed.error).map(error=>`Shift assignment: ${error}`));
      if(!first("Employees").hire_date)candidate.errors.push("shift_id: hire_date is required to assign a shift.");
    }
    for(const row of entries("Leave balances")){
      const parsed=leaveBalanceSetupSchema.safeParse({
        accrual_start_on:row.values.accrual_start_on,
        opening_balance:row.values.opening_balance,
      });
      if(!parsed.success)candidate.errors.push(...issues(parsed.error).map(error=>`Leave balances row ${row.row}: ${error}`));
      if(typeof row.values.opening_balance==="number"&&row.values.opening_balance<0)
        candidate.errors.push(`Leave balances row ${row.row}: opening balance must be 0 or greater.`);
    }
    for(const row of entries("Family members")){
      const aadhaar=str(row.values.aadhaar);
      if(aadhaar&&!/^\d{12}$/.test(aadhaar.replace(/\s/g,"")))
        candidate.errors.push(`Family members row ${row.row}: Aadhaar must be 12 digits.`);
    }
    const access=first("Owner access");
    const systemRole=str(access.system_role||"employee");
    if(access.system_role&&!allowedRole.has(systemRole))
      candidate.errors.push("system_role: choose employee, manager, hr_admin, or payroll_admin.");
    if(access.portal_invite&&!["yes","no"].includes(str(access.portal_invite).toLowerCase()))
      candidate.errors.push("portal_invite: use yes or no.");
    for(const key of ["previous_pf_member","eps_eligible","gratuity_applicable"]){
      const value=str(first("Statutory & KYC")[key]).toLowerCase();
      if(value&&!["yes","no"].includes(value))candidate.errors.push(`${key}: use yes or no.`);
    }
    const overtime=str(first("Attendance").overtime_eligible).toLowerCase();
    if(overtime&&!["yes","no"].includes(overtime))candidate.errors.push("overtime_eligible: use yes or no.");
    for(const row of entries("Assets")){
      const condition=str(row.values.condition);
      if(condition&&!["new","good","used"].includes(condition.toLowerCase()))
        candidate.errors.push(`Assets row ${row.row}: condition must be New, Good, or Used.`);
      const returnable=str(row.values.returnable).toLowerCase();
      if(returnable&&!["yes","no"].includes(returnable))
        candidate.errors.push(`Assets row ${row.row}: returnable must be yes or no.`);
      const acknowledgement=str(row.values.acknowledgement);
      if(acknowledgement&&!["pending","acknowledged"].includes(acknowledgement.toLowerCase()))
        candidate.errors.push(`Assets row ${row.row}: acknowledgement must be Pending or Acknowledged.`);
    }
    if((systemRole!=="employee"||str(access.portal_invite).toLowerCase()==="yes")&&user.role!=="owner")
      candidate.errors.push("Owner access: only a workspace owner can change roles or send invitations.");
    if(entries("Nominees").length){
      const total=nominees.reduce((sum,row)=>sum+(typeof row.share_percent==="number"?row.share_percent:0),0);
      if(total>100)candidate.errors.push("Nominees: shares cannot exceed 100% in total.");
    }
    const nationality=str(first("Employees").nationality||"Indian").toLowerCase();
    const foreignValues=["visa_type","visa_number","visa_expiry","frro_number","frro_valid_until","coc_number","coc_country","coc_valid_until"]
      .filter(key=>!emptyString(first("Statutory & KYC")[key]));
    if(foreignValues.length&&["indian","nepali","bhutanese"].includes(nationality))
      candidate.errors.push("Foreign national details: choose a nationality outside India, Nepal, and Bhutan before adding these values.");
    const vpf=str(first("Statutory & KYC").vpf_percent);
    if(vpf&&(Number.isNaN(Number(vpf))||Number(vpf)<0||Number(vpf)>100))
      candidate.errors.push("vpf_percent: use a value from 0 to 100.");
    const monthlyGross=str(first("Bank & pay").monthly_gross);
    if(monthlyGross&&(Number.isNaN(Number(monthlyGross))||Number(monthlyGross)<0))
      candidate.errors.push("monthly_gross: use a non-negative amount.");
    for(const row of entries("Assets")){
      const value=str(row.values.value);
      if(value&&(Number.isNaN(Number(value))||Number(value)<0))
        candidate.errors.push(`Assets row ${row.row}: value must be a non-negative amount.`);
    }
    for(const row of entries("Leave balances")){
      if(!z.string().uuid().safeParse(row.values.leave_type_id).success)
        candidate.errors.push(`Leave balances row ${row.row}: choose a valid leave type ID.`);
    }
    if((pay.salary_structure_id||pay.annual_ctc)&&
      !["owner","admin","hr_admin","payroll_admin"].includes(user.role)&&
      !hasExplicitPermission(user,"hrms.payroll.setup"))
      candidate.errors.push("Pay structure: payroll setup permission is required.");
    if(attendance.shift_id&&
      !["owner","admin","hr_admin","manager"].includes(user.role)&&
      !hasExplicitPermission(user,"hrms.attendance.manage"))
      candidate.errors.push("Shift assignment: attendance management permission is required.");
    if(entries("Leave balances").length&&
      !["owner","admin","hr_admin"].includes(user.role)&&
      !hasExplicitPermission(user,"hrms.leave.manage"))
      candidate.errors.push("Leave balances: leave management permission is required.");
  }

  private first(candidate:Candidate,name:string):Record<string,unknown>{
    return candidate.sheets.get(name)?.[0]?.values??{};
  }

  private async saveRelated(candidate:Candidate,employeeId:string,user:CoreUser,ip:string){
    const failures:string[]=[];
    let invited=false;
    const save=async(label:string,work:()=>Promise<unknown>)=>{
      try{await work();}catch(error){failures.push(`${label}: ${errorMessage(error)}`);}
    };
    const values=(name:string)=>candidate.sheets.get(name)?.map(row=>row.values)??[];
    const employee=this.first(candidate,"Employees");
    const contact=this.first(candidate,"Contact & address");
    const work=this.first(candidate,"Work information");
    const statutory=this.first(candidate,"Statutory & KYC");
    const bank=this.first(candidate,"Statutory & KYC");
    const pay=this.first(candidate,"Bank & pay");
    const attendance=this.first(candidate,"Attendance");
    const family=values("Family members");
    const guardianName=str(employee.guardian_name);
    const guardianRelation=str(employee.guardian_relation)||(guardianName?"Father":"");
    const guardianIsAlreadyListed=family.some(row=>str(row.name).toLowerCase()===guardianName.toLowerCase());
    const members=[
      ...(guardianName&&guardianRelation&&!guardianIsAlreadyListed?[{
        name:guardianName,relationship:guardianRelation,date_of_birth:null,gender:null,is_dependent:false,
      }]:[]),
      ...family.map(row=>({
        name:str(row.name),relationship:str(row.relationship),date_of_birth:row.date_of_birth??null,
        gender:row.gender??null,is_dependent:row.dependent??false,
      })),
    ];
    if(members.length){
      await save("Family details",()=>{
        const data=checkedSection("family_details",{members});
        return this.details.update(user,employeeId,"family_details",data,ip);
      });
    }
    const nomineeRows=values("Nominees");
    if(nomineeRows.length){
      await save("Nominees",()=>{
        const data=checkedSection("nominee_details",{nominees:nomineeRows.map(row=>({
          name:str(row.name),relationship:str(row.relationship),share_percent:row.share_percent,
        }))});
        return this.details.update(user,employeeId,"nominee_details",data,ip);
      });
    }
    const jobRows=values("Previous employment");
    if(jobRows.length){
      await save("Previous employment",()=>{
        const data=checkedSection("previous_details",{employments:jobRows.map(row=>({
          employer_name:str(row.employer_name),job_title:row.job_title??null,
          start_date:firstOfMonth(row.from_month),end_date:firstOfMonth(row.to_month),
        }))});
        return this.details.update(user,employeeId,"previous_details",data,ip);
      });
    }
    const educationRows=values("Education");
    if(educationRows.length){
      await save("Education",()=>{
        const data=checkedSection("qualification_details",{qualifications:educationRows.map(row=>({
          level:str(row.level),qualification:str(row.qualification),specialization:row.specialization??null,
          institution:row.institution??null,year_of_passing:row.year_of_passing??null,grade:row.grade??null,
        }))});
        return this.details.update(user,employeeId,"qualification_details",data,ip);
      });
    }
    const pfDetails={uan:statutory.uan??null,pf_number:statutory.pf_number??null,esi_number:statutory.esi_number??null};
    if(Object.values(pfDetails).some(value=>!emptyString(value))){
      await save("PF and ESI",()=>{
        const data=checkedSection("pf_tax_location",pfDetails);
        return this.details.update(user,employeeId,"pf_tax_location",data,ip);
      });
    }
    const bankPayload={
      account_holder:bank.account_holder??null,bank_name:bank.bank_name??null,branch:bank.branch??null,
      ifsc:bank.ifsc?str(bank.ifsc).toUpperCase():null,account_number:bank.account_number??undefined,
    };
    if(Object.values(bankPayload).some(value=>!emptyString(value))){
      await save("Bank details",()=>{
        const data=checkedSection("bank_details",bankPayload);
        return this.details.update(user,employeeId,"bank_details",data,ip);
      });
    }

    const additional:Record<string,unknown>={};
    const copy=(source:Record<string,unknown>,keys:string[])=>{
      for(const key of keys)if(!emptyString(source[key]))additional[key]=String(source[key]).trim();
    };
    copy(employee,["nick_name","differently_abled"]);
    copy(work,["sub_department","functional_manager","source_of_hire","work_effective_from","grade"]);
    if(str(contact.alternate_mobile))additional.alternate_mobile=str(contact.alternate_mobile);
    copy(contact,["current_district","permanent_district"]);
    copy(statutory,[
      "pf_joining_date","previous_pf_member","eps_eligible","vpf_percent","esi_dispensary","pt_state",
      "pt_joining_date","lwf_state","lwf_joining_date","gratuity_applicable","tax_regime","aadhaar_name","pan_name",
      "passport_number","passport_name","licence_number","licence_name","voter_number","voter_name",
      "visa_type","visa_number","visa_expiry","frro_number","frro_valid_until","coc_number","coc_country","coc_valid_until",
    ]);
    copy(pay,["pay_effective_from","monthly_gross"]);
    copy(attendance,["shift","weekly_off","device_id","attendance_capture","attendance_rule","overtime_eligible","holiday_calendar"]);
    const assetDetails=this.first(candidate,"Asset details");
    copy(assetDetails,["assets_issued_by","assets_recovery","assets_remarks"]);
    if(family.length)additional.family=family.map(row=>Object.fromEntries([
      ["name",str(row.name)],["aadhaar",str(row.aadhaar)],["esi_cover",str(row.esi_cover)],
    ].filter(([,value])=>Boolean(value))));
    if(nomineeRows.length)additional.nominees=nomineeRows.map(row=>Object.fromEntries([
      ["name",str(row.name)],["applies_to",str(row.applies_to)],["guardian",str(row.guardian)],["form",str(row.form)],
    ].filter(([,value])=>Boolean(value))));
    if(jobRows.length)additional.previous_employment=jobRows.map(row=>Object.fromEntries([
      ["employer_name",str(row.employer_name)],["pf_member_id",str(row.pf_member_id)],["description",str(row.description)],
    ].filter(([,value])=>Boolean(value))));
    const assets=values("Assets");
    if(assets.length)additional.assets=assets.map(row=>Object.fromEntries(
      Object.entries(row).filter(([key,value])=>key!=="employee_code"&&!emptyString(value)),
    ));
    if(Object.keys(additional).length){
      await save("Additional details",()=>{
        const data=checkedSection("additional_details",additional);
        return this.details.update(user,employeeId,"additional_details",data,ip);
      });
    }

    const salaryStructureId=str(pay.salary_structure_id);
    const annualCtc=str(pay.annual_ctc);
    if(salaryStructureId||annualCtc){
      const data=employeePayStructureSchema.parse({
        pay_group_id:null,salary_structure_id:salaryStructureId||null,
        ...(annualCtc?{annual_ctc:annualCtc}:{}),
      });
      await save("Pay structure",()=>this.payroll.updateEmployeePayStructure(user,employeeId,data));
    }
    const shiftId=str(attendance.shift_id);
    if(shiftId){
      const data=shiftRosterSchema.parse({
        employee_id:employeeId,shift_ids:[shiftId],starts_on:employee.hire_date,ends_on:null,
      });
      await save("Shift assignment",()=>this.workSchedule.createShiftRoster(user,data,ip));
    }
    for(const row of values("Leave balances")){
      const typeId=str(row.leave_type_id);
      const data=leaveBalanceSetupSchema.parse({
        accrual_start_on:row.accrual_start_on,opening_balance:row.opening_balance,
      });
      await save(`Leave balance (${typeId})`,()=>this.leave.setBalance(user,employeeId,typeId,data,ip));
    }
    const access=this.first(candidate,"Owner access");
    const role=str(access.system_role||"employee");
    const invite=str(access.portal_invite).toLowerCase()==="yes";
    if(role!=="employee"||invite){
      await save("User access",async()=>{
        const actor:TenantUserActor={id:user.id,tenantId:user.tenantId,role:user.role};
        const listed=await this.tenantUsers.list(actor,{limit:100,search:str(employee.work_email)});
        const match=listed.items.find((item:{id:string;email:string})=>item.email.toLowerCase()===str(employee.work_email).toLowerCase());
        if(!match)throw new ConflictException("The pending employee login could not be found.");
        if(role!=="employee")await this.tenantUsers.update(actor,match.id,{role:role as "manager"|"hr_admin"|"payroll_admin"|"employee"},ip);
        if(invite){
          const sent=await this.tenantUsers.resendInvitation(actor,match.id,ip);
          if(!sent.invitation_email_sent)throw new ConflictException("The invitation email could not be sent. Send it later from User Access Control.");
          invited=true;
        }
      });
    }
    return {failures,invited};
  }
}
