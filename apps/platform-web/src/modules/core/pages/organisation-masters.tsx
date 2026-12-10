import { MasterPage, type MasterColumn, type MasterConfig, type MasterField } from "../../../components/master-page";

const pill = (status: string) => <span className={`mp-status ${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
const date = (v: string) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(v));
const dash = <span className="mp-hint">—</span>;

const baseSections = [
  { id: "scope", title: "Company", note: "Each record belongs to one company. It cannot be moved after creation." },
  { id: "identity", title: "Identity" },
  { id: "lifecycle", title: "Status and validity" },
];
const policySection = { id: "policy", title: "Policy references", note: "Optional references only. Leave blank until your organisation has confirmed them. ZefoHR does not calculate pay, leave or benefits from these values." };

const baseFields = (singular: string): MasterField[] => [
  { name: "company_id", label: "Company", type: "company", section: "scope", wide: true, hint: "Only active companies within their effective dates are listed." },
  { name: "code", label: `${singular} code`, type: "text", section: "identity", maxLength: 40, upper: true, hint: "Letters, numbers, . _ / -" },
  { name: "name", label: `${singular} name`, type: "text", section: "identity", maxLength: 160 },
  { name: "description", label: "Description", type: "textarea", section: "identity", maxLength: 2000, wide: true },
  { name: "status", label: "Status", type: "select", section: "lifecycle", options: [{ value: "draft", label: "Draft" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive (use Deactivate)" }], hint: "Deactivate from the list after a dependency check." },
  { name: "effective_from", label: "Effective from", type: "date", section: "lifecycle" },
  { name: "effective_to", label: "Effective to", type: "date", section: "lifecycle" },
];
const policyFields: MasterField[] = [
  { name: "level", label: "Level", type: "integer", section: "identity", hint: "Whole number for ordering. Optional." },
  { name: "min_ctc", label: "Minimum CTC (INR, annual)", type: "decimal", section: "policy", money: true },
  { name: "max_ctc", label: "Maximum CTC (INR, annual)", type: "decimal", section: "policy", money: true },
  { name: "notice_period_days", label: "Notice period (days)", type: "integer", section: "policy" },
  { name: "probation_months", label: "Probation (months)", type: "integer", section: "policy" },
  { name: "leave_entitlement_group", label: "Leave entitlement group", type: "text", section: "policy", maxLength: 120, hint: "Reference label only. No leave is calculated." },
  { name: "travel_class", label: "Travel class", type: "text", section: "policy", maxLength: 120 },
  { name: "laptop_eligible", label: "Laptop eligibility", type: "tristate", section: "policy", yesNo: ["Eligible", "Not eligible"] },
  { name: "mediclaim_sum_insured", label: "Mediclaim sum insured (INR)", type: "decimal", section: "policy", money: true },
];
const baseSorts = [{ value: "code", label: "Code" }, { value: "name", label: "Name" }, { value: "status", label: "Status" }, { value: "updated_at", label: "Last updated" }];
const nameCol: MasterColumn = { key: "name", label: "Name", sortField: "name", render: (r) => (r.name as string | null) ?? <span className="mp-unknown">Name not provided</span> };
const tailCols: MasterColumn[] = [
  { key: "status", label: "Status", sortField: "status", render: (r) => pill(r.status) },
  { key: "updated_at", label: "Updated", sortField: "updated_at", render: (r) => date(r.updated_at) },
];
const levelCol: MasterColumn = { key: "level", label: "Level", sortField: "level", render: (r) => r.level == null ? dash : String(r.level) };

function simple(key: string, title: string, singular: string, description: string, seedCount: string): MasterConfig {
  return {
    key, title, singular, description, sections: baseSections, fields: baseFields(singular[0].toUpperCase() + singular.slice(1)),
    sorts: baseSorts, columns: [nameCol, ...tailCols], companyScoped: true, cloneName: true,
    searchPlaceholder: "Search code or name",
    emptyHint: `Add your own ${title.toLowerCase()} for a company, or top up from the reference catalogue.`,
    cloneNote: "The clone starts as a draft in the same company and copies the configured fields. Review it before activation.",
    seedCatalogue: { label: "Top up from catalogue", description: `Adds any of the ${seedCount} that are missing for the selected company, as active references. Existing records with the same code are left untouched. These are reference names only, not configured compensation or benefits.` },
  };
}
function graded(key: string, title: string, singular: string, description: string, seedCount: string): MasterConfig {
  const c = simple(key, title, singular, description, seedCount);
  return {
    ...c, sections: [baseSections[0], baseSections[1], policySection, baseSections[2]],
    fields: [...c.fields.slice(0, 3), policyFields[0], ...c.fields.slice(3), ...policyFields.slice(1)],
    sorts: [...baseSorts.slice(0, 2), { value: "level", label: "Level" }, ...baseSorts.slice(2)],
    columns: [nameCol, levelCol, ...tailCols],
    seedCatalogue: { label: "Top up from catalogue", description: `Adds any of the ${seedCount} that are missing for the selected company, as active references. Existing records are left untouched. They are not configured compensation or benefits: CTC, notice, probation, leave, travel, laptop and mediclaim fields stay blank.` },
  };
}

export const businessUnitConfig = simple("business-units", "Business units", "business unit", "Operating divisions within each company. Separate from departments and cost centres.", "5 reference business units");
export const jobFamilyConfig = simple("job-families", "Job families", "job family", "Groups of related roles, such as Engineering or Finance, per company.", "13 reference job families");
export const gradeConfig = graded("grades", "Grades", "grade", "Numbered grades (G1 to G12 style) per company. Grades are not mapped to bands.", "12 reference grades G1 to G12");
export const bandConfig = graded("bands", "Bands", "band", "Named career bands per company, kept separate from grades. No mapping is inferred.", "13 reference named bands");
export const costCenterConfig: MasterConfig = {
  key: "cost-centers",
  title: "Cost centers",
  singular: "cost center",
  description: "Company-scoped accounting references linked to a department. Budget and GL values remain blank until your finance team supplies them.",
  sections: [
    baseSections[0],
    { id: "identity", title: "Identity and mapping" },
    { id: "accounting", title: "Accounting references", note: "Optional codes only. No budgets or ledger mappings are assumed." },
    baseSections[2],
  ],
  fields: [
    baseFields("Cost center")[0]!,
    baseFields("Cost center")[1]!,
    baseFields("Cost center")[2]!,
    { name: "department_id", label: "Department", type: "reference", reference: "departments", section: "identity", wide: true, required: true, hint: "Select an active department in the same company." },
    { name: "owner_id", label: "Owner", type: "reference", reference: "employees", section: "identity", hint: "Optional active employee in the same company." },
    { name: "description", label: "Description", type: "textarea", section: "identity", maxLength: 2000, wide: true },
    { name: "budget_code", label: "Budget code", type: "text", section: "accounting", maxLength: 80, upper: true },
    { name: "gl_code", label: "GL code", type: "text", section: "accounting", maxLength: 80, upper: true },
    ...baseFields("Cost center").slice(4),
  ],
  sorts: baseSorts,
  columns: [
    nameCol,
    { key: "department_name", label: "Department" },
    ...tailCols,
  ],
  companyScoped: true,
  cloneName: true,
  searchPlaceholder: "Search code, name or accounting code",
  emptyHint: "Create cost centers only after confirming the department and company mapping.",
  cloneNote: "The clone starts as a draft in the same company. Review the department mapping before activating it.",
  activationNote: "A cost center can’t be deactivated while departments still use it as their default.",
};
export const documentTypesConfig: MasterConfig = {
  key: "document-types",
  title: "Document types",
  singular: "document type",
  description: "Manage the reference types employees can choose when HR uploads a document.",
  sections: [
    { id: "identity", title: "Document type" },
    { id: "rules", title: "Upload rules", note: "Standard types start optional, with no expiry requirement. Confirm your organisation’s requirements before changing these settings." },
    { id: "applicability", title: "Applicability", note: "Leave employee types blank to allow the type for every employee." },
    baseSections[2],
  ],
  fields: [
    { name: "code", label: "Type code", type: "text", section: "identity", maxLength: 40, upper: true, hint: "Letters, numbers, . _ / -" },
    { name: "name", label: "Document type name", type: "text", section: "identity", maxLength: 160, required: true },
    { name: "description", label: "Description", type: "textarea", section: "identity", maxLength: 2000, wide: true },
    { name: "mandatory", label: "Required document", type: "checkbox", section: "rules", hint: "A reference flag only. It does not block employee onboarding." },
    { name: "expiry_applicable", label: "Expiry date applies", type: "checkbox", section: "rules" },
    { name: "max_size_mb", label: "Maximum file size (MB)", type: "integer", section: "rules", hint: "Between 1 and 10 MB." },
    { name: "allowed_formats", label: "Allowed file formats", type: "textarea", section: "rules", wide: true, hint: "Enter comma-separated extensions: pdf, jpg, jpeg, png." },
    { name: "applicable_employee_types", label: "Employee types", type: "textarea", section: "applicability", wide: true, hint: "Comma-separated: full_time, part_time, contractor, intern. Leave blank for all." },
    { name: "status", label: "Status", type: "select", section: "lifecycle", options: [
      { value: "draft", label: "Draft" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive (use Deactivate)" },
    ], hint: "Deactivate from the list after checking linked employee documents." },
    { name: "effective_from", label: "Effective from", type: "date", section: "lifecycle" },
    { name: "effective_to", label: "Effective to", type: "date", section: "lifecycle" },
  ],
  sorts: baseSorts,
  columns: [
    { key: "code", label: "Code", sortField: "code" },
    nameCol,
    { key: "mandatory", label: "Required", render: (r) => r.mandatory ? "Yes" : "No" },
    { key: "expiry_applicable", label: "Expiry", render: (r) => r.expiry_applicable ? "Yes" : "No" },
    ...tailCols,
  ],
  companyScoped: false,
  cloneName: true,
  searchPlaceholder: "Search code or document type",
  emptyHint: "Add standard employee document types or create your own.",
  cloneNote: "The copy starts as a draft. Review its upload rules before activating it.",
  activationNote: "A type cannot be deactivated while employee documents still use it.",
  seed: {
    label: "Add standard document types",
    actionLabel: "Add standard types",
    description: "Adds the 17 standard employee document types without overwriting existing records. Existing matching types are retained. Defaults are optional, have no expiry requirement, and allow PDF/JPG/PNG up to 10 MB.",
    resultMessage: (result) => `${result.created} added, ${result.matched} existing types matched, ${result.skipped} already seeded. Existing records were not overwritten.`,
  },
};

export const BusinessUnitsPage = () => <MasterPage config={businessUnitConfig} />;
export const ReportingTypesPage = () => <MasterPage config={{
  ...simple("reporting-types", "Reporting types", "reporting type",
    "Company-scoped relationship types. Primary Manager is listed for reference; the existing Employee Master manager link remains authoritative.",
    "5 reporting relationship types"),
  activationNote: "Primary Manager is maintained through Employee Master. Other relationship types are used for additional reporting links.",
}} />;
export const JobFamiliesPage = () => <MasterPage config={jobFamilyConfig} />;
export const GradesPage = () => <MasterPage config={gradeConfig} />;
export const BandsPage = () => <MasterPage config={bandConfig} />;
export const CostCentersPage = () => <MasterPage config={costCenterConfig} />;
export const DocumentTypesPage = () => <MasterPage config={documentTypesConfig} />;
