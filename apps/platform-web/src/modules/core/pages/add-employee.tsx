import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronDown, Plus, Upload, X } from "lucide-react";
import { Link, useLocation } from "wouter";
import { api, apiResponse } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { useSession } from "../../../lib/session";
import { loadGeographyOptions, type GeographyOption } from "./employee-master-wizard";
import { fetchActiveManagers } from "./employees";
import { PayBreakup, usePayBreakup, wageShare } from "./add-employee-pay";
import "./add-employee.css";

type Option = { id: string; name: string; company_id?: string | null; city?: string | null };
type Manager = { id: string; full_name: string; employee_code: string; company_id: string | null };
type Structure = { id: string; name: string; grade_name?: string | null; company_id?: string | null; status?: string };
type DocumentType = MasterRecord & { name: string; allowed_formats: string; max_size_mb: number; applicable_employee_types: string };
type Refs = {
  grades: Option[]; shifts: Option[]; weeklyOffs: Option[]; calendars: Option[];
  companies: MasterRecord[]; departments: Option[]; designations: Option[]; locations: Option[]; managers: Manager[];
  categories: Option[]; skills: Option[]; documentTypes: DocumentType[]; leaveTypes: Option[]; structures: Structure[];
};
type Row = Record<string, string>;
type Problem = { section: number; key: string; message: string };

const noRefs: Refs = { grades: [], shifts: [], weeklyOffs: [], calendars: [], companies: [], departments: [], designations: [], locations: [], managers: [], categories: [], skills: [], documentTypes: [], leaveTypes: [], structures: [] };
const SECTIONS = [
  "Basic & personal", "Work info & history", "Contact & address", "Statutory", "KYC & documents", "Pay structure",
  "Attendance & leave", "Family & nominees", "Assets issued", "Experience & education", "Foreign national",
];
const TITLES = [
  "Basic & personal information", "Work information & hierarchy", "Contact & address", "Statutory – PF, ESI, PT & LWF", "KYC & documents", "Pay structure",
  "Attendance, shift & leave", "Family details & nominees", "Assets issued", "Work experience & education", "Foreign national details",
];
const RELATIONS = ["Father", "Mother", "Spouse", "Guardian", "Son", "Daughter", "Sibling", "Other"];
const BLOOD = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const EMPLOYMENT = [["full_time", "Full time"], ["part_time", "Part time"], ["contractor", "Contractor"], ["intern", "Intern"]] as const;
/** Proofs are matched to the workspace's own document types by name. */
const PROOFS: Record<string, RegExp> = {
  aadhaar: /aadh?aa?r/i, pan: /\bpan\b/i, bank: /bank|cheque|passbook/i, passport: /passport/i, licence: /driving|licen[cs]e/i, voter: /voter/i,
  appointment: /appointment/i, education: /educat|marksheet|degree/i, experience: /experience|relieving/i,
};
const NOT_YET = "Not available yet";
const YES_NO = [["yes", "Yes"], ["no", "No"]] as const;
const SYSTEM_ROLES = [["employee", "Employee"], ["manager", "Manager"], ["hr_admin", "HR Admin"], ["payroll_admin", "Payroll Admin"]] as const;
/** Saved together in the employee's encrypted "additional details". */
const EXTRA_KEYS = [
  "photo", "nick_name", "differently_abled", "alternate_mobile", "grade", "sub_department", "functional_manager", "source_of_hire", "work_effective_from",
  "pf_joining_date", "previous_pf_member", "eps_eligible", "vpf_percent", "esi_dispensary", "pt_state", "pt_joining_date", "lwf_state", "lwf_joining_date", "gratuity_applicable", "tax_regime",
  "aadhaar_name", "pan_name", "passport_number", "passport_name", "licence_number", "licence_name", "voter_number", "voter_name", "pay_effective_from", "monthly_gross",
  "shift", "weekly_off", "device_id", "attendance_capture", "attendance_rule", "overtime_eligible", "holiday_calendar", "assets_issued_by", "assets_recovery", "assets_remarks",
  "visa_type", "visa_number", "visa_expiry", "frro_number", "frro_valid_until", "coc_number", "coc_country", "coc_valid_until",
];
/** Never written to the browser draft. */
const SECRET_KEYS = ["photo", "aadhaar", "pan", "account_number", "passport_number", "licence_number", "voter_number", "visa_number", "frro_number", "coc_number"];

const initial: Record<string, string> = {
  employee_code: "", title: "Mr.", first_name: "", middle_name: "", last_name: "", guardian_name: "", guardian_relation: "Father",
  gender: "", date_of_birth: "", hire_date: "", employment_type: "full_time", marital_status: "", blood_group: "", nationality: "Indian",
  company_id: "", department_id: "", designation_id: "", location_id: "", employee_category_id: "", skill_option_id: "", manager_id: "", status: "active", probation: "",
  phone: "", personal_email: "", work_email: "", emergency_contact_name: "", emergency_contact_relationship: "", emergency_contact_phone: "",
  current_line1: "", current_line2: "", current_city: "", current_state: "", current_country_code: "IN", current_postal_code: "",
  permanent_line1: "", permanent_line2: "", permanent_city: "", permanent_state: "", permanent_country_code: "IN", permanent_postal_code: "",
  uan: "", pf_number: "", esi_number: "", aadhaar: "", pan: "", account_number: "", account_holder: "", bank_name: "", ifsc: "",
  salary_structure_id: "", annual_ctc: "",
  current_district: "", permanent_district: "", confirmation_date: "", system_role: "employee", portal_invite: "no",
  ...Object.fromEntries(EXTRA_KEYS.map((key) => [key, ""])),
} as Record<string, string>;

const today = () => new Date().toISOString().slice(0, 10);
const errorText = (problem: unknown) => problem instanceof Error ? problem.message : "Something went wrong.";
function addMonths(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
}
const applies = (type: DocumentType, employment: string) => {
  const values = String(type.applicable_employee_types ?? "").split(/[,\n;]/).map((value) => value.trim().toLowerCase()).filter(Boolean);
  return !values.length || values.includes(employment);
};

async function shrinkPhoto(file: File) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

async function loadRefs(payroll: boolean, leave: boolean, attendance: boolean) {
  const failed: string[] = [];
  const safe = async <T,>(label: string, work: Promise<T>, empty: T) => work.catch(() => { failed.push(label); return empty; });
  const items = async <T,>(label: string, path: string) => safe(label, api<{ items: T[] }>(path).then((result) => result.items), [] as T[]);
  const master = async (label: string, kind: "companies" | "employee-categories" | "document-types", status: string) =>
    safe(label, masters.list(kind, new URLSearchParams({ page: "1", page_size: "100", status, sort: "code", direction: "asc" })).then((result) => result.items), [] as MasterRecord[]);
  type Named = Option & { archived_at?: string | null };
  const current = (list: Named[] = []) => list.filter((item) => !item.archived_at);
  const schedule = attendance
    ? safe("work schedule", api<{ shifts?: Named[]; weekly_off_policies?: Named[]; calendars?: Named[] }>("/hrms/work-schedule"), {})
    : Promise.resolve({});
  const grades = safe("grades", api<{ items: Option[] }>("/hrms/masters/grades?page=1&page_size=100&status=active&sort=code&direction=asc").then((result) => result.items), [] as Option[]);
  const [companies, departments, designations, locations, managers, categories, skills, documentTypes, leaveTypes, structures] = await Promise.all([
    master("companies", "companies", "all"),
    items<Option>("departments", "/hrms/core/departments?limit=100"),
    items<Option>("designations", "/hrms/core/designations?limit=100"),
    items<Option>("locations", "/hrms/core/locations?limit=100"),
    safe("managers", fetchActiveManagers() as Promise<Manager[]>, [] as Manager[]),
    master("employee categories", "employee-categories", "active"),
    items<Option>("skill categories", "/hrms/core/department-options?kind=skills"),
    master("document types", "document-types", "active"),
    leave ? items<Option & { archived_at?: string | null }>("leave policies", "/hrms/leave/types").then((list) => list.filter((item) => !item.archived_at)) : Promise.resolve([] as Option[]),
    payroll ? items<Structure>("pay structures", "/hrms/payroll/setup/salary-structures") : Promise.resolve([] as Structure[]),
  ]);
  const work = await schedule as { shifts?: Named[]; weekly_off_policies?: Named[]; calendars?: Named[] };
  const refs: Refs = {
    grades: await grades, shifts: current(work.shifts), weeklyOffs: current(work.weekly_off_policies), calendars: current(work.calendars),
    companies: companies.filter((item) => item.status === "active" && (!item.effective_from || item.effective_from.slice(0, 10) <= today()) && (!item.effective_to || item.effective_to.slice(0, 10) >= today())),
    departments, designations, locations, managers,
    categories: categories.flatMap((item) => item.id && item.name ? [{ id: item.id, name: item.name }] : []),
    skills, documentTypes: documentTypes as DocumentType[], leaveTypes, structures,
  };
  return { refs, failed };
}

export function AddEmployeePage() {
  const [run, setRun] = useState(0);
  const [banner, setBanner] = useState("");
  return <AddEmployeeForm key={run} banner={banner} onAgain={(message) => { setBanner(message); setRun(run + 1); window.scrollTo({ top: 0 }); }} />;
}

function AddEmployeeForm({ banner, onAgain }: { banner: string; onAgain: (message: string) => void }) {
  const session = useSession();
  const [, setLocation] = useLocation();
  const payroll = Boolean(session.user?.enabledModules?.includes("payroll"));
  const leave = Boolean(session.user?.enabledModules?.includes("leave"));
  const attendance = Boolean(session.user?.enabledModules?.includes("attendance"));
  const owner = session.user?.role === "owner";
  const draftKey = `zefohr-add-employee-draft:${session.user?.tenantId}:${session.user?.id}`;
  const [draft] = useState(() => { try { return JSON.parse(window.localStorage.getItem(draftKey) ?? "null"); } catch { return null; } });
  const [form, setForm] = useState<Record<string, string>>({ ...initial, ...draft?.form });
  const [same, setSame] = useState<boolean>(draft?.same ?? true);
  const [open, setOpen] = useState<boolean[]>(() => SECTIONS.map((_, index) => index === 0));
  const [step, setStep] = useState(0);
  const [assets, setAssets] = useState<Row[]>(draft?.assets ?? []);
  const [draftNote, setDraftNote] = useState(draft ? "Your saved draft was restored. Re-enter ID numbers, bank account and files." : "");
  const completed = useRef(new Set<string>());
  const [refs, setRefs] = useState<Refs>(noRefs);
  const [loading, setLoading] = useState(true);
  const [refError, setRefError] = useState("");
  const [countries, setCountries] = useState<GeographyOption[]>([]);
  const [states, setStates] = useState<Record<string, GeographyOption[]>>({});
  const [family, setFamily] = useState<Row[]>(draft?.family ?? []);
  const [nominees, setNominees] = useState<Row[]>(draft?.nominees ?? []);
  const [jobs, setJobs] = useState<Row[]>(draft?.jobs ?? []);
  const [education, setEducation] = useState<Row[]>(draft?.education ?? []);
  const [leaveRows, setLeaveRows] = useState<Record<string, Row>>(draft?.leaveRows ?? {});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [otherType, setOtherType] = useState("");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [busy, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState("");
  const [failures, setFailures] = useState<string[]>([]);
  const [done, setDone] = useState("");

  useEffect(() => {
    let active = true;
    void loadRefs(payroll, leave, attendance).then((result) => {
      if (!active) return;
      setRefs(result.refs);
      setLoading(false);
      setRefError(result.failed.length ? `Could not load ${result.failed.join(", ")}. Reload the page to try again.` : "");
      if (result.refs.companies.length === 1 && !draft?.form?.company_id) setForm((current) => ({ ...current, company_id: result.refs.companies[0]!.id }));
    });
    void api("/hrms/reference-masters/geography/seed-india-defaults", { method: "POST", body: "{}" }).catch(() => undefined)
      .then(() => loadGeographyOptions("countries")).then((items) => { if (active) setCountries(items); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    for (const code of [form.current_country_code, form.permanent_country_code]) {
      const country = countries.find((item) => item.code === code);
      if (country && !states[country.code!]) void loadGeographyOptions("states", country.id)
        .then((items) => setStates((current) => ({ ...current, [country.code]: items }))).catch(() => undefined);
    }
  }, [countries, form.current_country_code, form.permanent_country_code]);

  const set = (key: string, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setProblems((current) => current.filter((item) => item.key !== key));
  };
  const changeCompany = (value: string) => setForm((current) => ({ ...current, company_id: value, department_id: "", designation_id: "", location_id: "", manager_id: "", salary_structure_id: "" }));
  const inCompany = <T extends { company_id?: string | null }>(list: T[]) => form.company_id ? list.filter((item) => item.company_id === form.company_id) : list;
  const departments = inCompany(refs.departments), designations = inCompany(refs.designations), locations = inCompany(refs.locations), managers = inCompany(refs.managers);
  const confirmation = form.confirmation_date || (form.hire_date && Number(form.probation) > 0 ? addMonths(form.hire_date, Number(form.probation)) : "");
  const foreign = !["Indian", "Nepali", "Bhutanese"].includes(form.nationality);
  const fullName = [form.first_name, form.middle_name, form.last_name].map((part) => part.trim()).filter(Boolean).join(" ");
  const nomineeTotal = nominees.reduce((sum, row) => sum + Number(row.share_percent || 0), 0);
  const breakup = usePayBreakup(payroll ? form.salary_structure_id! : "", form.annual_ctc!);

  /** Fields the form insists on. A dropdown is only required when there is something to choose. */
  const required: Record<string, [number, string]> = {
    employee_code: [0, "Employee ID"], title: [0, "Salutation"], first_name: [0, "First name"], last_name: [0, "Last name"], guardian_name: [0, "Father's / Spouse name"],
    gender: [0, "Gender"], date_of_birth: [0, "Date of birth"], hire_date: [0, "Date of joining"], nationality: [0, "Nationality"],
    ...(designations.length ? { designation_id: [1, "Designation"] } : {}), ...(refs.companies.length ? { company_id: [1, "Company"] } : {}),
    ...(departments.length ? { department_id: [1, "Department"] } : {}), ...(locations.length ? { location_id: [1, "Work location"] } : {}),
    ...(refs.categories.length ? { employee_category_id: [1, "Employee category"] } : {}), ...(managers.length ? { manager_id: [1, "Reporting manager"] } : {}),
    phone: [2, "Mobile number"], work_email: [2, "Official email"], emergency_contact_name: [2, "Emergency contact name"], emergency_contact_phone: [2, "Emergency mobile"],
    current_line1: [2, "Current address line 1"], current_city: [2, "Current city"], current_country_code: [2, "Current country"], current_postal_code: [2, "Current PIN code"],
    ...(states[form.current_country_code]?.length ? { current_state: [2, "Current state"] } : {}),
    ...(same ? {} : { permanent_line1: [2, "Permanent address line 1"], permanent_city: [2, "Permanent city"], permanent_country_code: [2, "Permanent country"], permanent_postal_code: [2, "Permanent PIN code"],
      ...(states[form.permanent_country_code]?.length ? { permanent_state: [2, "Permanent state"] } : {}) }),
    aadhaar: [4, "Aadhaar number"], pan: [4, "PAN"], account_number: [4, "Bank account number"], ifsc: [4, "IFSC"],
  } as Record<string, [number, string]>;

  const validate = () => {
    const found: Problem[] = [];
    const add = (section: number, key: string, message: string) => found.push({ section, key, message });
    for (const [key, [section, label]] of Object.entries(required)) if (!form[key]!.trim()) add(section, key, `${label} is required.`);
    const pattern = (section: number, key: string, test: RegExp, message: string, value = form[key]!.trim()) => { if (value && !test.test(value)) add(section, key, message); };
    pattern(0, "employee_code", /^[A-Za-z0-9][A-Za-z0-9._/-]*$/, "Employee ID can use letters, numbers, dots, hyphens, underscores or slashes.");
    pattern(2, "work_email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid official email.");
    pattern(2, "personal_email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid personal email.");
    pattern(4, "aadhaar", /^\d{12}$/, "Aadhaar must be 12 digits.", form.aadhaar!.replace(/\s/g, ""));
    pattern(4, "pan", /^[A-Z]{5}\d{4}[A-Z]$/, "PAN must look like ABCDE1234F.", form.pan!.trim().toUpperCase());
    pattern(4, "ifsc", /^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC must look like HDFC0001234.", form.ifsc!.trim().toUpperCase());
    pattern(4, "account_number", /^.{4,34}$/, "Account number must be 4 to 34 characters.");
    if (fullName.length > 160) add(0, "first_name", "The full name is too long.");
    if (form.date_of_birth! > today()) add(0, "date_of_birth", "Date of birth cannot be in the future.");
    if (form.date_of_birth && form.hire_date && addMonths(form.date_of_birth, 216) > form.hire_date) add(0, "date_of_birth", "Employee must be at least 18 on the date of joining.");
    if (family.some((row) => !row.name?.trim() || !row.relationship)) add(7, "family", "Each family member needs a name and relationship.");
    if (nominees.some((row) => !row.name?.trim() || !row.relationship)) add(7, "nominees", "Each nominee needs a name and relationship.");
    if (nomineeTotal > 100) add(7, "nominees", "Nominee shares cannot exceed 100%.");
    if (jobs.some((row) => !row.employer_name?.trim())) add(9, "jobs", "Each previous job needs a company name.");
    if (jobs.some((row) => row.from && row.to && row.to < row.from)) add(9, "jobs", "A previous job ends before it starts.");
    if (education.some((row) => !row.level?.trim() || !row.qualification?.trim())) add(9, "education", "Each education row needs a level and a degree.");
    if (education.some((row) => row.year_of_passing && !/^(19[5-9]\d|20\d\d)$/.test(row.year_of_passing))) add(9, "education", "Enter the year of completion as YYYY.");
    if (form.annual_ctc && !form.salary_structure_id) add(5, "salary_structure_id", "Choose a pay structure template for the annual CTC.");
    if (Object.values(leaveRows).some((row) => Boolean(row.start) !== Boolean(row.balance))) add(6, "leave", "Each leave row needs both a start date and an opening balance.");
    if (form.vpf_percent && !(Number(form.vpf_percent) >= 0 && Number(form.vpf_percent) <= 100)) add(3, "vpf_percent", "VPF % must be between 0 and 100.");
    if (family.some((row) => row.aadhaar && !/^\d{12}$/.test(row.aadhaar.replace(/\s/g, "")))) add(7, "family", "A family member's Aadhaar must be 12 digits.");
    return found;
  };

  const coreBody = () => {
    const text = (key: string) => form[key]!.trim() || null;
    const address = (prefix: "current" | "permanent") => {
      const from = prefix === "permanent" && same ? "current" : prefix;
      return {
        [`${prefix}_address`]: [form[`${from}_line1`], form[`${from}_line2`]].map((line) => line!.trim()).filter(Boolean).join("\n") || null,
        [`${prefix}_city`]: text(`${from}_city`), [`${prefix}_state`]: text(`${from}_state`),
        [`${prefix}_country_code`]: text(`${from}_country_code`), [`${prefix}_postal_code`]: text(`${from}_postal_code`),
      };
    };
    return {
      employee_code: form.employee_code!.trim(), full_name: fullName, employment_type: form.employment_type, status: form.status,
      ...Object.fromEntries(["company_id", "title", "middle_name", "last_name", "gender", "date_of_birth", "hire_date", "marital_status", "blood_group", "nationality",
        "department_id", "designation_id", "location_id", "employee_category_id", "skill_option_id", "manager_id", "phone", "personal_email", "work_email",
        "emergency_contact_name", "emergency_contact_relationship", "emergency_contact_phone"].map((key) => [key, text(key)])),
      confirmation_date: confirmation || null, ...address("current"), ...address("permanent"), permanent_same_as_current: same,
      pan: form.pan!.trim().toUpperCase(), aadhaar: form.aadhaar!.replace(/\s/g, ""),
    };
  };

  /** Everything saved after the employee record exists. Each step is safe to run again. */
  const extras = (id: string) => {
    const base = `/hrms/core/employees/${id}`;
    const put = (path: string, body: unknown) => api(path, { method: "PUT", body: JSON.stringify(body) });
    const value = (text?: string) => text?.trim() || null;
    const steps: [string, () => Promise<unknown>][] = [];
    const nameOf = (list: Option[], key: string) => list.find((item) => item.id === form[key])?.name ?? "";
    const filled = (rows: Row[], keys: string[]) => rows.filter((row) => row.name?.trim() || row.employer_name?.trim()).flatMap((row) => {
      const entries = keys.flatMap((key) => row[key]?.trim() ? [[key, row[key]!.trim()]] : []);
      return entries.length ? [Object.fromEntries([["name", row.name?.trim()], ["employer_name", row.employer_name?.trim()], ...entries].filter(([, item]) => item))] : [];
    });
    const extra: Record<string, unknown> = Object.fromEntries(EXTRA_KEYS.flatMap((key) => form[key]?.trim() ? [[key, form[key]!.trim()]] : []));
    for (const [key, list] of [["grade", refs.grades], ["shift", refs.shifts], ["weekly_off", refs.weeklyOffs], ["holiday_calendar", refs.calendars]] as const)
      if (form[key]) extra[key] = nameOf(list, key);
    if (form.functional_manager) extra.functional_manager = refs.managers.find((item) => item.id === form.functional_manager)?.full_name ?? "";
    const districts = { current_district: form.current_district, permanent_district: same ? form.current_district : form.permanent_district };
    for (const [key, item] of Object.entries(districts)) if (item?.trim()) extra[key] = item.trim();
    for (const [key, rows, keys] of [["family", family, ["aadhaar", "esi_cover"]], ["nominees", nominees, ["applies_to", "guardian", "form"]], ["previous_employment", jobs, ["pf_member_id", "description"]]] as const) {
      const list = filled(rows, [...keys]);
      if (list.length) extra[key] = list;
    }
    const issued = assets.map((row) => Object.fromEntries(Object.entries(row).filter(([, item]) => item?.trim()))).filter((row) => Object.keys(row).length);
    if (issued.length) extra.assets = issued;
    const guardian = { name: form.guardian_name!.trim(), relationship: form.guardian_relation!, date_of_birth: "", gender: "", dependent: "" };
    const members = [...(family.some((row) => row.name?.trim().toLowerCase() === guardian.name.toLowerCase()) ? [] : [guardian]), ...family];
    steps.push(["Family details", () => put(`${base}/details/family_details`, { members: members.map((row) => ({
      name: row.name!.trim(), relationship: row.relationship!, date_of_birth: value(row.date_of_birth), gender: value(row.gender), is_dependent: row.dependent === "yes",
    })) })]);
    steps.push(["Bank details", () => put(`${base}/details/bank_details`, {
      account_holder: value(form.account_holder), bank_name: value(form.bank_name), ifsc: value(form.ifsc?.toUpperCase()), account_number: form.account_number!.trim(),
    })]);
    if (form.uan || form.pf_number || form.esi_number) steps.push(["PF and ESI numbers", () => put(`${base}/details/pf_tax_location`, {
      uan: value(form.uan), pf_number: value(form.pf_number), esi_number: value(form.esi_number),
    })]);
    if (nominees.length) steps.push(["Nominees", () => put(`${base}/details/nominee_details`, { nominees: nominees.map((row) => ({
      name: row.name!.trim(), relationship: row.relationship!, share_percent: Number(row.share_percent || 0),
    })) })]);
    if (jobs.length) steps.push(["Previous employment", () => put(`${base}/details/previous_details`, { employments: jobs.map((row) => ({
      employer_name: row.employer_name!.trim(), job_title: value(row.job_title), start_date: row.from ? `${row.from}-01` : null, end_date: row.to ? `${row.to}-01` : null,
    })) })]);
    if (education.length) steps.push(["Education", () => put(`${base}/details/qualification_details`, { qualifications: education.map((row) => ({
      level: row.level!.trim(), qualification: row.qualification!.trim(), specialization: value(row.specialization), institution: value(row.institution),
      year_of_passing: row.year_of_passing ? Number(row.year_of_passing) : null, grade: value(row.grade),
    })) })]);
    if (Object.keys(extra).length) steps.push(["Additional details", () => put(`${base}/details/additional_details`, extra)]);
    const once = (label: string, work: () => Promise<unknown>) => {
      if (!completed.current.has(label)) steps.push([label, async () => { await work(); completed.current.add(label); }]);
    };
    if (form.shift) once("Shift assignment", () => api("/hrms/work-schedule/shift-rosters", {
      method: "POST", body: JSON.stringify({ employee_id: id, shift_ids: [form.shift], starts_on: form.hire_date, ends_on: null }),
    }));
    if (owner && (form.system_role !== "employee" || form.portal_invite === "yes")) {
      const login = async () => {
        const email = form.work_email!.trim().toLowerCase();
        const result = await api<{ items: { id: string; email: string }[] }>(`/hrms/users?${new URLSearchParams({ limit: "100", search: email })}`);
        const match = result.items.find((item) => item.email.toLowerCase() === email);
        if (!match) throw new Error("The employee login was not found.");
        return match.id;
      };
      if (form.system_role !== "employee") once("System access role", async () => api(`/hrms/users/${await login()}`, { method: "PATCH", body: JSON.stringify({ role: form.system_role }) }));
      if (form.portal_invite === "yes") once("Portal invitation", async () => {
        const result = await api<{ invitation_email_sent: boolean }>(`/hrms/users/${await login()}/resend-invitation`, { method: "POST", body: "{}" });
        if (!result.invitation_email_sent) throw new Error("The invitation email could not be sent. Send it later from User Access Control.");
      });
    }
    if (form.salary_structure_id) steps.push(["Pay structure", () => put(`/hrms/payroll/setup/employees/${id}/pay-structure`, {
      pay_group_id: null, salary_structure_id: form.salary_structure_id, ...(form.annual_ctc ? { annual_ctc: form.annual_ctc.trim() } : {}),
    })]);
    for (const type of refs.leaveTypes) {
      const row = leaveRows[type.id];
      if (row?.start && row.balance) steps.push([`${type.name} balance`, () => put(`/hrms/leave/balances/${id}/${type.id}`, { accrual_start_on: row.start, opening_balance: Number(row.balance) })]);
    }
    for (const [key, file] of Object.entries(files)) {
      const type = proofType(key);
      steps.push([`Document ${file.name}`, async () => {
        if (!type) throw new Error("No matching document type.");
        await apiResponse(`${base}/documents`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Media-Type": file.type, "X-Document-Type-Id": type.id },
          body: file,
        });
        setFiles((current) => { const next = { ...current }; delete next[key]; return next; });
      }]);
    }
    return steps;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const again = (event.nativeEvent as SubmitEvent).submitter?.dataset.again === "true";
    const found = validate();
    setProblems(found);
    setFailures([]);
    if (found.length) {
      setOpen((current) => current.map((value, index) => value || found.some((item) => item.section === index)));
      window.setTimeout(() => document.querySelector(".ae-summary")?.scrollIntoView({ block: "center" }));
      return;
    }
    setBusy(true);
    try {
      const body = JSON.stringify(coreBody());
      const saved = await api<{ id: string; login?: { email: string } }>(createdId ? `/hrms/core/employees/${createdId}` : "/hrms/core/employees", { method: createdId ? "PATCH" : "POST", body });
      const id = createdId || saved.id;
      setCreatedId(id);
      window.localStorage.removeItem(draftKey);
      const failed: string[] = [];
      for (const [label, step] of extras(id)) await step().catch((problem) => { failed.push(`${label}: ${errorText(problem)}`); });
      if (failed.length) { setFailures(failed); window.scrollTo({ top: 0 }); return; }
      const login = completed.current.has("Portal invitation") ? ` An invitation was emailed to ${form.work_email!.trim()}.`
        : saved.login ? ` A login for ${saved.login.email} is pending; no invitation email was sent.` : "";
      const message = `${fullName} was added.${login}`;
      if (again) onAgain(message); else { setDone(message); window.scrollTo({ top: 0 }); }
    } catch (problem) {
      setFailures([errorText(problem)]);
      window.scrollTo({ top: 0 });
    } finally { setBusy(false); }
  };

  const invalid = (key: string) => problems.some((item) => item.key === key) || undefined;
  const Label = (label: string, key: string, children: ReactNode, hint?: string) => (
    <label className="ae-field"><span>{label}{required[key] && <b> *</b>}</span>{children}{hint && <small>{hint}</small>}</label>
  );
  const input = (label: string, key: string, props: Record<string, unknown> = {}, hint?: string) =>
    Label(label, key, <input {...props} aria-invalid={invalid(key)} value={form[key]} onChange={(event) => set(key, event.target.value)} />, hint);
  const select = (label: string, key: string, items: readonly (readonly [string, string])[], empty: string | null = "Select", onChange?: (value: string) => void) =>
    Label(label, key, <select aria-invalid={invalid(key)} value={form[key]} onChange={(event) => onChange ? onChange(event.target.value) : set(key, event.target.value)}>
      {empty !== null && <option value="">{empty}</option>}{items.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>);
  const pairs = (values: string[]) => values.map((value) => [value, value] as const);
  const named = (list: Option[]) => list.map((item) => [item.id, item.city ? `${item.name} · ${item.city}` : item.name] as const);
  const choose = (label: string, key: string, list: Option[], hint?: string) => Label(label, key,
    <select value={form[key]} onChange={(event) => set(key, event.target.value)}><option value="">Select</option>{list.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>, hint);
  const stateNames = states[form.current_country_code!] ?? [];
  const stateField = (label: string, key: string) => stateNames.length
    ? select(label, key, stateNames.map((item) => [item.name, item.name] as const))
    : input(label, key, { maxLength: 120 });
  const extraInput = (label: string, key: string, props: Record<string, unknown> = {}) =>
    <input {...props} aria-label={label} autoComplete="off" value={form[key]} onChange={(event) => set(key, event.target.value)} />;
  const subDepartments = (refs.departments as (Option & { parent_id?: string | null })[]).filter((item) => form.department_id && item.parent_id === form.department_id);

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setFailures(["The photo is larger than 5 MB."]); window.scrollTo({ top: 0 }); return; }
    try { set("photo", await shrinkPhoto(file)); } catch { setFailures(["That photo could not be read. Choose a JPG or PNG."]); window.scrollTo({ top: 0 }); }
  };
  const saveDraft = () => {
    const safe = Object.fromEntries(Object.entries(form).filter(([key]) => !SECRET_KEYS.includes(key)));
    try {
      window.localStorage.setItem(draftKey, JSON.stringify({ form: safe, same, family: family.map(({ aadhaar: _aadhaar, ...row }) => row), nominees, jobs, education, assets, leaveRows }));
      setDraftNote("Draft saved in this browser. ID numbers, bank account, photo and files are not kept.");
    } catch { setDraftNote("The draft could not be saved in this browser."); }
    window.scrollTo({ top: 0 });
  };

  const proofType = (key: string) => {
    const usable = refs.documentTypes.filter((type) => applies(type, form.employment_type!));
    return key === "other" ? usable.find((type) => type.id === otherType) : usable.find((type) => PROOFS[key]!.test(type.name));
  };
  const canUpload = Boolean(session.user?.permissionCodes?.includes("hrms.documents.upload"));
  const upload = (key: string, label: string) => {
    const type = proofType(key);
    const formats = String(type?.allowed_formats ?? "").split(/[,\n;]/).map((value) => value.trim().toLowerCase()).filter(Boolean);
    const disabled = !type || !canUpload;
    return <label className={`ae-upload${disabled ? " is-off" : ""}`} title={disabled ? (canUpload ? "Add a matching document type first" : "You cannot upload documents") : undefined}>
      <Upload size={12} aria-hidden="true" /><span>{files[key]?.name ?? "Upload"}</span>
      <input type="file" aria-label={`Upload ${label}`} disabled={disabled} accept={formats.map((value) => `.${value}`).join(",") || ".pdf,.jpg,.jpeg,.png"} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || !type) return;
        if (file.size > Number(type.max_size_mb) * 1024 * 1024) { setFailures([`${file.name} is larger than ${type.max_size_mb} MB.`]); window.scrollTo({ top: 0 }); return; }
        setFiles((current) => ({ ...current, [key]: file }));
      }} />
    </label>;
  };

  const table = (name: string, rows: Row[], setRows: (rows: Row[]) => void, addLabel: string, columns: { key: string; label: string; type?: string; options?: readonly (readonly [string, string])[] }[]) => (
    <>
      <div className="ae-subhead"><h3>{name}</h3><button type="button" className="ae-button" onClick={() => setRows([...rows, {}])}><Plus size={13} />{addLabel}</button></div>
      <div className="ae-table"><table>
        <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}<th><span className="ae-sr">Remove</span></th></tr></thead>
        <tbody>
          {rows.map((row, index) => <tr key={index}>{columns.map((column) => {
            const props = { "aria-label": `${column.label} ${index + 1}`, value: row[column.key] ?? "", onChange: (event: { target: { value: string } }) => setRows(rows.map((item, i) => i === index ? { ...item, [column.key]: event.target.value } : item)) };
            return <td key={column.key}>{column.options ? <select {...props}><option value="">Select</option>{column.options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
              : <input {...props} type={column.type ?? "text"} />}</td>;
          })}<td><button type="button" className="ae-remove" aria-label={`Remove ${name} row ${index + 1}`} onClick={() => setRows(rows.filter((_, i) => i !== index))}><X size={14} /></button></td></tr>)}
          {!rows.length && <tr><td colSpan={columns.length + 1} className="ae-empty">No rows added.</td></tr>}
        </tbody>
      </table></div>
    </>
  );

  const geography = (prefix: "current" | "permanent") => {
    const locked = prefix === "permanent" && same;
    const from = locked ? "current" : prefix;
    const code = form[`${from}_country_code`]!;
    const field = (label: string, name: string, props: Record<string, unknown> = {}) => {
      const key = `${prefix}_${name}`;
      return Label(label, key, <input {...props} disabled={locked} aria-invalid={invalid(key)} value={form[`${from}_${name}`]} onChange={(event) => set(key, event.target.value)} />);
    };
    return <fieldset className="ae-address">
      <legend>{prefix === "current" ? "Current address" : "Permanent address"}</legend>
      {prefix === "permanent" && <label className="ae-same"><input type="checkbox" checked={same} onChange={(event) => setSame(event.target.checked)} />Same as current</label>}
      <div className="ae-pair">
        <div className="ae-wide">{field("Address line 1", "line1", { maxLength: 250, placeholder: "House / flat no., building, street" })}</div>
        <div className="ae-wide">{field("Address line 2", "line2", { maxLength: 249, placeholder: "Area, landmark" })}</div>
        {field("City", "city", { maxLength: 120 })}
        {field("District", "district", { maxLength: 120 })}
        {Label("Country", `${prefix}_country_code`, <select disabled={locked} aria-invalid={invalid(`${prefix}_country_code`)} value={code}
          onChange={(event) => setForm((current) => ({ ...current, [`${prefix}_country_code`]: event.target.value, [`${prefix}_state`]: "" }))}>
          <option value="">Select</option>{!countries.some((item) => item.code === code) && code && <option value={code}>{code === "IN" ? "India" : code}</option>}
          {countries.map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}
        </select>)}
        {states[code]?.length ? Label("State", `${prefix}_state`, <select disabled={locked} aria-invalid={invalid(`${prefix}_state`)} value={form[`${from}_state`]} onChange={(event) => set(`${prefix}_state`, event.target.value)}>
          <option value="">Select</option>{states[code]!.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
        </select>) : field("State", "state", { maxLength: 120 })}
        {field("PIN code", "postal_code", { maxLength: 20 })}
      </div>
    </fieldset>;
  };

  const jump = (index: number) => {
    setStep(index);
    setOpen(SECTIONS.map((_, i) => i === index));
    window.setTimeout(() => document.getElementById(`ae-section-${index}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const issues = validate();
  const any = (...keys: string[]) => keys.some((key) => Boolean(form[key]?.trim()));
  /** A step is ticked once its required fields are valid, or an optional step has something in it. */
  const started = [
    true,
    any("company_id", "department_id", "designation_id", "location_id", "employee_category_id", "skill_option_id", "manager_id", "grade", "source_of_hire"),
    true, any("uan", "pf_number", "esi_number", "pf_joining_date", "previous_pf_member", "eps_eligible", "vpf_percent", "esi_dispensary", "pt_state", "pt_joining_date", "lwf_state", "lwf_joining_date", "gratuity_applicable", "tax_regime"),
    true, any("salary_structure_id", "monthly_gross"),
    any("shift", "weekly_off", "device_id", "attendance_capture", "attendance_rule", "overtime_eligible", "holiday_calendar") || Object.values(leaveRows).some((row) => row.start && row.balance),
    family.length + nominees.length > 0, assets.length > 0, jobs.length + education.length > 0,
    foreign ? any("visa_type", "visa_number", "frro_number", "coc_number") : Boolean(form.first_name) && !issues.some((item) => item.section === 0),
  ];
  const complete = SECTIONS.map((_, index) => started[index]! && !loading && !issues.some((item) => item.section === index));

  const section = (index: number, children: ReactNode, note?: string) => (
    <section className="ae-card" id={`ae-section-${index}`} key={index}>
      <h2>
        <button type="button" aria-expanded={open[index]} aria-controls={`ae-body-${index}`} onClick={() => { setStep(index); setOpen(open.map((value, i) => i === index ? !value : value)); }}>
          <i className={complete[index] ? "is-done" : undefined}>{complete[index] ? <Check size={14} aria-label="Completed" /> : index + 1}</i><span>{TITLES[index]}</span>{note && <em>{note}</em>}
          {problems.some((item) => item.section === index) && <strong>Needs attention</strong>}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </h2>
      <div className="ae-body" id={`ae-body-${index}`} hidden={!open[index]}>
        {children}
      </div>
    </section>
  );

  if (done) return <div className="ae-page">
    <section className="ae-card ae-done" role="status"><h1>Employee added</h1><p>{done}</p>
      <div><Link className="ae-button is-primary" href="/employees">View employees</Link><button type="button" className="ae-button" onClick={() => onAgain("")}>Add another</button></div>
    </section>
  </div>;

  const nameMismatch = form.account_holder!.trim() && fullName && form.account_holder!.trim().toLowerCase() !== fullName.toLowerCase();
  const checks: [string, boolean | null][] = [
    ["Bank account name matches the employee name", form.account_holder && fullName ? !nameMismatch : null],
    ["PAN and IFSC formats valid", form.pan && form.ifsc ? /^[A-Z]{5}\d{4}[A-Z]$/i.test(form.pan) && /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(form.ifsc) : null],
    ["Age 18 or above on date of joining", form.date_of_birth && form.hire_date ? addMonths(form.date_of_birth, 216) <= form.hire_date : null],
    ["Nominee shares add up to 100%", nominees.length ? nomineeTotal === 100 : null],
    ["Basic + DA is at least 50% of gross", wageShare(breakup) === null ? null : wageShare(breakup)! >= 0.5],
  ];

  return <div className="ae-page">
    <header className="ae-title">
      <p><Link href="/employees">Employees</Link> / Add employee</p>
      <h1>Add Employee</h1>
    </header>
    <nav className="ae-chips" aria-label="Form sections">
      {SECTIONS.map((label, index) => <button type="button" key={label} className={complete[index] ? "is-done" : undefined} aria-current={step === index ? "step" : undefined} onClick={() => jump(index)}>
        <i>{complete[index] ? <Check size={11} aria-label="Completed" /> : index + 1}</i> {label}
      </button>)}
      <button type="button" className="ae-toggle-all" onClick={() => setOpen(SECTIONS.map(() => !open.every(Boolean)))}>{open.every(Boolean) ? "Collapse all" : "Expand all"}</button>
    </nav>
    {banner && <p className="success-banner" role="status">{banner}</p>}
    {draftNote && <p className="success-banner" role="status">{draftNote} <button type="button" className="ae-link" onClick={() => { window.localStorage.removeItem(draftKey); onAgain(""); }}>Discard draft</button></p>}
    {refError && <p className="error-banner" role="alert">{refError}</p>}
    {failures.length > 0 && <div className="error-banner" role="alert">
      <strong>{createdId ? "The employee was created, but some details were not saved. Fix them and submit again." : "The employee was not saved."}</strong>
      <ul>{failures.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>}

    <form onSubmit={(event) => void submit(event)} noValidate>
      <section className="ae-card ae-method">
        <div className="ae-subhead"><h3>How do you want to add this employee?</h3><Link href="/upload">Bulk import from Excel</Link></div>
        <div>
          <label className="is-selected"><input type="radio" name="method" checked readOnly /><span>Fill manually<small>Type details into the form below</small></span></label>
          <label><input type="radio" name="method" disabled /><span>Autofill from documents<small>{NOT_YET}</small></span></label>
          <label><input type="radio" name="method" disabled /><span>Send self-onboarding link<small>{NOT_YET}</small></span></label>
        </div>
      </section>

      {section(0, <div className="ae-basic">
        <div className="ae-photo">
          <label>
            {form.photo ? <img src={form.photo} alt="Employee photo" /> : <span>Upload photo</span>}
            <input type="file" aria-label="Upload photo" accept="image/jpeg,image/png" onChange={(event) => { void choosePhoto(event.target.files?.[0]); event.target.value = ""; }} />
          </label>
          {form.photo ? <button type="button" className="ae-link" onClick={() => set("photo", "")}>Remove photo</button> : <small>JPG, PNG · Max 5 MB</small>}
        </div>
        <div className="ae-grid">
          <div className="ae-row">{input("Employee ID", "employee_code", { maxLength: 40 }, "Must be unique")}</div>
          {select("Salutation", "title", pairs(["Mr.", "Ms.", "Mrs.", "Dr.", "Prof."]), null)}
          {input("First name", "first_name", { maxLength: 80, placeholder: "As per Aadhaar" })}
          {input("Middle name", "middle_name", { maxLength: 80 })}
          {input("Last name", "last_name", { maxLength: 80 })}
          {input("Father's / Spouse name", "guardian_name", { maxLength: 160, placeholder: "Required for PF & ESI" })}
          {select("Relation", "guardian_relation", pairs(["Father", "Spouse"]), null)}
          {select("Gender", "gender", [["male", "Male"], ["female", "Female"], ["transgender", "Transgender"], ["non_binary", "Non-binary"], ["prefer_not_to_say", "Prefer not to say"]])}
          {input("Date of birth", "date_of_birth", { type: "date", max: today() })}
          {input("Date of joining", "hire_date", { type: "date" })}
          {select("Employment type", "employment_type", EMPLOYMENT, null)}
          {input("Nick name", "nick_name", { maxLength: 160 })}<span />
          {select("Marital status", "marital_status", [["single", "Single"], ["married", "Married"], ["divorced", "Divorced"], ["widowed", "Widowed"], ["prefer_not_to_say", "Prefer not to say"]])}
          {select("Blood group", "blood_group", pairs(BLOOD))}
          {select("Nationality", "nationality", pairs(["Indian", "Nepali", "Bhutanese", "Other"]), null)}
          {select("Differently abled", "differently_abled", YES_NO)}
        </div>
      </div>)}

      {section(1, <>
        <div className="ae-grid">
          <label className="ae-field"><span>Effective from</span><input type="date" value={form.work_effective_from || form.hire_date} onChange={(event) => set("work_effective_from", event.target.value)} /><small>Defaults to date of joining</small></label>
          {select("Designation", "designation_id", named(designations))}
          {choose("Grade / level", "grade", inCompany(refs.grades), refs.grades.length ? undefined : "Add grades in Organisation masters")}
          {select("Company / legal entity", "company_id", refs.companies.map((item) => [item.id, item.legal_name ?? item.code] as const), "Select", changeCompany)}
          {select("Department", "department_id", named(departments))}
          {subDepartments.length ? select("Sub-department", "sub_department", subDepartments.map((item) => [item.name, item.name] as const)) : input("Sub-department", "sub_department", { maxLength: 160 })}
          {select("Work location", "location_id", named(locations))}
          {select("Employee category", "employee_category_id", named(refs.categories))}
          {choose("Skill category", "skill_option_id", refs.skills, "Decides the minimum wage rate")}
          {select("Reporting manager", "manager_id", managers.map((item) => [item.id, `${item.full_name} · ${item.employee_code}`] as const))}
          {choose("Functional manager", "functional_manager", managers.map((item) => ({ id: item.id, name: `${item.full_name} · ${item.employee_code}` })))}
          {select("Employee status", "status", [["active", "Active"], ["on_leave", "On leave"], ["terminated", "Terminated"]], null)}
          {select("Source of hire", "source_of_hire", pairs(["Direct", "Employee referral", "Job portal", "Consultancy", "Campus", "Internal transfer", "Other"]))}
          {Label("Role (system access)", "system_role", <select disabled={!owner} value={form.system_role} onChange={(event) => set("system_role", event.target.value)}>
            {SYSTEM_ROLES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>, owner ? undefined : "Only the Super Admin can change this")}
          {Label("Send portal invite", "portal_invite", <select disabled={!owner} value={form.portal_invite} onChange={(event) => set("portal_invite", event.target.value)}>
            <option value="no">No</option><option value="yes">Yes, email now</option>
          </select>, owner ? "Sends a password setup email" : "Only the Super Admin can send it")}
          {input("Probation (months)", "probation", { type: "number", min: 0, max: 60 })}
          <label className="ae-field"><span>Confirmation due</span><input type="date" value={confirmation} onChange={(event) => set("confirmation_date", event.target.value)} /><small>Auto-calculated, editable</small></label>
        </div>
        <div className="ae-subhead"><h3>Job history</h3><small>Later changes are recorded in employment history.</small></div>
        <div className="ae-table"><table>
          <thead><tr>{["Effective from", "Effective to", "Designation", "Department", "Location", "Reporting to", "Event"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
          <tbody><tr><td>{form.hire_date || "On joining"}</td><td>Present</td>
            <td>{designations.find((item) => item.id === form.designation_id)?.name ?? "—"}</td><td>{departments.find((item) => item.id === form.department_id)?.name ?? "—"}</td>
            <td>{locations.find((item) => item.id === form.location_id)?.name ?? "—"}</td><td>{managers.find((item) => item.id === form.manager_id)?.full_name ?? "—"}</td><td><mark>Joining</mark></td></tr></tbody>
        </table></div>
      </>, "Effective-dated · history kept")}

      {section(2, <>
        <div className="ae-grid">
          {input("Mobile number", "phone", { type: "tel", maxLength: 40, placeholder: "+91 98765 43210" })}
          {input("Alternate mobile", "alternate_mobile", { type: "tel", maxLength: 40 })}
          {input("Personal email", "personal_email", { type: "email", maxLength: 254 })}
          {input("Official email", "work_email", { type: "email", maxLength: 254 }, "Used for the employee login")}
          {input("Emergency contact name", "emergency_contact_name", { maxLength: 160 })}
          {select("Relation", "emergency_contact_relationship", pairs(RELATIONS))}
          {input("Emergency mobile", "emergency_contact_phone", { type: "tel", maxLength: 40 })}
        </div>
        <div className="ae-two">{geography("current")}{geography("permanent")}</div>
      </>)}

      {section(3, <>
        <div className="ae-two">
          <fieldset className="ae-address"><legend>Provident Fund (EPF)</legend><div className="ae-pair">
            {input("UAN", "uan", { maxLength: 20, placeholder: "12-digit UAN" })}{input("PF member ID", "pf_number", { maxLength: 40 })}
            {input("PF joining date", "pf_joining_date", { type: "date" })}{select("Previous PF member", "previous_pf_member", YES_NO)}
            {select("EPS (pension) eligible", "eps_eligible", YES_NO)}{input("VPF %", "vpf_percent", { type: "number", min: 0, max: 100, step: "0.01" })}
          </div></fieldset>
          <fieldset className="ae-address"><legend>ESI</legend><div className="ae-pair">
            {input("ESI IP number", "esi_number", { maxLength: 40 })}{input("ESI dispensary", "esi_dispensary", { maxLength: 160 })}
          </div></fieldset>
        </div>
        <fieldset className="ae-address"><legend>PT, LWF & gratuity</legend><div className="ae-pair">
          {stateField("PT state", "pt_state")}{input("PT joining date", "pt_joining_date", { type: "date" })}
          {stateField("LWF state", "lwf_state")}{input("LWF joining date", "lwf_joining_date", { type: "date" })}
          {select("Gratuity applicable", "gratuity_applicable", YES_NO)}{select("Tax regime", "tax_regime", [["new", "New regime"], ["old", "Old regime"]])}
        </div></fieldset>
      </>)}

      {section(4, <>
        <div className="ae-table"><table className="ae-kyc">
          <thead><tr><th>Document type</th><th>Document number</th><th>Name as per document</th><th>Other details</th><th>Proof</th></tr></thead>
          <tbody>
            {([["aadhaar", "Aadhaar", "XXXX XXXX 1234", 14], ["pan", "PAN", "ABCDE1234F", 10]] as const).map(([key, label, placeholder, max]) => <tr key={key}>
              <td>{label} <b>*</b></td>
              <td><input aria-label={`${label} number`} autoComplete="off" maxLength={max} placeholder={placeholder} aria-invalid={invalid(key)} value={form[key]} onChange={(event) => set(key, event.target.value)} /></td>
              <td>{extraInput(`Name as per ${label}`, `${key}_name`, { maxLength: 160 })}</td><td>—</td><td>{upload(key, label)}</td>
            </tr>)}
            <tr>
              <td>Bank account <b>*</b></td>
              <td><input aria-label="Bank account number" autoComplete="off" maxLength={34} placeholder="Account number" aria-invalid={invalid("account_number")} value={form.account_number} onChange={(event) => set("account_number", event.target.value)} /></td>
              <td><input aria-label="Account holder name" maxLength={160} placeholder="Account holder name" value={form.account_holder} onChange={(event) => set("account_holder", event.target.value)} /></td>
              <td><div className="ae-pair">
                <input aria-label="IFSC" maxLength={11} placeholder="IFSC *" aria-invalid={invalid("ifsc")} value={form.ifsc} onChange={(event) => set("ifsc", event.target.value.toUpperCase())} />
                <input aria-label="Bank name" maxLength={120} placeholder="Bank name" value={form.bank_name} onChange={(event) => set("bank_name", event.target.value)} />
              </div></td>
              <td>{upload("bank", "bank proof")}</td>
            </tr>
            {([["passport", "Passport"], ["licence", "Driving licence"], ["voter", "Voter ID"]] as const).map(([key, label]) => <tr key={key}>
              <td>{label}</td><td>{extraInput(`${label} number`, `${key}_number`, { maxLength: key === "licence" ? 30 : 20 })}</td><td>{extraInput(`Name as per ${label}`, `${key}_name`, { maxLength: 160 })}</td><td>—</td><td>{upload(key, label)}</td>
            </tr>)}
          </tbody>
        </table></div>
        <div className="ae-subhead"><h3>Other documents</h3><Link href="/masters/document-types">Manage document types</Link></div>
        <div className="ae-docs">
          {([["appointment", "Appointment letter", "Signed copy"], ["education", "Education", "Certificates, marksheets"], ["experience", "Experience", "Relieving / experience letter"]] as const).map(([key, label, help]) =>
            <div key={key}><strong>{label}<small>{help}</small></strong>{upload(key, label)}</div>)}
          <div><strong>Others<select aria-label="Other document type" value={otherType} onChange={(event) => { setOtherType(event.target.value); setFiles((current) => { const next = { ...current }; delete next.other; return next; }); }}>
            <option value="">Select type</option>{refs.documentTypes.filter((type) => applies(type, form.employment_type!)).map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
          </select></strong>{upload("other", "other document")}</div>
        </div>
      </>)}

      {section(5, payroll ? <>
        <div className="ae-grid">
          {select("Pay structure template", "salary_structure_id", inCompany(refs.structures).filter((item) => item.status === "active").map((item) => [item.id, item.grade_name ? `${item.grade_name} · ${item.name}` : item.name] as const))}
          <label className="ae-field"><span>Effective from</span><input type="date" value={form.pay_effective_from || form.hire_date} onChange={(event) => set("pay_effective_from", event.target.value)} /></label>
          <label className="ae-field"><span>Monthly gross (₹)</span><input type="number" min="0" step="0.01" value={form.monthly_gross || (breakup.gross ?? "")} onChange={(event) => set("monthly_gross", event.target.value)} /></label>
          {input("Annual CTC (₹)", "annual_ctc", { type: "number", min: 1, step: "0.01" })}
        </div>
        <PayBreakup state={breakup} />
      </> : <p className="ae-note">Payroll is not enabled for this workspace.</p>)}

      {section(6, <>
        <div className="ae-grid">
          {choose("Shift", "shift", refs.shifts, refs.shifts.length ? "Assigned from date of joining" : "Add shifts in Work schedule")}
          {choose("Weekly off", "weekly_off", refs.weeklyOffs, refs.weeklyOffs.length ? undefined : "Add policies in Work schedule")}
          {input("Biometric / device code ID", "device_id", { maxLength: 60 })}
          {select("Attendance capture", "attendance_capture", pairs(["Biometric", "Web", "Mobile", "Manual"]))}
          {input("Attendance rule", "attendance_rule", { maxLength: 160 })}
          {select("Overtime eligible", "overtime_eligible", YES_NO)}
          {choose("Holiday calendar", "holiday_calendar", refs.calendars, refs.calendars.length ? undefined : "Add calendars in Work schedule")}
        </div>
        <div className="ae-subhead"><h3>Leave rule / policy</h3></div>
        {refs.leaveTypes.length ? <div className="ae-table"><table><thead><tr><th>Leave type</th><th>Accrual start date</th><th>Opening balance (days)</th></tr></thead><tbody>
          {refs.leaveTypes.map((type) => <tr key={type.id}><td>{type.name}</td>
            <td><input type="date" aria-label={`${type.name} accrual start date`} value={leaveRows[type.id]?.start ?? ""} onChange={(event) => setLeaveRows({ ...leaveRows, [type.id]: { ...leaveRows[type.id], start: event.target.value } })} /></td>
            <td><input type="number" min="0" step="0.25" aria-label={`${type.name} opening balance`} value={leaveRows[type.id]?.balance ?? ""} onChange={(event) => setLeaveRows({ ...leaveRows, [type.id]: { ...leaveRows[type.id], balance: event.target.value } })} /></td></tr>)}
        </tbody></table></div> : <p className="ae-note">{leave ? "No leave policies are set up yet." : "Leave is not enabled for this workspace."}</p>}
      </>)}

      {section(7, <>
        {table("Family members", family, setFamily, "Add member", [
          { key: "name", label: "Name" }, { key: "relationship", label: "Relationship", options: pairs(RELATIONS) }, { key: "date_of_birth", label: "Date of birth", type: "date" },
          { key: "gender", label: "Gender", options: [["male", "Male"], ["female", "Female"], ["transgender", "Transgender"]] }, { key: "aadhaar", label: "Aadhaar" },
          { key: "dependent", label: "Dependent", options: [["yes", "Yes"], ["no", "No"]] }, { key: "esi_cover", label: "ESI / GMC", options: pairs(["Covered", "Not covered"]) },
        ])}
        <p className="ae-note">The father's / spouse name from section 1 is saved here automatically.</p>
        {table("Nominees", nominees, setNominees, "Add nominee", [
          { key: "name", label: "Nominee" }, { key: "relationship", label: "Relationship", options: pairs(RELATIONS) }, { key: "applies_to", label: "Applies to", options: pairs(["EPF", "EPS", "Gratuity", "ESI", "All"]) },
          { key: "share_percent", label: "Share %", type: "number" }, { key: "guardian", label: "Guardian (if minor)" }, { key: "form", label: "Form" },
        ])}
        {nominees.length > 0 && <p className="ae-note">Total share: <strong>{nomineeTotal}</strong></p>}
      </>)}

      {section(8, <>
        {table("Assets issued", assets, setAssets, "Issue asset", [
          { key: "type", label: "Asset type" }, { key: "model", label: "Make / model" }, { key: "serial", label: "Serial / asset tag" }, { key: "issued_on", label: "Issued on", type: "date" },
          { key: "condition", label: "Condition", options: pairs(["New", "Good", "Used"]) }, { key: "returnable", label: "Returnable", options: pairs(["Yes", "No"]) },
          { key: "value", label: "Value (₹)", type: "number" }, { key: "acknowledgement", label: "Acknowledgement", options: pairs(["Pending", "Acknowledged"]) },
        ])}
        {assets.length > 0 && <p className="ae-note">{assets.length} asset(s) · ₹{assets.reduce((sum, row) => sum + Number(row.value || 0), 0).toLocaleString("en-IN")}</p>}
        <div className="ae-grid ae-after">
          {input("Issued by", "assets_issued_by", { maxLength: 160 })}{input("Recovery from F&F if not returned", "assets_recovery", { maxLength: 160 })}{input("Remarks", "assets_remarks", { maxLength: 500 })}
        </div>
      </>)}

      {section(9, <>
        {table("Previous employment", jobs, setJobs, "Add row", [
          { key: "employer_name", label: "Company" }, { key: "job_title", label: "Job title" }, { key: "from", label: "From", type: "month" }, { key: "to", label: "To", type: "month" },
          { key: "pf_member_id", label: "Previous PF member ID" }, { key: "description", label: "Job description" },
        ])}
        {table("Education", education, setEducation, "Add row", [
          { key: "institution", label: "Institute / university" }, { key: "level", label: "Level" }, { key: "qualification", label: "Degree / diploma" }, { key: "specialization", label: "Specialisation" },
          { key: "year_of_passing", label: "Year of completion" }, { key: "grade", label: "Grade / %" },
        ])}
      </>)}

      {section(10, foreign ? <div className="ae-grid">
        {input("Visa type", "visa_type", { maxLength: 60 })}{input("Visa number", "visa_number", { maxLength: 40 })}{input("Visa expiry", "visa_expiry", { type: "date" })}
        {input("FRRO registration number", "frro_number", { maxLength: 40 })}{input("FRRO valid until", "frro_valid_until", { type: "date" })}
        {input("Certificate of Coverage number", "coc_number", { maxLength: 40 })}{input("CoC issuing country", "coc_country", { maxLength: 120 })}{input("CoC valid until", "coc_valid_until", { type: "date" })}
      </div> : <p className="ae-note">Not required for Indian, Nepali or Bhutanese nationals. Choose another nationality in section 1 to add visa details.</p>, "Only for nationals other than India, Nepal & Bhutan")}

      <section className="ae-card ae-checks">
        <div className="ae-subhead"><h3>Pre-submit checks</h3><small>{checks.filter(([, ok]) => ok === true).length} passed · {checks.filter(([, ok]) => ok === false).length} to review</small></div>
        <ul>{checks.map(([label, ok]) => <li key={label} className={ok === true ? "is-ok" : ok === false ? "is-warning" : ""}>{ok === true ? "✓" : ok === false ? "!" : "–"} {label}</li>)}</ul>
      </section>

      {problems.length > 0 && <div className="error-banner ae-summary" role="alert">
        <strong>Please complete the following:</strong>
        <ul>{problems.map((item) => <li key={item.message}><button type="button" onClick={() => jump(item.section)}>{item.message}</button></li>)}</ul>
      </div>}
      <footer className="ae-actions">
        <span>Fields marked * are required.</span>
        <button type="button" className="ae-button" onClick={() => setLocation("/employees")}>{createdId ? "Close" : "Cancel"}</button>
        <button type="button" className="ae-button" disabled={busy || Boolean(createdId)} onClick={saveDraft}>Save draft</button>
        <button type="submit" data-again="true" className="ae-button" disabled={busy || loading}>Submit and new</button>
        <button type="submit" className="ae-button is-primary" disabled={busy || loading}>{busy ? "Saving…" : "Submit"}</button>
      </footer>
    </form>
  </div>;
}
