import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import { z } from "zod";
import { MastersService } from "../masters.service.js";
import { costCenterSchema } from "./cost-center.schema.js";
import { CoreService, type CoreUser } from "./core.service.js";
import {
  departmentCreateSchema, designationCreateSchema, employeeCreateSchema, locationCreateSchema,
} from "./core.schema.js";
import { legalEntitySchema } from "./legal-entity.schema.js";
import { LocationExtensionsService } from "./location-extensions.service.js";
import { parseMultiSheetMasterFile } from "../master-files.js";

const pendingId="00000000-0000-4000-8000-000000000001";
const sheetFields={
  "Companies":["code","legal_name","trade_name","registered_address","registered_country_code","financial_year_start_month","currency_code","date_format","timezone"],
  "Work Locations":["company_code","code","name","city","state","country_code","timezone","address","postal_code"],
  "Departments":["company_code","code","name","parent_department_code","description","cost_center_code"],
  "Designations":["company_code","code","name","level","department_code","is_managerial"],
  "Cost Centers":["company_code","code","name","department_code","description","budget_code","gl_code","status"],
  "Employees":["company_code","employee_code","full_name","work_email","employment_type","status","phone","hire_date","job_title","department_code","designation_code","location_code","manager_employee_code","nationality","current_country_code"],
} as const;
type SetupSheet=keyof typeof sheetFields;
type RawRow={row:number;values:Record<string,string>;errors:string[];label:string;action:"create"|"matched"|"failed";payload?:Record<string,unknown>};
type SheetPlan=Record<SetupSheet,RawRow[]>;
type Existing={
  id:string;company_id?:string|null;company_code?:string|null;code?:string|null;name?:string|null;city?:string|null;state?:string|null;
  status?:string|null;employee_code?:string;work_email?:string|null;full_name?:string|null;legal_name?:string|null;trade_name?:string|null;
  registered_address?:string|null;registered_country_code?:string|null;financial_year_start_month?:number|null;currency_code?:string|null;
  date_format?:string|null;timezone?:string|null;address?:string|null;postal_code?:string|null;country_code?:string|null;
  parent_id?:string|null;description?:string|null;department_id?:string|null;cost_center_id?:string|null;
  level?:string|null;is_managerial?:boolean|null;budget_code?:string|null;gl_code?:string|null;employment_type?:string|null;
  phone?:string|null;hire_date?:string|null;job_title?:string|null;designation_id?:string|null;location_id?:string|null;manager_id?:string|null;
};
type SetupWorkbook={digest:string;plan:SheetPlan};

const normalized=(value:string|undefined|null)=>String(value??"").trim().toLocaleLowerCase("en");
const normCode=(value:string|undefined|null)=>String(value??"").trim().toLocaleUpperCase("en");
const cell=(row:RawRow,key:string)=>row.values[key]?.trim()??"";
const optional=(value:string)=>value.trim()?value.trim():undefined;
const boolValue=(value:string):boolean|undefined=>{
  if(!value.trim())return undefined;
  if(["true","yes","1"].includes(value.trim().toLowerCase()))return true;
  if(["false","no","0"].includes(value.trim().toLowerCase()))return false;
  return undefined;
};
const numberValue=(value:string):number|undefined=>value.trim()?Number(value):undefined;
function issues(schema:z.ZodType,payload:Record<string,unknown>){
  const result=schema.safeParse(payload);
  return result.success?{payload:result.data as Record<string,unknown>,errors:[] as string[]}:
    {payload:undefined,errors:result.error.issues.map(issue=>`${issue.path.join(".")||"row"}: ${issue.message}`)};
}
function mapRows(sheetName:string,sheet:{headers:string[];rows:{row:number;values:string[]}[]},allowed:readonly string[],required:readonly string[]):RawRow[]{
  const unknown=sheet.headers.filter(header=>!allowed.includes(header));
  const missing=required.filter(header=>!sheet.headers.includes(header));
  if(unknown.length)throw new BadRequestException(`${sheetName}: unsupported columns: ${unknown.join(", ")}.`);
  if(missing.length)throw new BadRequestException(`${sheetName}: missing required columns: ${missing.join(", ")}.`);
  return sheet.rows.map(item=>{
    const values=Object.fromEntries(sheet.headers.map((header,index)=>[header,item.values[index]??""]));
    const label=values.code||values.employee_code||values.full_name||values.name||`row ${item.row}`;
    return {row:item.row,values,errors:[],label,action:"create" as const};
  });
}
function makeWorkbook(){
  const workbook=new ExcelJS.Workbook();
  const guide=workbook.addWorksheet("Read Me");
  guide.addRows([
    ["Company setup workbook","Fill the sheets you need, then upload this workbook once."],
    ["Important","Use the exact sheet names and column headers. Matching existing rows are skipped; new rows are appended. Nothing is overwritten."],
    ["Sensitive data","Do not include PAN, Aadhaar, bank details, salary, or other government identifiers."],
    ["Employee accounts","Employee rows create pending login records. This import does not send setup emails."],
    ["Company legal details","New company rows are saved as drafts. Verify statutory details and activate them in Companies."],
    ["References","Use company_code, department_code, designation_code, location_code, and manager_employee_code to link rows."],
    ["Order","The importer creates companies, locations, departments, designations, cost centers, then employees."],
    [],
    ["Sheet","Field","Requirement","Details"],
    ["Companies","code","Required","A new company is created as a draft; an existing company is matched by code and never overwritten."],
    ["Companies","legal_name, trade_name, registered_address, registered_country_code, financial_year_start_month, currency_code, date_format, timezone","Optional","Use only non-sensitive company details. Statutory identifiers are maintained in Companies."],
    ["Work Locations","name, country_code, timezone","Required","Use company_code when the location should belong to an active legal entity."],
    ["Work Locations","company_code, code, city, state, address, postal_code","Optional","Location code must be unique within the company when provided."],
    ["Departments","code, name","Required","Use a unique department code."],
    ["Departments","company_code, parent_department_code, description, cost_center_code","Optional","Company-linked rows require an active company. Existing department rows are not changed."],
    ["Designations","name","Required","Use a unique name within the company."],
    ["Designations","company_code, code, level, department_code, is_managerial","Optional","is_managerial accepts true or false."],
    ["Cost Centers","company_code, code, name, department_code","Required","Department and company codes must resolve in the workbook or workspace."],
    ["Cost Centers","description, budget_code, gl_code, status","Optional","status defaults to draft; choose active when a department must use the new cost center. Matching existing cost centers are skipped."],
    ["Employees","employee_code, full_name, work_email, employment_type","Required","employment_type: full_time, part_time, contractor, or intern."],
    ["Employees","company_code, status, phone, hire_date, job_title, department_code, designation_code, location_code, manager_employee_code, nationality, current_country_code","Optional","Manager must be an active employee and manager links cannot form a cycle. current_country_code uses a two-letter country code."],
  ]);
  guide.getRow(1).font={bold:true,size:14};
  guide.getRow(9).font={bold:true};
  guide.columns=[{width:24},{width:78},{width:18},{width:100}];
  for(const [name,headers] of Object.entries(sheetFields)){
    const sheet=workbook.addWorksheet(name);
    sheet.addRow([...headers]);
    sheet.getRow(1).font={bold:true};
    sheet.views=[{state:"frozen",ySplit:1}];
    sheet.autoFilter={from:"A1",to:`${String.fromCharCode(64+headers.length)}1`};
    sheet.columns=headers.map(header=>({width:Math.max(18,Math.min(32,header.length+4))}));
  }
  return workbook;
}

@Injectable()
export class CompanySetupImportService {
  constructor(
    @Inject(CoreService) private readonly core:CoreService,
    @Inject(LocationExtensionsService) private readonly locations:LocationExtensionsService,
    @Inject(MastersService) private readonly masters:MastersService,
  ){}

  async template(){
    const workbook=makeWorkbook();
    const bytes=await workbook.xlsx.writeBuffer();
    return {bytes:Buffer.from(bytes),name:"company-setup-template.xlsx"};
  }

  async existingDataWorkbook(user:CoreUser,companyId:string){
    if(!user.permissionCodes?.includes("hrms.masters.view")||!user.permissionCodes.includes("hrms.employees.view"))
      throw new ForbiddenException("Company and employee view permissions are required to download existing data.");
    const current=await this.existing(user);
    const company=current.companies.find(item=>item.id===companyId&&item.status==="active");
    if(!company)throw new BadRequestException("Choose an active company from this workspace.");
    const companyCode=normCode(company.code);
    const locations=current.locations.filter(item=>item.company_id===companyId);
    const departments=current.departments.filter(item=>item.company_id===companyId);
    const designations=current.designations.filter(item=>item.company_id===companyId);
    const costCenters=current.costCenters.filter(item=>item.company_id===companyId);
    const employees=current.employees.filter(item=>item.company_id===companyId);
    const sheets:[string,Existing[]][]=[
      ["Work Locations",locations],["Departments",departments],["Designations",designations],
      ["Cost Centers",costCenters],["Employees",employees],
    ];
    for(const [name,items] of sheets)if(items.length>500)
      throw new BadRequestException(`${name} has more than 500 records. Downloading a partial workbook is not allowed.`);
    const workbook=makeWorkbook();
    workbook.getWorksheet("Companies")!.addRow([
      company.code,company.legal_name,company.trade_name,company.registered_address,company.registered_country_code,
      company.financial_year_start_month,company.currency_code,company.date_format,company.timezone,
    ]);
    const departmentById=new Map(departments.map(item=>[item.id,item]));
    const costCenterById=new Map(costCenters.map(item=>[item.id,item]));
    for(const item of locations)workbook.getWorksheet("Work Locations")!.addRow([
      company.code,item.code,item.name,item.city,item.state,item.country_code,item.timezone,item.address,item.postal_code,
    ]);
    for(const item of departments)workbook.getWorksheet("Departments")!.addRow([
      company.code,item.code,item.name,departmentById.get(item.parent_id??"")?.code??"",item.description,
      costCenterById.get(item.cost_center_id??"")?.code??"",
    ]);
    for(const item of designations){
      const department=departments.find(candidate=>candidate.id===item.department_id);
      workbook.getWorksheet("Designations")!.addRow([
        company.code,item.code,item.name,item.level,department?.code??"",item.is_managerial,
      ]);
    }
    for(const item of costCenters){
      const department=departments.find(candidate=>candidate.id===item.department_id);
      workbook.getWorksheet("Cost Centers")!.addRow([
        company.code,item.code,item.name,department?.code??"",item.description,item.budget_code,item.gl_code,item.status,
      ]);
    }
    const employeeById=new Map(employees.map(item=>[item.id,item]));
    for(const item of employees){
      const department=departments.find(candidate=>candidate.id===item.department_id);
      const designation=designations.find(candidate=>candidate.id===item.designation_id);
      const location=locations.find(candidate=>candidate.id===item.location_id);
      const manager=employeeById.get(item.manager_id??"");
      workbook.getWorksheet("Employees")!.addRow([
        company.code,item.employee_code,item.full_name,item.work_email,item.employment_type,item.status,item.phone,item.hire_date,
        item.job_title,department?.code??"",designation?.code??designation?.name??"",location?.code??"",manager?.employee_code??"",
      ]);
    }
    const bytes=await workbook.xlsx.writeBuffer();
    return {bytes:Buffer.from(bytes),name:`company-${companyCode.toLowerCase()}-setup-existing.xlsx`};
  }

  private async existing(user:CoreUser){
    const listAll=async(master:string)=>{
      const all:Existing[]=[];let page=1,total=1;
      while((page-1)*100<total&&page<=100){
        const result=await this.masters.list(user,master,{page,page_size:100,status:"all",sort:"code",direction:"asc"});
        all.push(...result.items as Existing[]);total=result.total;page++;
      }
      return all;
    };
    const companies=await listAll("companies");
    const companyIdToCode=new Map(companies.map(item=>[item.id,normCode(item.code)]));
    const collect=async<T extends Existing>(fetch:(cursor:string|undefined)=>Promise<{items:T[];next_cursor:string|null}>)=>{
      const all:T[]=[];let cursor:string|undefined;
      do{const page=await fetch(cursor);all.push(...page.items);cursor=page.next_cursor??undefined;}while(cursor&&all.length<5000);
      return all;
    };
    const [departments,designations,locations,employees,costCenters]=await Promise.all([
      collect(cursor=>this.core.departments(user,{limit:100,search:"",include_archived:false,cursor})),
      collect(cursor=>this.core.designations(user,{limit:100,search:"",include_archived:false,cursor})),
      collect(cursor=>this.locations.locations(user,{limit:100,search:"",include_archived:false,cursor})),
      (async()=>{const all:Existing[]=[];let page=1,totalPages=1;while(page<=totalPages&&page<=50){const result=await this.core.employees(user,{limit:100,page,search:"",sort:"name",direction:"asc"});all.push(...result.items as Existing[]);totalPages=result.total_pages??1;page++;}return all;})(),
      listAll("cost-centers"),
    ]);
    for(const item of [...departments,...designations,...locations,...employees,...costCenters]){
      if(item.company_id)item.company_code=companyIdToCode.get(item.company_id)??null;
    }
    return {companies,departments,designations,locations,employees,costCenters,companyIdToCode};
  }

  private async build(body:unknown,fileName:string,user:CoreUser):Promise<SetupWorkbook>{
    const parsed=await parseMultiSheetMasterFile(body,fileName);
    const byName=new Map(parsed.sheets.map(sheet=>[sheet.name,sheet]));
    const requiredSheets=[...Object.keys(sheetFields)] as SetupSheet[];
    const missingSheets=requiredSheets.filter(name=>!byName.has(name));
    const unknownSheets=parsed.sheets.map(sheet=>sheet.name).filter(name=>!["Read Me",...requiredSheets].includes(name));
    if(missingSheets.length)throw new BadRequestException(`Workbook is missing sheets: ${missingSheets.join(", ")}.`);
    if(unknownSheets.length)throw new BadRequestException(`Unsupported sheets: ${unknownSheets.join(", ")}.`);
    const rows={} as SheetPlan;
    for(const name of requiredSheets){
      const sheet=byName.get(name)!;
      const required=name==="Companies"?["code"]
        :name==="Work Locations"?["name","country_code","timezone"]
        :name==="Departments"?["code","name"]
        :name==="Designations"?["name"]
        :name==="Cost Centers"?["company_code","code","name","department_code"]
        :["employee_code","full_name","work_email","employment_type"];
      rows[name]=mapRows(name,sheet,sheetFields[name],required);
    }
    if(!requiredSheets.some(name=>rows[name].length))throw new BadRequestException("Add at least one data row to the workbook.");

    const current=await this.existing(user);
    const companyIds=new Map(current.companies.map(item=>[normCode(item.code),item.id]));
    const companyStatuses=new Map(current.companies.map(item=>[normCode(item.code),item.status??""]));
    for(const row of rows.Companies){
      const code=normCode(cell(row,"code"));
      const duplicate=rows.Companies.find(other=>other!==row&&normCode(cell(other,"code"))===code);
      if(duplicate)row.errors.push(`Company code duplicates row ${duplicate.row}.`);
      if(!code)row.errors.push("Company code is required.");
      const existing=companyIds.get(code);
      if(existing){row.action="matched";row.payload={id:existing,code};}
      else {
        const result=issues(legalEntitySchema,{
          code:cell(row,"code"),legal_name:optional(cell(row,"legal_name"))??null,trade_name:optional(cell(row,"trade_name"))??null,
          registered_address:optional(cell(row,"registered_address"))??null,registered_country_code:optional(cell(row,"registered_country_code"))??null,
          financial_year_start_month:numberValue(cell(row,"financial_year_start_month"))??null,
          currency_code:optional(cell(row,"currency_code"))??null,date_format:optional(cell(row,"date_format"))??null,
          timezone:optional(cell(row,"timezone"))??null,status:"draft",legal_details_confirmed:false,
        });
        row.errors.push(...result.errors);row.payload=result.payload;
        companyIds.set(code,pendingId);companyStatuses.set(code,"draft");
      }
    }
    const companyKey=(code:string)=>normCode(code);
    const resolveCompany=(row:RawRow,required=false)=>{
      const code=cell(row,"company_code");
      if(!code){if(required)row.errors.push("company_code is required.");return null;}
      const id=companyIds.get(companyKey(code));
      if(!id)row.errors.push(`Company code "${code}" was not found in this workbook or workspace.`);
      else if(id===pendingId||companyStatuses.get(companyKey(code))!=="active")
        row.errors.push(`Company "${code}" must be active before importing company-linked records.`);
      return id??null;
    };
    const departmentIds=new Map<string,string>();
    for(const item of current.departments)departmentIds.set(`${normCode(item.company_code)}|${normCode(item.code)}`,item.id);
    const existingCostCenters=new Map(current.costCenters.map(item=>[`${normCode(item.company_code)}|${normCode(item.code)}`,item]));
    const costCenterRowsByKey=new Map(rows["Cost Centers"].map(row=>[
      `${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`,row,
    ]));
    for(const row of rows.Departments){
      const key=`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`;
      if(!departmentIds.has(key))departmentIds.set(key,pendingId);
    }
    for(const row of rows.Departments){
      const company=resolveCompany(row);
      const key=`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`;
      if(!cell(row,"code"))row.errors.push("Department code is required.");
      const duplicated=rows.Departments.some(other=>other!==row&&`${normCode(cell(other,"company_code"))}|${normCode(cell(other,"code"))}`===key);
      if(duplicated)
        row.errors.push("Department code is duplicated in this workbook.");
      const existsInWorkspace=current.departments.find(item=>`${normCode(item.company_code)}|${normCode(item.code)}`===key);
      const costCenterCode=cell(row,"cost_center_code");
      if(existsInWorkspace&&!duplicated){
        if(costCenterCode){
          const currentCostCenter=current.costCenters.find(item=>item.id===existsInWorkspace.cost_center_id);
          if(!currentCostCenter||normCode(currentCostCenter.code)!==normCode(costCenterCode))
            row.errors.push("Existing departments are kept unchanged; assign a different department code or update its cost center separately.");
          else if(currentCostCenter.status!=="active")
            row.errors.push("The department's assigned cost center must be active.");
        }
        row.action="matched";row.payload={id:existsInWorkspace.id};continue;
      }
      const parentCode=cell(row,"parent_department_code");
      const parentId=parentCode?departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(parentCode)}`)??null:null;
      if(parentCode&&!parentId)row.errors.push(`Parent department code "${parentCode}" was not found.`);
      if(costCenterCode){
        const costCenterKey=`${normCode(cell(row,"company_code"))}|${normCode(costCenterCode)}`;
        const existingCostCenter=existingCostCenters.get(costCenterKey);
        const costCenterRow=costCenterRowsByKey.get(costCenterKey);
        if(!existingCostCenter&&!costCenterRow)row.errors.push(`Cost center code "${costCenterCode}" was not found.`);
        if(existingCostCenter)
          row.errors.push("A new department cannot be linked to an existing cost center; use a cost center row for the same department.");
        if(costCenterRow&&normCode(cell(costCenterRow,"department_code"))!==normCode(cell(row,"code")))
          row.errors.push(`Cost center "${costCenterCode}" must reference this department code.`);
        if(costCenterRow&&normalized(cell(costCenterRow,"status")||"draft")!=="active")
          row.errors.push(`Cost center "${costCenterCode}" must have status active before it can be assigned.`);
      }
      const result=issues(departmentCreateSchema,{code:cell(row,"code"),name:cell(row,"name"),company_id:company,
        parent_id:parentId,description:optional(cell(row,"description"))??null});
      row.errors.push(...result.errors);row.payload=result.payload;
    }
    const locationIds=new Map<string,string>();
    for(const item of current.locations){
      const scope=normCode(item.company_code);
      if(item.code)locationIds.set(`${scope}|${normCode(item.code)}`,item.id);
      locationIds.set(`${scope}|NAME:${normalized(item.name)}|${normalized(item.city)}`,item.id);
    }
    for(const row of rows["Work Locations"]){
      const company=resolveCompany(row);
      const code=cell(row,"code");
      const scope=normCode(cell(row,"company_code"));
      const codeKey=code?`${scope}|${normCode(code)}`:null;
      const nameKey=`${scope}|NAME:${normalized(cell(row,"name"))}|${normalized(cell(row,"city"))}`;
      const duplicated=rows["Work Locations"].some(other=>other!==row&&(()=>{
        const otherCode=cell(other,"code");
        const otherScope=normCode(cell(other,"company_code"));
        return (codeKey&&otherCode&&`${otherScope}|${normCode(otherCode)}`===codeKey)
          ||`${otherScope}|NAME:${normalized(cell(other,"name"))}|${normalized(cell(other,"city"))}`===nameKey;
      })());
      if(duplicated)row.errors.push("This work location is duplicated in the workbook.");
      const existingLocation=(codeKey?locationIds.get(codeKey):undefined)??locationIds.get(nameKey);
      if(existingLocation&&!duplicated){
        row.action="matched";row.payload={id:existingLocation};continue;
      }
      if(!existingLocation&&company){if(codeKey)locationIds.set(codeKey,pendingId);locationIds.set(nameKey,pendingId);}
      const result=issues(locationCreateSchema,{company_id:company,name:cell(row,"name"),code:optional(code)??null,
        city:optional(cell(row,"city"))??null,state:optional(cell(row,"state"))??null,country_code:cell(row,"country_code"),
        timezone:cell(row,"timezone"),address:optional(cell(row,"address"))??null,postal_code:optional(cell(row,"postal_code"))??null});
      row.errors.push(...result.errors);row.payload=result.payload;
    }
    const designationIds=new Map<string,string>();
    for(const item of current.designations)designationIds.set(`${normCode(item.company_code)}|${normCode(item.code||item.name)}`,item.id);
    for(const row of rows.Designations){
      const company=resolveCompany(row);
      const departmentCode=cell(row,"department_code");
      const department=departmentCode?departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(departmentCode)}`):null;
      if(departmentCode&&!department)row.errors.push(`Department code "${departmentCode}" was not found.`);
      const key=`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code")||cell(row,"name"))}`;
      const duplicated=rows.Designations.some(other=>other!==row&&`${normCode(cell(other,"company_code"))}|${normCode(cell(other,"code")||cell(other,"name"))}`===key);
      if(duplicated)
        row.errors.push("This designation is duplicated in the workbook.");
      const existingDesignation=designationIds.get(key);
      if(existingDesignation&&!duplicated){row.action="matched";row.payload={id:existingDesignation};continue;}
      if(!existingDesignation&&company)designationIds.set(key,pendingId);
      const managerial=boolValue(cell(row,"is_managerial"));
      if(cell(row,"is_managerial")&&! [true,false].includes(managerial as boolean))row.errors.push("is_managerial must be true or false.");
      const result=issues(designationCreateSchema,{company_id:company,name:cell(row,"name"),code:optional(cell(row,"code"))??null,
        level:optional(cell(row,"level"))??null,department_id:department,is_managerial:managerial??null});
      row.errors.push(...result.errors);row.payload=result.payload;
    }
    for(const row of rows["Cost Centers"]){
      const company=resolveCompany(row,true);
      const departmentCode=cell(row,"department_code");
      const department=departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(departmentCode)}`);
      if(departmentCode&&!department)row.errors.push(`Department code "${departmentCode}" was not found.`);
      const key=`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`;
      const duplicated=rows["Cost Centers"].some(other=>other!==row&&`${normCode(cell(other,"company_code"))}|${normCode(cell(other,"code"))}`===key);
      if(duplicated)
        row.errors.push("This cost center code is duplicated in the workbook.");
      const existingCostCenter=existingCostCenters.get(key);
      if(existingCostCenter&&!duplicated){row.action="matched";row.payload={id:existingCostCenter.id};continue;}
      const result=issues(costCenterSchema,{company_id:company??pendingId,code:cell(row,"code"),name:cell(row,"name"),
        department_id:department??pendingId,description:optional(cell(row,"description"))??null,
        budget_code:optional(cell(row,"budget_code"))??null,gl_code:optional(cell(row,"gl_code"))??null,
        status:optional(cell(row,"status"))??"draft"});
      row.errors.push(...result.errors);row.payload=result.payload;
    }
    const employeeIds=new Map<string,string>();
    for(const item of current.employees)employeeIds.set(normCode(item.employee_code),item.id);
    const existingEmailOwners=new Map(current.employees.map(item=>[normalized(item.work_email),normCode(item.employee_code)]));
    const seenEmails=new Map<string,number>();
    for(const row of rows.Employees){
      const code=normCode(cell(row,"employee_code"));
      if(code&&!employeeIds.has(code))employeeIds.set(code,pendingId);
    }
    for(const row of rows.Employees){
      const company=resolveCompany(row);
      const code=normCode(cell(row,"employee_code"));
      const duplicate=rows.Employees.find(other=>other!==row&&normCode(cell(other,"employee_code"))===code);
      if(duplicate)row.errors.push(`Employee code duplicates row ${duplicate.row}.`);
      const existingEmployee=current.employees.find(item=>normCode(item.employee_code)===code);
      const email=normalized(cell(row,"work_email"));
      const emailOwner=existingEmailOwners.get(email);
      if(email&&emailOwner&&emailOwner!==code)row.errors.push("This work email is already assigned to a different employee.");
      if(seenEmails.has(email))row.errors.push(`This work email duplicates row ${seenEmails.get(email)}.`);
      else if(email)seenEmails.set(email,row.row);
      if(existingEmployee&&!duplicate){
        if(cell(row,"company_code")&&normCode(cell(row,"company_code"))!==normCode(existingEmployee.company_code))
          row.errors.push("This employee code already belongs to a different company; existing records are not reassigned.");
        if(!row.errors.length){row.action="matched";row.payload={id:existingEmployee.id};}
        continue;
      }
      const companyCode=normCode(cell(row,"company_code"));
      const departmentCode=cell(row,"department_code");
      const department=departmentCode?departmentIds.get(`${companyCode}|${normCode(departmentCode)}`):null;
      if(departmentCode&&!department)row.errors.push(`Department code "${departmentCode}" was not found.`);
      const designationCode=cell(row,"designation_code");
      const designation=designationCode?designationIds.get(`${companyCode}|${normCode(designationCode)}`):null;
      if(designationCode&&!designation)row.errors.push(`Designation code "${designationCode}" was not found.`);
      const locationCode=cell(row,"location_code");
      const location=locationCode?locationIds.get(`${companyCode}|${normCode(locationCode)}`):null;
      if(locationCode&&!location)row.errors.push(`Location code "${locationCode}" was not found.`);
      const managerCode=cell(row,"manager_employee_code");
      const manager=managerCode?employeeIds.get(normCode(managerCode)):null;
      if(managerCode&&!manager)row.errors.push(`Manager employee code "${managerCode}" was not found.`);
      if(managerCode&&normCode(managerCode)===code)row.errors.push("An employee cannot report to themselves.");
      if(managerCode){
        const localManager=rows.Employees.find(other=>normCode(cell(other,"employee_code"))===normCode(managerCode));
        const existingManager=current.employees.find(other=>normCode(other.employee_code)===normCode(managerCode));
        if(localManager&&optional(cell(localManager,"status"))&&normalized(cell(localManager,"status"))!=="active")
          row.errors.push("A reporting manager must have active status.");
        if(existingManager&&existingManager.status!=="active")row.errors.push("A reporting manager must be active.");
      }
      const result=issues(employeeCreateSchema,{company_id:company,employee_code:cell(row,"employee_code"),full_name:cell(row,"full_name"),
        work_email:cell(row,"work_email"),employment_type:cell(row,"employment_type"),status:optional(cell(row,"status"))??"active",
        phone:optional(cell(row,"phone"))??null,hire_date:optional(cell(row,"hire_date"))??null,job_title:optional(cell(row,"job_title"))??null,
        nationality:optional(cell(row,"nationality"))??null,current_country_code:optional(cell(row,"current_country_code"))??null,
        department_id:department,designation_id:designation,location_id:location,manager_id:manager});
      row.errors.push(...result.errors);row.payload=result.payload;
    }
    const departmentByKey=new Map(rows.Departments.filter(row=>row.action!=="matched").map(row=>[
      `${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`,row,
    ]));
    const departmentState=new Map<string,number>();
    const visitDepartment=(key:string,stack:string[])=>{
      if(departmentState.get(key)===2)return;
      if(departmentState.get(key)===1){
        for(const cycleKey of [...stack.slice(stack.indexOf(key)),key]){
          const row=departmentByKey.get(cycleKey);if(row)row.errors.push("Department parent links contain a cycle.");
        }
        return;
      }
      departmentState.set(key,1);
      const row=departmentByKey.get(key);
      if(row){
        const parent=cell(row,"parent_department_code");
        const parentKey=`${normCode(cell(row,"company_code"))}|${normCode(parent)}`;
        if(parent&&departmentByKey.has(parentKey))visitDepartment(parentKey,[...stack,key]);
      }
      departmentState.set(key,2);
    };
    for(const key of departmentByKey.keys())visitDepartment(key,[]);
    const employeeByCode=new Map(rows.Employees.filter(row=>row.action!=="matched").map(row=>[normCode(cell(row,"employee_code")),row]));
    const employeeState=new Map<string,number>();
    const visitEmployee=(code:string,stack:string[])=>{
      if(employeeState.get(code)===2)return;
      if(employeeState.get(code)===1){
        for(const cycleCode of [...stack.slice(stack.indexOf(code)),code]){
          const row=employeeByCode.get(cycleCode);if(row)row.errors.push("Reporting manager links contain a cycle.");
        }
        return;
      }
      employeeState.set(code,1);
      const row=employeeByCode.get(code);
      const manager=cell(row!,"manager_employee_code");
      if(manager&&employeeByCode.has(normCode(manager)))visitEmployee(normCode(manager),[...stack,code]);
      employeeState.set(code,2);
    };
    for(const code of employeeByCode.keys())visitEmployee(code,[]);
    const allRows=Object.values(rows).flat();
    for(const row of allRows)if(row.errors.length)row.action="failed";
    return {digest:parsed.digest,plan:rows};
  }

  async preview(body:unknown,fileName:string,user:CoreUser){
    const workbook=await this.build(body,fileName,user);
    return {digest:workbook.digest,valid:Object.values(workbook.plan).flat().every(row=>!row.errors.length),
      sheets:Object.entries(workbook.plan).map(([name,rows])=>({name,total:rows.length,rows:rows.map(row=>({row:row.row,label:row.label,action:row.action,errors:row.errors}))}))};
  }

  async commit(body:unknown,fileName:string,expectedDigest:string|undefined,user:CoreUser,ip:string){
    if(!user.permissionCodes?.includes("hrms.masters.import"))throw new ForbiddenException("Import permission is required.");
    const workbook=await this.build(body,fileName,user);
    if(!expectedDigest||workbook.digest!==expectedDigest)throw new ConflictException("The workbook changed after preview. Preview it again before importing.");
    const rows=Object.values(workbook.plan).flat();
    if(rows.some(row=>row.errors.length))throw new BadRequestException("Review all sheet errors. No records were imported.");
    const result:Record<string,{created:number;matched:number;failed:number;rows:{row:number;label:string;status:"created"|"matched"|"failed";message?:string}[]}>={};
    for(const [sheet,items] of Object.entries(workbook.plan) as [SetupSheet,RawRow[]][]){
      result[sheet]={created:0,matched:0,failed:0,rows:[]};
      for(const item of items)if(item.action==="matched"){
        result[sheet]!.matched++;result[sheet]!.rows.push({row:item.row,label:item.label,status:"matched"});
      }
    }
    const current=await this.existing(user);
    const companyIds=new Map(current.companies.map(item=>[normCode(item.code),item.id]));
    const departmentIds=new Map<string,string>();
    for(const item of current.departments)departmentIds.set(`${normCode(item.company_code)}|${normCode(item.code)}`,item.id);
    const designationIds=new Map<string,string>();
    for(const item of current.designations)designationIds.set(`${normCode(item.company_code)}|${normCode(item.code||item.name)}`,item.id);
    const locationIds=new Map<string,string>();
    for(const item of current.locations)locationIds.set(item.code?`${normCode(item.company_code)}|${normCode(item.code)}`:`${normCode(item.company_code)}|NAME:${normalized(item.name)}|${normalized(item.city)}`,item.id);
    const employeeIds=new Map<string,string>();
    for(const item of current.employees)employeeIds.set(normCode(item.employee_code),item.id);
    const costCenterIds=new Map<string,string>();
    for(const item of current.costCenters)costCenterIds.set(`${normCode(item.company_code)}|${normCode(item.code)}`,item.id);
    const mark=async(sheet:SetupSheet,item:RawRow,action:()=>Promise<{id:string}>)=>{
      try{const created=await action();if(created?.id){result[sheet]!.created++;result[sheet]!.rows.push({row:item.row,label:item.label,status:"created"});return created.id;}
        throw new Error("The record was not returned by the server.");}
      catch(error){result[sheet]!.failed++;result[sheet]!.rows.push({row:item.row,label:item.label,status:"failed",message:error instanceof Error?error.message:"The record could not be created."});return null;}
    };
    const markFailed=(sheet:SetupSheet,item:RawRow,message:string)=>{
      result[sheet]!.failed++;result[sheet]!.rows.push({row:item.row,label:item.label,status:"failed",message});
    };
    for(const row of workbook.plan.Companies){
      const key=normCode(cell(row,"code"));
      if(companyIds.has(key))continue;
      const payload={...(row.payload??{}),status:"draft",legal_details_confirmed:false};
      const id=await mark("Companies",row,()=>this.masters.create(user,"companies",payload) as Promise<{id:string}>);
      if(id)companyIds.set(key,id);
    }
    const workLocations=workbook.plan["Work Locations"];
    for(const row of workLocations){
      if(row.action==="matched")continue;
      const companyId=cell(row,"company_code")?companyIds.get(normCode(cell(row,"company_code")))??null:null;
      if(cell(row,"company_code")&&!companyId){markFailed("Work Locations",row,"The company row could not be created or matched.");continue;}
      const payload={...(row.payload??{}),company_id:companyId};
      const id=await mark("Work Locations",row,()=>this.locations.create(user,payload as never,ip) as Promise<{id:string}>);
      if(id){
        const scope=normCode(cell(row,"company_code"));const code=cell(row,"code");
        if(code)locationIds.set(`${scope}|${normCode(code)}`,id);
        locationIds.set(`${scope}|NAME:${normalized(cell(row,"name"))}|${normalized(cell(row,"city"))}`,id);
      }
    }
    const pendingDepartments=workbook.plan.Departments.filter(row=>row.action!=="matched");
    let remaining=[...pendingDepartments];
    while(remaining.length){
      const ready=remaining.filter(row=>!cell(row,"parent_department_code")||departmentIds.has(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"parent_department_code"))}`));
      if(!ready.length){for(const row of remaining){result.Departments!.failed++;result.Departments!.rows.push({row:row.row,label:row.label,status:"failed",message:"Parent department could not be created."});}break;}
      for(const row of ready){
        const companyId=cell(row,"company_code")?companyIds.get(normCode(cell(row,"company_code")))??null:null;
        const parentId=cell(row,"parent_department_code")?departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"parent_department_code"))}`)??null:null;
        if(cell(row,"company_code")&&!companyId){markFailed("Departments",row,"The company row could not be created or matched.");remaining=remaining.filter(item=>item!==row);continue;}
        const id=await mark("Departments",row,()=>this.core.createDepartment(user,{...(row.payload??{}),company_id:companyId,parent_id:parentId} as never,ip) as Promise<{id:string}>);
        if(id)departmentIds.set(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`,id);
        remaining=remaining.filter(item=>item!==row);
      }
    }
    for(const row of workbook.plan.Designations){
      if(row.action==="matched")continue;
      const companyId=cell(row,"company_code")?companyIds.get(normCode(cell(row,"company_code")))??null:null;
      const departmentId=cell(row,"department_code")?departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"department_code"))}`)??null:null;
      if(cell(row,"company_code")&&!companyId){markFailed("Designations",row,"The company row could not be created or matched.");continue;}
      if(cell(row,"department_code")&&!departmentId){markFailed("Designations",row,"The department row could not be created or matched.");continue;}
      const id=await mark("Designations",row,()=>this.core.createDesignation(user,{...(row.payload??{}),company_id:companyId,department_id:departmentId} as never,ip) as Promise<{id:string}>);
      if(id)designationIds.set(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code")||cell(row,"name"))}`,id);
    }
    for(const row of workbook.plan["Cost Centers"]){
      const key=`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"code"))}`;
      if(row.action==="matched"){
        const existing=current.costCenters.find(item=>`${normCode(item.company_code)}|${normCode(item.code)}`===key);
        if(existing)costCenterIds.set(key,existing.id);
        continue;
      }
      const companyId=companyIds.get(normCode(cell(row,"company_code")));
      const departmentId=departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"department_code"))}`);
      if(!companyId){markFailed("Cost Centers",row,"The company row could not be created or matched.");continue;}
      if(!departmentId){markFailed("Cost Centers",row,"The department row could not be created or matched.");continue;}
      const id=await mark("Cost Centers",row,()=>this.masters.create(user,"cost-centers",{...(row.payload??{}),company_id:companyId,department_id:departmentId}) as Promise<{id:string}>);
      if(id)costCenterIds.set(key,id);
    }
    for(const row of workbook.plan.Departments){
      const costCenterCode=cell(row,"cost_center_code");
      if(!costCenterCode||row.action==="matched")continue;
      const scope=normCode(cell(row,"company_code"));
      const departmentKey=`${scope}|${normCode(cell(row,"code"))}`;
      const costCenterKey=`${scope}|${normCode(costCenterCode)}`;
      const departmentId=departmentIds.get(departmentKey);
      const costCenterId=costCenterIds.get(costCenterKey);
      if(!departmentId||!costCenterId){
        departmentIds.delete(departmentKey);
        markFailed("Departments",row,"The department or active cost center could not be created, so the link was not applied.");
        continue;
      }
      try{
        await this.core.updateDepartment(user,departmentId,{cost_center_id:costCenterId} as never,ip);
      }catch(error){
        departmentIds.delete(departmentKey);
        markFailed("Departments",row,error instanceof Error?`Cost center link failed: ${error.message}`:"Cost center link failed.");
      }
    }
    const pendingEmployees=workbook.plan.Employees.filter(row=>row.action!=="matched");
    let pending=[...pendingEmployees];
    while(pending.length){
      const ready=pending.filter(row=>!cell(row,"manager_employee_code")||employeeIds.has(normCode(cell(row,"manager_employee_code"))));
      if(!ready.length){for(const row of pending){result.Employees!.failed++;result.Employees!.rows.push({row:row.row,label:row.label,status:"failed",message:"Reporting manager could not be created."});}break;}
      for(const row of ready){
        const companyId=cell(row,"company_code")?companyIds.get(normCode(cell(row,"company_code")))??null:null;
        const departmentId=cell(row,"department_code")?departmentIds.get(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"department_code"))}`)??null:null;
        const designationId=cell(row,"designation_code")?designationIds.get(`${normCode(cell(row,"company_code"))}|${normCode(cell(row,"designation_code"))}`)??null:null;
        const locationCode=cell(row,"location_code");
        const locationId=locationCode?locationIds.get(`${normCode(cell(row,"company_code"))}|${normCode(locationCode)}`)??null:null;
        const managerId=cell(row,"manager_employee_code")?employeeIds.get(normCode(cell(row,"manager_employee_code")))??null:null;
        if(cell(row,"company_code")&&!companyId){markFailed("Employees",row,"The company row could not be created or matched.");pending=pending.filter(item=>item!==row);continue;}
        if(cell(row,"department_code")&&!departmentId){markFailed("Employees",row,"The department row could not be created or matched.");pending=pending.filter(item=>item!==row);continue;}
        if(cell(row,"designation_code")&&!designationId){markFailed("Employees",row,"The designation row could not be created or matched.");pending=pending.filter(item=>item!==row);continue;}
        if(locationCode&&!locationId){markFailed("Employees",row,"The work location row could not be created or matched.");pending=pending.filter(item=>item!==row);continue;}
        if(cell(row,"manager_employee_code")&&!managerId){markFailed("Employees",row,"The reporting manager could not be created or matched.");pending=pending.filter(item=>item!==row);continue;}
        const id=await mark("Employees",row,()=>this.core.createEmployee(user,{...(row.payload??{}),company_id:companyId,
          department_id:departmentId,designation_id:designationId,location_id:locationId,manager_id:managerId} as never,ip) as Promise<{id:string}>);
        if(id)employeeIds.set(normCode(cell(row,"employee_code")),id);
        pending=pending.filter(item=>item!==row);
      }
    }
    return {sheets:Object.entries(result).map(([name,value])=>({name,...value})),
      imported:Object.values(result).reduce((sum,value)=>sum+value.created,0),
      matched:Object.values(result).reduce((sum,value)=>sum+value.matched,0),
      failed:Object.values(result).reduce((sum,value)=>sum+value.failed,0)};
  }
}
