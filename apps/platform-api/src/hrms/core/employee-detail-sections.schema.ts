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

const sectionSchemas = {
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
