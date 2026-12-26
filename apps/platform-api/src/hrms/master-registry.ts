import { BadRequestException, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { legalEntitySchema } from "./core/legal-entity.schema.js";
import type { PoolClient } from "pg";
import { gradeBandSchema, organisationReferenceSchema } from "./core/organisation-reference.schema.js";
import { organisationCatalogues, type CatalogueItem } from "./core/organisation-reference.catalogue.js";
import { costCenterSchema } from "./core/cost-center.schema.js";
import type { CompanyReference } from "./core/company-reference-links.js";
import { documentTypeSchema } from "./core/document-type.schema.js";
import { employeeLookupSchema, documentChecklistSchema } from "./core/employee-setup-masters.schema.js";

export const masterActions = ["view","create","edit","deactivate","import","export"] as const;
export type MasterAction = typeof masterActions[number];
export const registrationFields = ["cin","pan","tan","gstin","pf_establishment_code","esi_code"] as const;
/** Added by tenant migration 040; absent from rows until it is applied. */
export const companyProfileFields = [
  "website","organization_type","contact_person","contact_number","contact_email",
  "address_line1","address_line2","city","state","postal_code",
] as const;
export const companyFields = [
  "code","legal_name","trade_name",...registrationFields,"registered_address","registered_country_code",
  "financial_year_start_month","currency_code","date_format","timezone","legal_details_confirmed",
  "status","effective_from","effective_to",...companyProfileFields,
] as const;
export type MasterRow = Record<string, unknown> & { id: string; code: string; status: string };
export type MasterDefinition = {
  key: string; table: string; fields: readonly string[]; sensitive: readonly string[];
  search: readonly string[]; sort: Readonly<Record<string,string>>;
  scope: "tenant" | "company";
  requiredFields?: readonly string[];
  conditionalFields?: Readonly<Record<string,string>>;
  dependencies: readonly {table:string; module:string; label:string; reference:string}[];
  draftSeedCodes?: readonly string[];
  catalogue?: readonly CatalogueItem[];
  tenantCatalogue?: readonly Record<string,unknown>[];
  tenantSeedClaims?: "document-types" | "tenant-masters";
  numbers?:readonly string[];
  booleans?:readonly string[];
  supportsLogo?:boolean;
  references?:readonly CompanyReference[];
  cloneFields: readonly string[];
  parse: (input: unknown) => Record<string,unknown>;
};
const companyDefinition: MasterDefinition = Object.freeze({
  key: "companies", table: "core_legal_entities", fields: companyFields, sensitive: registrationFields,
  search: ["code","legal_name","trade_name"],
  sort: { code:"code", legal_name:"legal_name", status:"status", updated_at:"updated_at" },
  scope: "tenant",
  requiredFields: ["code"],
  conditionalFields: {
    legal_name:"Required when status is active.",
    registered_address:"Required when status is active.",
    registered_country_code:"Required when status is active.",
    financial_year_start_month:"Required when status is active.",
    currency_code:"Required when status is active.",
    date_format:"Required when status is active.",
    timezone:"Required when status is active.",
    legal_details_confirmed:"Required when status is active.",
    pan:"Required for an active company registered in India.",
  },
  dependencies: [
    {table:"core_employees",module:"Employees",label:"full_name",reference:"company_id"},
    {table:"core_departments",module:"Departments",label:"name",reference:"company_id"},
    {table:"core_designations",module:"Designations",label:"name",reference:"company_id"},
    {table:"core_locations",module:"Work locations",label:"name",reference:"company_id"},
  ],
  draftSeedCodes: ["PRIMARY_DRAFT","SUBSIDIARY_DRAFT"],
  numbers:["financial_year_start_month"],booleans:["legal_details_confirmed"],supportsLogo:true,
  cloneFields: ["financial_year_start_month","currency_code","date_format","timezone"],
  parse: (input: unknown) => legalEntitySchema.parse(input),
});
const referenceFields=["company_id","code","name","description","status","effective_from","effective_to"] as const;
const referenceTables:Readonly<Record<string,string>>={
  "reporting-types":"core_reporting_types",
  "business-units":"core_business_units","job-families":"core_job_families",grades:"core_grades",bands:"core_bands",
};
const policyNumbers=["level","min_ctc","max_ctc","notice_period_days","probation_months","mediclaim_sum_insured"] as const;
const policyFields=[...policyNumbers,"leave_entitlement_group","travel_class","laptop_eligible"] as const;
const referenceDefinitions=Object.fromEntries(Object.entries(organisationCatalogues).map(([key,catalogue])=>{
  const policies=key==="grades"||key==="bands";
  return [key,Object.freeze({
    key,table:referenceTables[key]!,
    scope:"company",fields:[...referenceFields,...(policies?policyFields:[])],sensitive:[],
    requiredFields:["company_id","code","name"],
    search:["code","name","description"],sort:{code:"code",name:"name",status:"status",updated_at:"updated_at",...(policies?{level:"level"}:{})},
    dependencies:key==="business-units"?[{table:"core_departments",module:"Departments",label:"name",reference:"business_unit_id"}]:
      key==="reporting-types"?[{table:"core_employee_reporting_relationships",module:"Typed reporting relationships",label:"employee_id",reference:"reporting_type_id"}]:[],
    catalogue,numbers:policies?policyNumbers:[],booleans:policies?["laptop_eligible"]:[],
    cloneFields:["company_id","description","effective_from","effective_to",...(policies?policyFields:[])],
    parse:(input:unknown)=>(policies?gradeBandSchema:organisationReferenceSchema).parse(input),
  } satisfies MasterDefinition)];
}));
// Added dependencies are checked only when their additive tables exist.
const costCenterDefinition:MasterDefinition={
  key:"cost-centers",table:"core_cost_centers",scope:"company",
  fields:[...referenceFields,"department_id","owner_id","budget_code","gl_code"],sensitive:[],
  requiredFields:["company_id","code","name","department_id"],
  search:["code","name","description","budget_code","gl_code"],
  sort:{code:"code",name:"name",status:"status",updated_at:"updated_at"},
  dependencies:[{table:"core_departments",module:"Department default cost centers",label:"name",reference:"cost_center_id"}],
  references:[
    {field:"department_id",resource:"departments",label:"department"},
    {field:"owner_id",resource:"employees",label:"owner"},
  ],
  cloneFields:["company_id","department_id","owner_id","description","budget_code","gl_code","effective_from","effective_to"],
  parse:(input:unknown)=>costCenterSchema.parse(input),
};
const documentTypeCatalogue:readonly Record<string,unknown>[]=[
  "AADHAAR|Aadhaar","PAN|PAN","PASSPORT|Passport","DRIVING_LICENCE|Driving Licence",
  "VOTER_ID|Voter ID","UAN|UAN","BANK_PASSBOOK|Bank Passbook","CANCELLED_CHEQUE|Cancelled Cheque",
  "DEGREE_CERTIFICATE|Degree Certificate","EXPERIENCE_LETTER|Experience Letter",
  "INCREMENT_LETTER|Increment Letter","RELIEVING_LETTER|Relieving Letter",
  "OFFER_LETTER|Offer Letter","ADDRESS_PROOF|Address Proof",
  "PHOTO|Photo","POLICE_VERIFICATION|Police Verification","FORM_16|Form 16","MEDICAL_FITNESS|Medical Fitness",
].map((entry)=> {
  const [code,name]=entry.split("|");
  return {
    code,name,description:null,mandatory:false,expiry_applicable:false,
    applicable_employee_types:"",max_size_mb:10,allowed_formats:"pdf,jpg,jpeg,png",
    status:"active",effective_from:null,effective_to:null,
  };
});
const documentTypeDefinition:MasterDefinition={
  key:"document-types",table:"core_document_types",scope:"tenant",
  fields:["code","name","description","mandatory","expiry_applicable","applicable_employee_types",
    "max_size_mb","allowed_formats","status","effective_from","effective_to"],
  requiredFields:["code","name"],
  sensitive:[],search:["code","name","description"],
  sort:{code:"code",name:"name",status:"status",updated_at:"updated_at"},
  dependencies:[{
    table:"core_employee_documents",module:"Employee documents",label:"file_name",reference:"document_type_id",
  }],
  tenantCatalogue:documentTypeCatalogue,tenantSeedClaims:"document-types",numbers:["max_size_mb"],booleans:["mandatory","expiry_applicable"],
  cloneFields:["description","mandatory","expiry_applicable","applicable_employee_types","max_size_mb",
    "allowed_formats","effective_from","effective_to"],
  parse:(input:unknown)=>documentTypeSchema.parse(input),
};
const lookupDefinitions:Readonly<Record<string,MasterDefinition>>=Object.freeze(Object.fromEntries([
  {
    key:"employee-categories",table:"core_employee_categories",title:"Employee categories",
    catalogue:[
      ["GENERAL","General"],["OBC","OBC"],["SC","SC"],["ST","ST"],["EWS","EWS"],
    ],
  },
  {
    key:"education-levels",table:"core_education_levels",title:"Education levels",
    catalogue:[
      ["10TH","10th"],["12TH","12th"],["DIPLOMA","Diploma"],["ITI","ITI"],
      ["GRADUATE","Graduate"],["POST_GRADUATE","Post Graduate"],["DOCTORATE","Doctorate"],["PROFESSIONAL","Professional"],
    ],
  },
  {
    key:"qualifications",table:"core_qualifications",title:"Qualifications",
    catalogue:[
      ["BTECH","B.Tech"],["BE","B.E."],["BSC","B.Sc"],["BCOM","B.Com"],["BBA","BBA"],["BCA","BCA"],
      ["BA","BA"],["MBA","MBA"],["MTECH","M.Tech"],["MCA","MCA"],["MSC","M.Sc"],["MCOM","M.Com"],
      ["CA","CA"],["CS","CS"],["ICWA","ICWA"],["LLB","LLB"],["LLM","LLM"],["PHD","PhD"],
    ],
  },
  {
    key:"specializations",table:"core_specializations",title:"Specializations",
    catalogue:[
      ["COMPUTER_SCIENCE","Computer Science"],["ELECTRONICS","Electronics"],["MECHANICAL","Mechanical"],
      ["CIVIL","Civil"],["FINANCE","Finance"],["HR","HR"],["MARKETING","Marketing"],
      ["OPERATIONS","Operations"],["IT","IT"],["DATA_SCIENCE","Data Science"],
    ],
  },
  {key:"institutions",table:"core_institutions",title:"Institutions",catalogue:[]},
  {
    key:"skills",table:"core_skills",title:"Skills",
    catalogue:[
      ["AWS","AWS","Cloud"],["AZURE","Azure","Cloud"],["GCP","GCP","Cloud"],
      ["PMP","PMP","Project Management"],["SCRUM_MASTER","Scrum Master","Agile"],
      ["CISSP","CISSP","Information Security"],
    ],
  },
  {
    key:"relationship-types",table:"core_employee_relationship_types",title:"Family relationships",
    catalogue:[
      ["FATHER","Father"],["MOTHER","Mother"],["SPOUSE","Spouse"],["SON","Son"],["DAUGHTER","Daughter"],
      ["BROTHER","Brother"],["SISTER","Sister"],["FATHER_IN_LAW","Father-in-law"],
      ["MOTHER_IN_LAW","Mother-in-law"],["DOMESTIC_PARTNER","Domestic Partner"],["GUARDIAN","Guardian"],
    ],
  },
  {
    key:"separation-reasons",table:"core_separation_reasons",title:"Separation reasons",
    catalogue:[
      ["BETTER_OPPORTUNITY","Better opportunity"],["HIGHER_STUDIES","Higher studies"],["HEALTH","Health"],
      ["RELOCATION","Relocation"],["COMPENSATION","Compensation"],["MANAGER","Manager"],
      ["CAREER_CHANGE","Career change"],["PERSONAL","Personal"],["RETIREMENT","Retirement"],
      ["TERMINATION","Termination"],["ABSCONDING","Absconding"],
    ],
  },
  {
    key:"asset-types",table:"core_asset_types",title:"Asset types",
    catalogue:[
      ["LAPTOP","Laptop"],["DESKTOP","Desktop"],["MOBILE","Mobile"],["SIM","SIM"],
      ["ID_CARD","ID Card"],["ACCESS_CARD","Access Card"],["HEADSET","Headset"],
      ["MONITOR","Monitor"],["VEHICLE","Vehicle"],["LOCKER","Locker"],
    ],
  },
].map(({key,table,title,catalogue})=>{
  const tenantCatalogue=catalogue.map((item)=>{
    const [code,name,category]=item;
    return {code,name,category:category??null,description:null,status:"active",effective_from:null,effective_to:null};
  });
  return [key,Object.freeze({
    key,table,scope:"tenant",fields:["code","name","description","category","status","effective_from","effective_to"],
    requiredFields:["code","name"],
    sensitive:[],search:["code","name","description","category"],
    sort:{code:"code",name:"name",category:"category",status:"status",updated_at:"updated_at"},
    dependencies:key==="employee-categories"?[
      {table:"core_employees",module:"Employees",label:"full_name",reference:"employee_category_id"},
      {table:"core_document_checklist_templates",module:"Document checklists",label:"name",reference:"employee_category_id"},
    ]:key==="separation-reasons"?[
      {table:"core_offboarding_cases",module:"Offboarding cases",label:"employee_id",reference:"separation_reason_id"},
    ]:[],
    ...(key==="institutions"?{}:{tenantCatalogue,tenantSeedClaims:"tenant-masters" as const}),
    cloneFields:["description","category","effective_from","effective_to"],
    parse:(input:unknown)=>employeeLookupSchema.parse(input),
  } satisfies MasterDefinition)];
})));
const documentChecklistDefinition:MasterDefinition={
  key:"document-checklists",table:"core_document_checklist_templates",scope:"tenant",
  fields:["code","name","description","employee_category_id","employee_type","document_type_codes","status","effective_from","effective_to"],
  requiredFields:["code","name"],
  conditionalFields:{document_type_codes:"Required when status is active; enter document type codes separated by commas."},
  sensitive:[],search:["code","name","description"],sort:{code:"code",name:"name",status:"status",updated_at:"updated_at"},
  dependencies:[],
  cloneFields:["description","employee_category_id","employee_type","document_type_codes","effective_from","effective_to"],
  parse:(input:unknown)=>documentChecklistSchema.parse(input),
};
const companyWithReferences:MasterDefinition={...companyDefinition,dependencies:[
  ...companyDefinition.dependencies,
  ...Object.values(referenceDefinitions).map(definition=>({
    table:definition.table,module:definition.key,label:"name",reference:"company_id",
  })),
  {table:"core_cost_centers",module:"Cost centers",label:"name",reference:"company_id"},
  {table:"core_employee_reporting_relationships",module:"Typed reporting relationships",label:"id",reference:"company_id"},
]};
const registry: Readonly<Record<string, MasterDefinition>> = Object.freeze({
  companies:companyWithReferences,...referenceDefinitions,"cost-centers":costCenterDefinition,
  ...lookupDefinitions,"document-types":documentTypeDefinition,"document-checklists":documentChecklistDefinition,
});
export function masterDefinition(key: string) {
  if (!Object.hasOwn(registry,key)) throw new NotFoundException("This master is not registered.");
  return registry[key]!;
}
const masterFieldLabels:Readonly<Record<string,string>>={
  company_id:"Company ID",code:"Code",name:"Name",legal_name:"Legal name",trade_name:"Trade name",
  registered_address:"Registered address",registered_country_code:"Country code",
  financial_year_start_month:"Financial year start month",currency_code:"Currency code",date_format:"Date format",
  timezone:"Time zone",legal_details_confirmed:"Legal details confirmed",cin:"CIN",pan:"PAN",tan:"TAN",gstin:"GSTIN",
  pf_establishment_code:"PF establishment code",esi_code:"ESI code",effective_from:"Effective from",effective_to:"Effective to",
  min_ctc:"Minimum CTC",max_ctc:"Maximum CTC",notice_period_days:"Notice period (days)",
  probation_months:"Probation (months)",leave_entitlement_group:"Leave entitlement group",travel_class:"Travel class",
  laptop_eligible:"Laptop eligible",mediclaim_sum_insured:"Mediclaim sum insured",department_id:"Department ID",
  owner_id:"Owner employee ID",budget_code:"Budget code",gl_code:"GL code",mandatory:"Mandatory",
  expiry_applicable:"Expiry applicable",applicable_employee_types:"Applicable employee types",max_size_mb:"Maximum file size (MB)",
  allowed_formats:"Allowed file formats",description:"Description",category:"Category",
  employee_category_id:"Employee category ID",employee_type:"Employee type",document_type_codes:"Document type codes",
  status:"Status",website:"Website",organization_type:"Type of organization",contact_person:"Contact person",
  contact_number:"Contact number",contact_email:"Contact email",address_line1:"Address line 1",
  address_line2:"Address line 2",city:"City",state:"State",postal_code:"ZIP / PIN code",
};
export type MasterFieldGuideItem={field:string;label:string;requirement:"Required"|"Optional"|"Conditional";notes:string};
export function masterFieldGuide(definition:MasterDefinition):MasterFieldGuideItem[]{
  return definition.fields.map((field)=>{
    const conditional=definition.conditionalFields?.[field];
    let notes=conditional??"Leave blank if not applicable; the master default is used when available.";
    if(field==="company_id")notes="Select a company in the import dialog; blank cells use that company. Rows cannot cross company boundaries.";
    else if(field==="code")notes="Unique record code. Letters, numbers, dot, underscore, slash, or hyphen.";
    else if(field==="status")notes=definition.key==="document-types"?"Allowed: draft, active, inactive. Defaults to active.":"Allowed: draft, active, inactive. Defaults to draft.";
    else if(["effective_from","effective_to"].includes(field))notes="Optional date in YYYY-MM-DD format.";
    else if(["mandatory","expiry_applicable","legal_details_confirmed","laptop_eligible"].includes(field))notes="Use true or false.";
    else if(["department_id","owner_id","employee_category_id"].includes(field))notes="Use the matching record ID from this workspace (UUID); leave blank if optional.";
    else if(field==="document_type_codes")notes="Comma-separated document type codes; active checklists need at least one.";
    else if(field==="applicable_employee_types")notes="Comma-separated values: full_time, part_time, contractor, intern. Blank applies to all.";
    else if(field==="allowed_formats")notes="Comma-separated values: pdf, jpg, jpeg, png.";
    else if(field==="date_format")notes="Allowed: DD/MM/YYYY, MM/DD/YYYY, YYYY-MM-DD, DD-MMM-YYYY.";
    else if(field==="timezone")notes="Use an IANA time-zone name, such as Asia/Kolkata.";
    else if(field==="financial_year_start_month")notes="Whole number from 1 to 12.";
    else if(field==="registered_country_code")notes="Two-letter ISO country code, such as IN.";
    else if(field==="currency_code")notes="Three-letter ISO currency code, such as INR.";
    else if(field==="max_size_mb")notes="Whole number from 1 to 10; blank defaults to 10 MB.";
    else if(field==="document_type_codes"&&definition.key==="document-checklists")notes="Comma-separated document type codes; required for active checklists.";
    else if(field==="pan")notes="Required when activating a company registered in India.";
    if(conditional&&notes!==conditional)notes=`${notes} ${conditional}`;
    return {
      field,label:masterFieldLabels[field]??field.replaceAll("_"," ").replace(/\b\w/g,(letter)=>letter.toUpperCase()),
      requirement:conditional?"Conditional":definition.requiredFields?.includes(field)?"Required":"Optional",
      notes,
    };
  });
}
export const masterQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(100).default(""),
  status: z.enum(["all","draft","active","inactive"]).default("all"),
  sort: z.string().max(40).default("code"),
  direction: z.enum(["asc","desc"]).default("asc"),
  company_id: z.string().uuid().optional(),
});
export type MasterQuery = z.infer<typeof masterQuerySchema>;
export function queryFor(definition: MasterDefinition, input: unknown): MasterQuery {
  const query=masterQuerySchema.strict().parse(input);
  if (!Object.hasOwn(definition.sort,query.sort) || (query.company_id && definition.scope!=="company"))
    throw new BadRequestException("Choose a supported sort and company filter.");
  return query;
}
export function cleanInput(definition: MasterDefinition, body: unknown, previous?: MasterRow) {
  if (!body || typeof body!=="object" || Array.isArray(body)) throw new BadRequestException("Provide master fields.");
  const input=body as Record<string,unknown>;
  if (Object.keys(input).some(key=>!definition.fields.includes(key))) throw new BadRequestException("Unsupported master field.");
  if (!Object.keys(input).length) throw new BadRequestException("Provide at least one field.");
  const merged: Record<string,unknown>={};
  for (const key of definition.fields) {
    const value=Object.hasOwn(input,key) ? input[key] : previous?.[key];
    if (value!==undefined) merged[key]=value instanceof Date ? value.toISOString().slice(0,10) : value==="" && key!=="code" ? null : value;
  }
  return definition.parse(merged);
}
export function safeMaster(definition: MasterDefinition, row: MasterRow) {
  const result: Record<string,unknown>={ id:row.id };
  for(const field of [...definition.fields,"created_at","updated_at","is_active"]) {
    // Lets the client tell "not stored yet" (key absent) from "blank" (null).
    if((companyProfileFields as readonly string[]).includes(field)&&!(field in row))continue;
    if(!definition.sensitive.includes(field)) result[field]=
      ["effective_from","effective_to"].includes(field)&&row[field] instanceof Date
        ? (row[field] as Date).toISOString().slice(0,10) : row[field]??null;
  }
  result.has_logo=Boolean(row.logo_object_key);
  result.registration_present=Object.fromEntries(definition.sensitive.map(field=>[field,Boolean(row[field])]));
  return result;
}
export function auditSnapshot(definition: MasterDefinition, row?: MasterRow) {
  if(!row)return null;
  const snapshot=safeMaster(definition,row);
  // Office address and legal registration values are never copied to audit.
  delete snapshot.registered_address;
  for(const field of ["contact_person","contact_number","contact_email","address_line1","address_line2","city","state","postal_code"])
    delete snapshot[field];
  return snapshot;
}
/** For future company-owned new masters; deliberately not wired into old forms. */
export async function requireUsableCompany(client: PoolClient, tenantId: string, companyId: string) {
  const company=await client.query(
    `SELECT id FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
      AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
      AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
    [tenantId,companyId],
  );
  if(!company.rowCount)throw new BadRequestException("Choose an active company valid on today's date.");
}
