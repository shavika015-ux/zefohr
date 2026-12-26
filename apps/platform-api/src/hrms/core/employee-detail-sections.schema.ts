import { z } from "zod";

const shortText = (max = 160) => z.string().trim().max(max).nullable().optional();
const date = z.string().date().nullable().optional();
const phone = z.string().trim().max(40).nullable().optional();

const familyMember = z.object({
  name: z.string().trim().min(1).max(160),
  relationship: z.string().trim().min(1).max(80),
  date_of_birth: date,
  gender: z.enum(["male","female","transgender","non_binary","prefer_not_to_say"]).nullable().optional(),
  phone,
  email: z.string().trim().email().max(254).nullable().optional(),
  occupation: shortText(120),
  is_dependent: z.boolean().default(false),
}).strict();

const nominee = z.object({
  name: z.string().trim().min(1).max(160),
  relationship: z.string().trim().min(1).max(80),
  share_percent: z.number().min(0).max(100),
  phone,
  address: shortText(500),
}).strict();

const priorEmployment = z.object({
  employer_name: z.string().trim().min(1).max(160),
  job_title: shortText(120),
  start_date: date,
  end_date: date,
  reason_for_leaving: shortText(500),
}).strict().superRefine((value,context)=>{
  if(value.start_date&&value.end_date&&value.end_date<value.start_date)
    context.addIssue({code:"custom",path:["end_date"],message:"End date must not precede start date."});
});

const qualification = z.object({
  level: z.string().trim().min(1).max(80),
  qualification: z.string().trim().min(1).max(120),
  specialization: shortText(120),
  institution: shortText(160),
  year_of_passing: z.number().int().min(1950).max(new Date().getFullYear()+5).nullable().optional(),
  grade: shortText(40),
}).strict();

// Add Employee fields that have no column of their own. Stored encrypted with the PF record.
const note=(max=160)=>z.string().trim().max(max).optional();
const rows=<T extends z.ZodRawShape>(shape:T)=>z.array(z.object(shape).strict()).max(30).optional();
const additionalDetails=z.object({
  photo:z.string().max(300_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/).optional(),
  nick_name:note(),differently_abled:z.enum(["yes","no"]).optional(),
  alternate_mobile:note(40),current_district:note(120),permanent_district:note(120),
  grade:note(),sub_department:note(),functional_manager:note(),source_of_hire:note(),work_effective_from:note(10),
  pf_joining_date:note(10),previous_pf_member:note(3),eps_eligible:note(3),vpf_percent:note(6),esi_dispensary:note(),
  pt_state:note(120),pt_joining_date:note(10),lwf_state:note(120),lwf_joining_date:note(10),
  gratuity_applicable:note(3),tax_regime:note(20),
  aadhaar_name:note(),pan_name:note(),passport_number:note(20),passport_name:note(),
  licence_number:note(30),licence_name:note(),voter_number:note(20),voter_name:note(),
  pay_effective_from:note(10),monthly_gross:note(20),
  shift:note(),weekly_off:note(),device_id:note(60),attendance_capture:note(60),attendance_rule:note(),
  overtime_eligible:note(3),holiday_calendar:note(),
  family:rows({name:z.string().max(160),aadhaar:note(14),esi_cover:note(60)}),
  nominees:rows({name:z.string().max(160),applies_to:note(),guardian:note(),form:note(60)}),
  previous_employment:rows({employer_name:z.string().max(160),pf_member_id:note(40),description:note(500)}),
  assets:rows({type:note(),model:note(),serial:note(80),issued_on:note(10),condition:note(40),returnable:note(3),value:note(20),acknowledgement:note(40)}),
  assets_issued_by:note(),assets_recovery:note(),assets_remarks:note(500),
  visa_type:note(60),visa_number:note(40),visa_expiry:note(10),frro_number:note(40),frro_valid_until:note(10),
  coc_number:note(40),coc_country:note(120),coc_valid_until:note(10),
}).strict();

const sectionSchemas = {
  additional_details: additionalDetails,
  family_details: z.object({members:z.array(familyMember).max(30)}).strict(),
  nominee_details: z.object({nominees:z.array(nominee).max(20)}).strict().superRefine((value,context)=>{
    const total=value.nominees.reduce((sum,item)=>sum+item.share_percent,0);
    if(total>100)context.addIssue({code:"custom",path:["nominees"],message:"Nominee shares cannot exceed 100%."});
  }),
  previous_details: z.object({employments:z.array(priorEmployment).max(30)}).strict(),
  qualification_details: z.object({qualifications:z.array(qualification).max(30)}).strict(),
  bank_details: z.object({
    account_holder:z.string().trim().max(160).nullable().optional(),
    bank_name:z.string().trim().max(120).nullable().optional(),
    branch:z.string().trim().max(120).nullable().optional(),
    ifsc:z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/).nullable().optional(),
    account_number:z.string().trim().min(4).max(34).nullable().optional(),
    clear_account_number:z.boolean().optional(),
  }).strict(),
  pf_tax_location: z.object({
    tax_location_id:z.string().uuid().nullable().optional(),
    uan:z.string().trim().max(20).nullable().optional(),
    pf_number:z.string().trim().max(40).nullable().optional(),
    esi_number:z.string().trim().max(40).nullable().optional(),
    clear_uan:z.boolean().optional(),
    clear_pf_number:z.boolean().optional(),
    clear_esi_number:z.boolean().optional(),
  }).strict(),
};

export type EmployeeDetailSection = keyof typeof sectionSchemas;
export type EmployeeDetailSectionData = {
  [K in EmployeeDetailSection]: z.infer<(typeof sectionSchemas)[K]>
}[EmployeeDetailSection];

export function parseEmployeeDetailSection(section: string, value: unknown) {
  if (!Object.hasOwn(sectionSchemas,section)) return null;
  const schema = sectionSchemas[section as EmployeeDetailSection];
  return schema.safeParse(value);
}

export const employeeDetailSectionKeys = Object.keys(sectionSchemas) as EmployeeDetailSection[];
