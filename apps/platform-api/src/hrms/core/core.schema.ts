import { z } from "zod";
import { masterValidityFields, validateMasterValidity } from "../master-validity.js";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/);
const uuid = z.string().uuid();
const employmentType = z.enum(["full_time", "part_time", "contractor", "intern"]);

export const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(512).optional(),
  search: z.string().trim().max(100).optional(),
  status: z.enum(["active", "on_leave", "terminated"]).optional(),
  department_id: uuid.optional(),
}).strict();

export const masterListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(512).optional(),
  search: z.string().trim().max(100).optional(),
  include_archived: z.enum(["true", "false"]).optional().transform((value) => value === "true"),
}).strict();

export const employeeListSchema = listSchema.extend({
  employment_type: employmentType.optional(),
  location_id: uuid.optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  sort: z.enum(["name", "department", "role", "employment_type", "status"]).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
}).strict();

export const departmentListSchema=masterListSchema.extend({
  company_id:z.union([uuid,z.literal("unassigned")]).optional(),
});
export const departmentHierarchySchema=z.object({
  include_archived:z.enum(["true","false"]).optional().transform(value=>value==="true"),
  company_id:z.union([uuid,z.literal("unassigned")]).optional(),
}).strict();
export const departmentOptionsSchema=z.object({
  kind:z.enum(["departments","employees","business-units","cost-centers","employee-categories","skills"]),
  company_id:uuid.optional(),
  search:z.string().trim().max(100).optional(),
  cursor:z.string().max(512).optional(),
  limit:z.coerce.number().int().min(1).max(100).default(100),
}).strict();
export const designationListSchema=masterListSchema.extend({
  company_id:z.union([uuid,z.literal("unassigned")]).optional(),
}).strict();
export const locationListSchema=masterListSchema.extend({
  company_id:z.union([uuid,z.literal("unassigned")]).optional(),
}).strict();
export const locationCataloguePreviewSchema=z.object({company_id:uuid}).strict();
export const locationCatalogueCommitSchema=z.object({
  company_id:uuid,
  digest:z.string().regex(/^[a-f0-9]{64}$/i),
}).strict();
export const reportingRelationshipListSchema=z.object({
  company_id:uuid,
  include_archived:z.enum(["true","false"]).optional().transform(value=>value==="true"),
}).strict();
export const reportingRelationshipOptionsSchema=z.object({
  company_id:uuid,
  search:z.string().trim().max(100).optional(),
  cursor:z.string().max(512).optional(),
  limit:z.coerce.number().int().min(1).max(100).default(100),
}).strict();
const reportingRelationshipFields={
  company_id:uuid,
  employee_id:uuid,
  manager_employee_id:uuid,
  reporting_type_id:uuid,
  effective_from:z.string().date(),
  effective_to:z.string().date().nullable().optional(),
};
export const reportingRelationshipCreateSchema=z.object(reportingRelationshipFields).strict().superRefine((value,context)=>{
  if(value.employee_id===value.manager_employee_id)
    context.addIssue({code:"custom",path:["manager_employee_id"],message:"An employee cannot report to themselves."});
  if(value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",path:["effective_to"],message:"End date must not precede start date."});
});
export const reportingRelationshipUpdateSchema=z.object({
  employee_id:uuid,
  manager_employee_id:uuid,
  reporting_type_id:uuid,
  effective_from:z.string().date(),
  effective_to:z.string().date().nullable(),
  archived:z.boolean(),
}).partial().strict().superRefine((value,context)=>{
  if(value.employee_id&&value.manager_employee_id&&value.employee_id===value.manager_employee_id)
    context.addIssue({code:"custom",path:["manager_employee_id"],message:"An employee cannot report to themselves."});
  if(value.effective_from&&value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",path:["effective_to"],message:"End date must not precede start date."});
}).refine(value=>Object.keys(value).length>0,"Provide at least one field to update.");
export const designationReferenceOptionsSchema=z.object({
  kind:z.enum(["departments","designations","grades","bands","job-families"]),
  company_id:uuid,
  search:z.string().trim().max(100).optional(),
  cursor:z.string().max(512).optional(),
  limit:z.coerce.number().int().min(1).max(100).default(100),
}).strict();
export const designationCataloguePreviewSchema=z.object({
  company_id:uuid,
  selected_codes:z.array(z.string().trim().min(1).max(120)).max(1000).optional(),
}).strict();
export const designationCatalogueCommitSchema=z.object({
  company_id:uuid,
  digest:z.string().regex(/^[a-f0-9]{64}$/i),
  selected_codes:z.array(z.string().trim().min(1).max(120)).min(1).max(1000),
}).strict();
export const designationCatalogueEntryCreateSchema=z.object({
  company_id:uuid,
  group:z.string().trim().min(1).max(80),
  code:code.transform(value=>value.toUpperCase()),
  name:z.string().trim().min(1).max(120),
}).strict();
const departmentFields = {
  name: z.string().trim().min(1).max(120),
  code,
  parent_id: uuid.nullable().optional(),
  company_id:uuid.nullable().optional(),
  department_head_id:uuid.nullable().optional(),
  business_unit_id:uuid.nullable().optional(),
  cost_center_id:uuid.nullable().optional(),
  description:optionalText(2000),
  ...masterValidityFields,
};
export const departmentCreateSchema = z.object(departmentFields).strict().superRefine((value,context)=>{
  if(value.effective_from&&value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",path:["effective_to"],message:"End date must not precede start date."});
});

const {company_id:_companyId, ...departmentUpdateFields}=departmentFields;
export const departmentUpdateSchema = z.object(departmentUpdateFields).extend({
  archived: z.boolean().optional(),
}).partial().strict().superRefine((value,context)=>{
  if(value.effective_from&&value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",path:["effective_to"],message:"End date must not precede start date."});
}).refine(
  (value) => Object.keys(value).length > 0,
  "Provide at least one field to update.",
);

const designationFields = {
  name: z.string().trim().min(1).max(120),
  level: optionalText(80),
  code:code.transform((value)=>value.toUpperCase()).nullable().optional(),
  grade_id:uuid.nullable().optional(),
  band_id:uuid.nullable().optional(),
  job_family_id:uuid.nullable().optional(),
  department_id:uuid.nullable().optional(),
  reporting_designation_id:uuid.nullable().optional(),
  is_managerial:z.boolean().nullable().optional(),
};
export const designationCreateSchema = z.object({
  ...designationFields,
  company_id:uuid.nullable().optional(),
}).strict();

export const designationUpdateSchema = z.object({
  ...designationFields,
  archived: z.boolean().optional(),
}).partial().strict().refine(
  (value) => Object.keys(value).length > 0,
  "Provide at least one field to update.",
);

const locationTimezone = z.string().trim().min(1).max(80).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Choose a valid time zone.");

const locationFields={
  name: z.string().trim().min(1).max(120),
  city: optionalText(120),
  state: optionalText(120),
  minimum_wage_zone: optionalText(120),
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  timezone: locationTimezone.default("Asia/Kolkata"),
  company_id:uuid.nullable().optional(),
  code:code.transform(value=>value.toUpperCase()).nullable().optional(),
  address:optionalText(500),
  postal_code:optionalText(20),
  gst_state_code:z.string().trim().regex(/^[0-9]{2}$/).nullable().optional(),
  professional_tax_applicable:z.boolean().nullable().optional(),
  is_head_office:z.boolean().optional(),
  latitude:z.number().min(-90).max(90).nullable().optional(),
  longitude:z.number().min(-180).max(180).nullable().optional(),
  contact_name:optionalText(160),
  contact_email:z.string().trim().email().max(254).nullable().optional(),
  contact_phone:optionalText(40),
};

const locationCoordinatePair=(value:{latitude?:number|null;longitude?:number|null},context:z.RefinementCtx)=>{
  if((value.latitude==null)!==(value.longitude==null))
    context.addIssue({code:"custom",path:["latitude"],message:"Provide both coordinates or leave both blank."});
};
export const locationCreateSchema = z.object(locationFields).strict().superRefine(locationCoordinatePair);

export const locationUpdateSchema = z.object(locationFields).omit({company_id:true}).extend({
  archived: z.boolean().optional(),
}).partial().strict().refine(
  (value) => Object.keys(value).length > 0,
  "Provide at least one field to update.",
).superRefine(locationCoordinatePair);

const employeeStatus = z.enum(["active", "on_leave", "terminated"]);
const gender = z.enum(["male", "female", "transgender", "non_binary", "prefer_not_to_say"]);
const maritalStatus = z.enum(["single", "married", "divorced", "widowed", "prefer_not_to_say"]);
const panIdentifier = z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/).nullable().optional();
const aadhaarIdentifier = z.string().trim().regex(/^[0-9]{12}$/).nullable().optional();
const employeeFields = {
  company_id: uuid.nullable().optional(),
  employee_code: code,
  full_name: z.string().trim().min(1).max(160),
  title: optionalText(30),
  middle_name: optionalText(80),
  last_name: optionalText(80),
  work_email: z.string().trim().email().max(254).nullable().optional(),
  company_email: z.string().trim().email().max(254).nullable().optional(),
  phone: optionalText(40),
  employment_type: employmentType,
  status: employeeStatus.default("active"),
  hire_date: z.string().date().nullable().optional(),
  job_title: optionalText(120),
  department_id: uuid.nullable().optional(),
  designation_id: uuid.nullable().optional(),
  employee_category_id: uuid.nullable().optional(),
  /** A skill from the minimum-wage skill list: its ID, or its code or name in imports. */
  skill_option_id: optionalText(160),
  location_id: uuid.nullable().optional(),
  manager_id: uuid.nullable().optional(),
  confirmation_date: z.string().date().nullable().optional(),
  date_of_birth: z.string().date().nullable().optional(),
  gender: gender.nullable().optional(),
  marital_status: maritalStatus.nullable().optional(),
  religion: optionalText(80),
  marriage_date: z.string().date().nullable().optional(),
  nationality: optionalText(80),
  country_of_birth: optionalText(120),
  state_of_birth: optionalText(120),
  city_of_birth: optionalText(120),
  blood_group: z.enum(["A+","A-","B+","B-","AB+","AB-","O+","O-"]).nullable().optional(),
  identification_mark: optionalText(160),
  extra_activity: optionalText(500),
  personal_email: z.string().trim().email().max(254).nullable().optional(),
  current_address: optionalText(500),
  current_city: optionalText(120),
  current_state: optionalText(120),
  current_postal_code: optionalText(20),
  current_country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(),
  permanent_address: optionalText(500),
  permanent_city: optionalText(120),
  permanent_state: optionalText(120),
  permanent_postal_code: optionalText(20),
  permanent_country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(),
  permanent_same_as_current: z.boolean().optional(),
  emergency_contact_name: optionalText(160),
  emergency_contact_phone: optionalText(40),
  emergency_contact_relationship: optionalText(80),
  pay_group_id: uuid.nullable().optional(),
  tax_location_id: uuid.nullable().optional(),
  pan: panIdentifier,
  aadhaar: aadhaarIdentifier,
};

function validateEmployeeDates(
  value: { hire_date?: string | null; confirmation_date?: string | null; date_of_birth?: string | null; marriage_date?: string | null },
  context: z.RefinementCtx,
) {
  if (value.hire_date && value.confirmation_date && value.confirmation_date < value.hire_date) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["confirmation_date"],
      message: "Confirmation date cannot be before the joining date.",
    });
  }
  if (value.date_of_birth && value.date_of_birth > new Date().toISOString().slice(0, 10)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["date_of_birth"],
      message: "Date of birth cannot be in the future.",
    });
  }
  if (value.marriage_date && value.marriage_date > new Date().toISOString().slice(0, 10)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["marriage_date"],
      message: "Marriage date cannot be in the future.",
    });
  }
}

export const employeeCreateSchema = z.object({
  ...employeeFields,
  work_email: z.string().trim().email().max(254),
}).strict().superRefine(validateEmployeeDates);
export const employeeUpdateSchema = z.object({
  company_id: employeeFields.company_id,
  employee_code: employeeFields.employee_code.optional(),
  full_name: employeeFields.full_name.optional(),
  work_email: employeeFields.work_email,
  title: employeeFields.title,
  middle_name: employeeFields.middle_name,
  last_name: employeeFields.last_name,
  company_email: employeeFields.company_email,
  phone: employeeFields.phone,
  employment_type: employeeFields.employment_type.optional(),
  status: employeeFields.status.optional(),
  hire_date: employeeFields.hire_date,
  job_title: employeeFields.job_title,
  department_id: employeeFields.department_id,
  designation_id: employeeFields.designation_id,
  employee_category_id: employeeFields.employee_category_id,
  skill_option_id: employeeFields.skill_option_id,
  location_id: employeeFields.location_id,
  manager_id: employeeFields.manager_id,
  confirmation_date: employeeFields.confirmation_date,
  date_of_birth: employeeFields.date_of_birth,
  gender: employeeFields.gender,
  marital_status: employeeFields.marital_status,
  religion: employeeFields.religion,
  marriage_date: employeeFields.marriage_date,
  nationality: employeeFields.nationality,
  country_of_birth: employeeFields.country_of_birth,
  state_of_birth: employeeFields.state_of_birth,
  city_of_birth: employeeFields.city_of_birth,
  blood_group: employeeFields.blood_group,
  identification_mark: employeeFields.identification_mark,
  extra_activity: employeeFields.extra_activity,
  personal_email: employeeFields.personal_email,
  current_address: employeeFields.current_address,
  current_city: employeeFields.current_city,
  current_state: employeeFields.current_state,
  current_postal_code: employeeFields.current_postal_code,
  current_country_code: employeeFields.current_country_code,
  permanent_address: employeeFields.permanent_address,
  permanent_city: employeeFields.permanent_city,
  permanent_state: employeeFields.permanent_state,
  permanent_postal_code: employeeFields.permanent_postal_code,
  permanent_country_code: employeeFields.permanent_country_code,
  permanent_same_as_current: employeeFields.permanent_same_as_current,
  emergency_contact_name: employeeFields.emergency_contact_name,
  emergency_contact_phone: employeeFields.emergency_contact_phone,
  emergency_contact_relationship: employeeFields.emergency_contact_relationship,
  pay_group_id: employeeFields.pay_group_id,
  tax_location_id: employeeFields.tax_location_id,
  pan: employeeFields.pan,
  aadhaar: employeeFields.aadhaar,
}).strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.")
  .superRefine(validateEmployeeDates);

export const employeeHistoryCreateSchema = z.object({
  change_type: z.enum(["promotion", "transfer", "status_change", "manager_change", "other"]),
  effective_date: z.string().date(),
  details: z.string().trim().min(1).max(2000),
}).strict();

const onboardingStatus = z.enum(["not_started", "in_progress", "completed"]);
export const onboardingTaskListSchema = z.object({
  employee_id: uuid.optional(),
}).strict();
export const onboardingTaskCreateSchema = z.object({
  employee_id: uuid,
  title: z.string().trim().min(1).max(160),
  description: optionalText(1500),
  due_date: z.string().date().nullable().optional(),
}).strict();
export const onboardingTaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: optionalText(1500),
  due_date: z.string().date().nullable().optional(),
  status: onboardingStatus.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");
export const onboardingTaskStatusSchema = z.object({
  status: onboardingStatus,
}).strict();

const offboardingStatus = z.enum(["not_started", "in_progress", "completed"]);
export const offboardingCaseListSchema = z.object({
  status: z.enum(["in_progress", "completed", "cancelled"]).optional(),
}).strict();
export const offboardingChecklistItemSchema = z.object({
  title: z.string().trim().min(1).max(160),
  due_date: z.string().date().nullable().optional(),
}).strict();
export const offboardingCaseCreateSchema = z.object({
  employee_id: uuid,
  last_working_day: z.string().date(),
  separation_reason_id: uuid.nullable().optional(),
  tasks: z.array(offboardingChecklistItemSchema).min(1).max(30),
}).strict();
export const offboardingTaskCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  due_date: z.string().date().nullable().optional(),
}).strict();
export const offboardingTaskUpdateSchema = z.object({
  status: offboardingStatus,
}).strict();

export type CoreListQuery = z.infer<typeof listSchema>;
export type MasterListQuery = z.infer<typeof masterListSchema>;
export type DesignationListQuery = z.infer<typeof designationListSchema>;
export type DesignationReferenceOptionsQuery = z.infer<typeof designationReferenceOptionsSchema>;
export type DesignationCataloguePreview = z.infer<typeof designationCataloguePreviewSchema>;
export type DesignationCatalogueCommit = z.infer<typeof designationCatalogueCommitSchema>;
export type DesignationCatalogueEntryCreate = z.infer<typeof designationCatalogueEntryCreateSchema>;
export type LocationCataloguePreview = z.infer<typeof locationCataloguePreviewSchema>;
export type LocationCatalogueCommit = z.infer<typeof locationCatalogueCommitSchema>;
export type ReportingRelationshipCreate = z.infer<typeof reportingRelationshipCreateSchema>;
export type ReportingRelationshipUpdate = z.infer<typeof reportingRelationshipUpdateSchema>;
export type ReportingRelationshipQuery = z.infer<typeof reportingRelationshipListSchema>;
/** The skill category of many employees at once; null clears it. */
export const employeeSkillsUpdateSchema=z.object({
  items:z.array(z.object({id:uuid,skill_option_id:uuid.nullable()}).strict()).min(1).max(1000),
}).strict().refine((value)=>new Set(value.items.map((item)=>item.id)).size===value.items.length,"Send each employee only once.");
export type EmployeeSkillsUpdate = z.infer<typeof employeeSkillsUpdateSchema>;

export type EmployeeListQuery = z.infer<typeof employeeListSchema>;
export type DepartmentCreate = z.infer<typeof departmentCreateSchema>;
export type DepartmentUpdate = z.infer<typeof departmentUpdateSchema>;
export type DesignationCreate = z.infer<typeof designationCreateSchema>;
export type DesignationUpdate = z.infer<typeof designationUpdateSchema>;
export type LocationCreate = z.infer<typeof locationCreateSchema>;
export type LocationUpdate = z.infer<typeof locationUpdateSchema>;
export type LocationListQuery = z.infer<typeof locationListSchema>;
export type EmployeeCreate = z.infer<typeof employeeCreateSchema>;
export type EmployeeUpdate = z.infer<typeof employeeUpdateSchema>;
export type EmployeeHistoryCreate = z.infer<typeof employeeHistoryCreateSchema>;
export type OnboardingTaskList = z.infer<typeof onboardingTaskListSchema>;
export type OnboardingTaskCreate = z.infer<typeof onboardingTaskCreateSchema>;
export type OnboardingTaskUpdate = z.infer<typeof onboardingTaskUpdateSchema>;
export type OnboardingTaskStatus = z.infer<typeof onboardingTaskStatusSchema>;
export type OffboardingCaseList = z.infer<typeof offboardingCaseListSchema>;
export type OffboardingCaseCreate = z.infer<typeof offboardingCaseCreateSchema>;
export type OffboardingTaskCreate = z.infer<typeof offboardingTaskCreateSchema>;
export type OffboardingTaskUpdate = z.infer<typeof offboardingTaskUpdateSchema>;
