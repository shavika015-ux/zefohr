import { MasterPage, type MasterColumn, type MasterConfig, type MasterField } from "../../../components/master-page";

const baseSorts=[
  {value:"code",label:"Code"},
  {value:"name",label:"Name"},
  {value:"status",label:"Status"},
  {value:"updated_at",label:"Last updated"},
];
const columns:MasterColumn[]=[
  {key:"name",label:"Name",sortField:"name"},
  {key:"status",label:"Status",sortField:"status",render:row=><span className={`mp-status ${row.status}`}>{String(row.status).toUpperCase()}</span>},
  {key:"updated_at",label:"Updated",sortField:"updated_at",render:row=>row.updated_at?new Intl.DateTimeFormat("en-IN",{dateStyle:"medium"}).format(new Date(String(row.updated_at))):"—"},
];
const sections=[
  {id:"identity",title:"Master details"},
  {id:"lifecycle",title:"Status and validity"},
];
const identityFields=(label:string):MasterField[]=>[
  {name:"code",label:`${label} code`,type:"text",section:"identity",maxLength:40,upper:true,required:true,hint:"Letters, numbers, . _ / -"},
  {name:"name",label:`${label} name`,type:"text",section:"identity",maxLength:160,required:true},
  {name:"description",label:"Description",type:"textarea",section:"identity",maxLength:2000,wide:true},
  {name:"status",label:"Status",type:"select",section:"lifecycle",options:[
    {value:"draft",label:"Draft"},{value:"active",label:"Active"},{value:"inactive",label:"Inactive (use Deactivate)"},
  ]},
  {name:"effective_from",label:"Effective from",type:"date",section:"lifecycle"},
  {name:"effective_to",label:"Effective to",type:"date",section:"lifecycle"},
];
const seeded=(label:string,entries:number):MasterConfig["seed"]=>({
  label:`Add standard ${label}`,
  actionLabel:"Add standard values",
  description:`Adds the ${entries} reference values supplied for this master. Existing records with the same code or name are matched and retained; user edits are not overwritten.`,
  resultMessage:result=>`${result.created} added, ${result.matched} existing values matched, ${result.skipped} already seeded. Existing records were not overwritten.`,
});
function lookupConfig(key:string,title:string,singular:string,description:string,seedCount?:number):MasterConfig{
  const fields=identityFields(singular);
  if(key==="skills")fields.splice(3,0,{name:"category",label:"Category",type:"text",section:"identity",maxLength:120,hint:"Examples: Cloud, Project Management, Agile, Information Security."});
  return {
    key,title,singular,description,sections,fields,
    sorts:key==="skills"?[{value:"code",label:"Code"},{value:"name",label:"Name"},{value:"category",label:"Category"},...baseSorts.slice(2)]:baseSorts,
    columns:key==="skills"?[
      {key:"name",label:"Skill",sortField:"name"},
      {key:"category",label:"Category",sortField:"category"},
      ...columns.slice(1),
    ]:columns,companyScoped:false,cloneName:true,
    searchPlaceholder:`Search ${singular} code or name`,
    emptyHint:`Add ${title.toLowerCase()} for this tenant, then select active values in employee forms.`,
    seed:seedCount?seeded(title.toLowerCase(),seedCount):undefined,
    cloneNote:"The copy starts as a draft. Review its values before activation.",
  };
}

const configs={
  employeeCategories:lookupConfig("employee-categories","Employee categories","employee category","Employee category values available when assigning an employee.",5),
  educationLevels:lookupConfig("education-levels","Education levels","education level","Education levels for employee qualifications.",8),
  qualifications:lookupConfig("qualifications","Qualifications","qualification","Qualification names used in education history.",18),
  specializations:lookupConfig("specializations","Specializations","specialization","Study and work specializations used in employee profiles.",10),
  institutions:lookupConfig("institutions","Institutions","institution","Manage the institutions your employees may enter. No institution list was supplied, so none are fabricated."),
  skills:lookupConfig("skills","Skills","skill","Skills and certifications used in employee profiles.",6),
  relationships:lookupConfig("relationship-types","Family relationships","relationship type","Relationship choices for family and nominee details.",11),
  separationReasons:lookupConfig("separation-reasons","Separation reasons","separation reason","Reasons available when opening an offboarding case.",11),
  assetTypes:lookupConfig("asset-types","Asset types","asset type","Asset categories for future issue and return records.",10),
};

const employeeTypes=[
  {value:"full_time",label:"Full time"},{value:"part_time",label:"Part time"},
  {value:"contractor",label:"Contractor"},{value:"intern",label:"Intern"},
];
export const documentChecklistConfig:MasterConfig={
  key:"document-checklists",title:"Document checklists",singular:"document checklist",
  description:"Reusable required-document sets by employee category and employment type. This configures the checklist; it does not block onboarding.",
  sections:[
    {id:"identity",title:"Checklist"},
    {id:"assignment",title:"Applies to"},
    {id:"documents",title:"Required document types",note:"Select from active Document Types. A checklist must include at least one type before it can be activated."},
    {id:"lifecycle",title:"Status and validity"},
  ],
  fields:[
    {name:"code",label:"Checklist code",type:"text",section:"identity",maxLength:40,upper:true,required:true},
    {name:"name",label:"Checklist name",type:"text",section:"identity",maxLength:160,required:true},
    {name:"description",label:"Description",type:"textarea",section:"identity",maxLength:2000,wide:true},
    {name:"employee_category_id",label:"Employee category",type:"reference",reference:"employee-categories",section:"assignment",wide:true,hint:"Optional. Leave blank to apply to all categories."},
    {name:"employee_type",label:"Employment type",type:"select",section:"assignment",options:employeeTypes,hint:"Optional. Leave blank to apply to all employment types."},
    {name:"document_type_codes",label:"Document types",type:"document-types",section:"documents",wide:true},
    {name:"status",label:"Status",type:"select",section:"lifecycle",options:[
      {value:"draft",label:"Draft"},{value:"active",label:"Active"},{value:"inactive",label:"Inactive (use Deactivate)"},
    ]},
    {name:"effective_from",label:"Effective from",type:"date",section:"lifecycle"},
    {name:"effective_to",label:"Effective to",type:"date",section:"lifecycle"},
  ],
  sorts:baseSorts,
  columns:[
    {key:"name",label:"Checklist",sortField:"name"},
    {key:"employee_type",label:"Employment type",render:row=>employeeTypes.find(item=>item.value===row.employee_type)?.label??"All"},
    {key:"status",label:"Status",sortField:"status",render:row=><span className={`mp-status ${row.status}`}>{String(row.status).toUpperCase()}</span>},
    {key:"updated_at",label:"Updated",sortField:"updated_at",render:row=>row.updated_at?new Intl.DateTimeFormat("en-IN",{dateStyle:"medium"}).format(new Date(String(row.updated_at))):"—"},
  ],
  companyScoped:false,cloneName:true,searchPlaceholder:"Search checklist code or name",
  emptyHint:"Create a checklist and select the active document types it should contain.",
  cloneNote:"The copy starts as a draft. Review its audience and document types before activation.",
};

export const EmployeeCategoriesPage=()=> <MasterPage config={configs.employeeCategories}/>;
export const EducationLevelsPage=()=> <MasterPage config={configs.educationLevels}/>;
export const QualificationsPage=()=> <MasterPage config={configs.qualifications}/>;
export const SpecializationsPage=()=> <MasterPage config={configs.specializations}/>;
export const InstitutionsPage=()=> <MasterPage config={configs.institutions}/>;
export const SkillsPage=()=> <MasterPage config={configs.skills}/>;
export const RelationshipTypesPage=()=> <MasterPage config={configs.relationships}/>;
export const SeparationReasonsPage=()=> <MasterPage config={configs.separationReasons}/>;
export const AssetTypesPage=()=> <MasterPage config={configs.assetTypes}/>;
export const DocumentChecklistsPage=()=> <MasterPage config={documentChecklistConfig}/>;
