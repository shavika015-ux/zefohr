import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { MAX_MASTER_FILE_BYTES, masterWorkbook, parseMasterFile, type WorkbookFieldGuide } from "../master-files.js";
import type { CoreUser } from "./core.service.js";
import { CoreService } from "./core.service.js";
import { LocationExtensionsService } from "./location-extensions.service.js";
import {
  departmentCreateSchema,
  designationCreateSchema,
  employeeCreateSchema,
  locationCreateSchema,
} from "./core.schema.js";

export type CoreImportKind = "departments" | "designations" | "locations" | "employees";
export type CoreImportFormat = "csv" | "xlsx";

type Field = WorkbookFieldGuide & { kind?: "boolean" | "number" };
type Definition = {
  title: string;
  required: string[];
  fields: Field[];
  schema: z.ZodType;
};

const definitions: Record<CoreImportKind, Definition> = {
  departments: {
    title: "departments",
    required: ["name", "code"],
    schema: departmentCreateSchema,
    fields: [
      { field: "name", label: "Department name", requirement: "Required", notes: "Up to 120 characters." },
      { field: "code", label: "Department code", requirement: "Required", notes: "Unique code; letters, numbers, dots, hyphens, underscores, or slashes." },
      { field: "parent_id", label: "Parent department ID", requirement: "Optional", notes: "UUID of an active parent department in this workspace." },
      { field: "company_id", label: "Company ID", requirement: "Conditional", notes: "UUID from the Companies master. Use only when company-scoped fields are enabled." },
      { field: "department_head_id", label: "Department head employee ID", requirement: "Optional", notes: "UUID of an employee in this workspace; requires the approved organisation-fields schema." },
      { field: "business_unit_id", label: "Business unit ID", requirement: "Optional", notes: "UUID from Business Units in the same company; requires the approved organisation-fields schema." },
      { field: "cost_center_id", label: "Default cost center ID", requirement: "Optional", notes: "UUID from Cost Centers in the same company; requires the approved organisation-fields schema." },
      { field: "description", label: "Description", requirement: "Optional", notes: "Up to 2,000 characters." },
      { field: "effective_from", label: "Effective from", requirement: "Optional", notes: "Date in YYYY-MM-DD format." },
      { field: "effective_to", label: "Effective to", requirement: "Optional", notes: "Date in YYYY-MM-DD format; cannot precede the start date." },
    ],
  },
  designations: {
    title: "designations",
    required: ["name"],
    schema: designationCreateSchema,
    fields: [
      { field: "name", label: "Designation name", requirement: "Required", notes: "Up to 120 characters." },
      { field: "level", label: "Legacy level text", requirement: "Optional", notes: "Kept as entered; it is not automatically mapped to a grade." },
      { field: "company_id", label: "Company ID", requirement: "Conditional", notes: "UUID from the Companies master; required for structured designation references." },
      { field: "code", label: "Designation code", requirement: "Optional", notes: "Unique within its company when structured designation fields are enabled." },
      { field: "grade_id", label: "Grade ID", requirement: "Optional", notes: "UUID from Grades in the same company." },
      { field: "band_id", label: "Band ID", requirement: "Optional", notes: "UUID from Bands in the same company." },
      { field: "job_family_id", label: "Job family ID", requirement: "Optional", notes: "UUID from Job Families in the same company." },
      { field: "department_id", label: "Department ID", requirement: "Optional", notes: "UUID from Departments in the same company." },
      { field: "reporting_designation_id", label: "Reports to designation ID", requirement: "Optional", notes: "UUID of another designation in the same company." },
      { field: "is_managerial", label: "Managerial status", requirement: "Optional", notes: "Use true or false; blank leaves it unset.", kind: "boolean" },
    ],
  },
  locations: {
    title: "work locations",
    required: ["name", "country_code", "timezone"],
    schema: locationCreateSchema,
    fields: [
      { field: "name", label: "Location name", requirement: "Required", notes: "Up to 120 characters." },
      { field: "city", label: "City", requirement: "Optional", notes: "Use the city name from the geography master where available." },
      { field: "state", label: "State or region", requirement: "Optional", notes: "Use the state or region name from the geography master where available." },
      { field: "country_code", label: "Country code", requirement: "Required", notes: "Two-letter ISO country code, for example IN." },
      { field: "timezone", label: "Time zone", requirement: "Required", notes: "IANA time zone, for example Asia/Kolkata." },
      { field: "company_id", label: "Company ID", requirement: "Conditional", notes: "UUID from the Companies master; only use when the location extension schema is available." },
      { field: "code", label: "Location code", requirement: "Optional", notes: "Existing location-code master value, when that schema is enabled." },
      { field: "address", label: "Street address", requirement: "Optional", notes: "Up to 500 characters." },
      { field: "postal_code", label: "Postal code", requirement: "Optional", notes: "Up to 20 characters." },
      { field: "gst_state_code", label: "GST state code", requirement: "Optional", notes: "Two digits." },
      { field: "professional_tax_applicable", label: "Professional tax applicability", requirement: "Optional", notes: "Use true or false; leave blank until confirmed.", kind: "boolean" },
      { field: "is_head_office", label: "Head-office location", requirement: "Optional", notes: "Use true or false; defaults to false.", kind: "boolean" },
      { field: "latitude", label: "Latitude", requirement: "Optional", notes: "Decimal from -90 to 90; provide longitude as well.", kind: "number" },
      { field: "longitude", label: "Longitude", requirement: "Optional", notes: "Decimal from -180 to 180; provide latitude as well.", kind: "number" },
      { field: "contact_name", label: "Contact name", requirement: "Optional", notes: "Up to 160 characters." },
      { field: "contact_email", label: "Contact email", requirement: "Optional", notes: "Must be a valid email address." },
      { field: "contact_phone", label: "Contact phone", requirement: "Optional", notes: "Up to 40 characters." },
    ],
  },
  employees: {
    title: "employees",
    required: ["employee_code", "full_name", "work_email", "employment_type"],
    schema: employeeCreateSchema,
    fields: [
      { field: "employee_code", label: "Employee code", requirement: "Required", notes: "Unique employee identifier." },
      { field: "full_name", label: "Full name", requirement: "Required", notes: "Up to 160 characters." },
      { field: "work_email", label: "Work email", requirement: "Required", notes: "A pending employee login is created from this email; no setup email is sent by the import." },
      { field: "employment_type", label: "Employment type", requirement: "Required", notes: "Use full_time, part_time, contractor, or intern." },
      { field: "status", label: "Status", requirement: "Optional", notes: "Use active, on_leave, or terminated. Defaults to active." },
      { field: "phone", label: "Phone", requirement: "Optional", notes: "Up to 40 characters." },
      { field: "hire_date", label: "Hire date", requirement: "Optional", notes: "Date in YYYY-MM-DD format." },
      { field: "job_title", label: "Job title", requirement: "Optional", notes: "Up to 160 characters." },
      { field: "company_id", label: "Company ID", requirement: "Conditional", notes: "UUID from the Companies master; assignment permission is checked for each employee." },
      { field: "department_id", label: "Department ID", requirement: "Optional", notes: "UUID from Departments in the same company." },
      { field: "designation_id", label: "Designation ID", requirement: "Optional", notes: "UUID from Designations in the same company." },
      { field: "location_id", label: "Work location ID", requirement: "Optional", notes: "UUID from Work Locations in the same company." },
      { field: "manager_id", label: "Reporting manager employee ID", requirement: "Optional", notes: "UUID of an active employee in this workspace." },
    ],
  },
};

const kindSet = new Set<CoreImportKind>(["departments", "designations", "locations", "employees"]);
export function parseCoreImportKind(value: string): CoreImportKind {
  if (!kindSet.has(value as CoreImportKind)) throw new BadRequestException("Choose departments, designations, locations, or employees.");
  return value as CoreImportKind;
}

function toValue(field: Field, value: string): unknown {
  if (!value) return undefined;
  if (field.kind === "boolean") {
    if (value.toLowerCase() === "true") return true;
    if (value.toLowerCase() === "false") return false;
    return value;
  }
  if (field.kind === "number") return Number(value);
  return value;
}

function errorMessage(error: unknown): string {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (typeof response === "string") return response;
    if (response && typeof response === "object" && "message" in response) {
      const message = (response as { message?: unknown }).message;
      if (typeof message === "string") return message;
      if (Array.isArray(message)) return message.filter((item): item is string => typeof item === "string").join(" ");
    }
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return "A matching code, name, or email already exists. Existing records were not changed.";
  if (code === "23503" || code === "23514") return "A reference or company value is invalid for this workspace.";
  if (code === "42P01" || code === "42703") return "Some optional fields are waiting for their approved database migration.";
  return error instanceof Error ? error.message : "This row could not be imported.";
}

@Injectable()
export class CoreImportsService {
  constructor(
    @Inject(CoreService) private readonly core: CoreService,
    @Inject(LocationExtensionsService) private readonly locationExtensions: LocationExtensionsService,
  ) {}

  metadata(kind: CoreImportKind) {
    return { title: definitions[kind].title, fields: definitions[kind].fields, max_file_bytes: MAX_MASTER_FILE_BYTES, max_rows: 500 };
  }

  template(kind: CoreImportKind, format: CoreImportFormat) {
    const definition = definitions[kind];
    const fields = definition.fields;
    return masterWorkbook(
      fields.map(field => field.field),
      [],
      format,
      fields,
    ).then(bytes => ({ bytes, name: `${definition.title.replaceAll(" ", "-")}-template.${format}` }));
  }

  private async parse(kind: CoreImportKind, body: unknown, fileName: string) {
    const definition = definitions[kind];
    const file = await parseMasterFile(body, fileName);
    const fieldsByName = new Map(definition.fields.map(field => [field.field, field]));
    const unknown = file.headers.filter(header => !fieldsByName.has(header));
    if (unknown.length) throw new BadRequestException(`Unsupported column${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}.`);
    const missing = definition.required.filter(field => !file.headers.includes(field));
    if (missing.length) throw new BadRequestException(`Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);

    const seen = new Map<string, number>();
    const rows = file.rows.map(({ row, values }) => {
      const raw: Record<string, unknown> = {};
      file.headers.forEach((header, index) => {
        const field = fieldsByName.get(header);
        if (field) raw[header] = toValue(field, values[index] ?? "");
      });
      const parsed = definition.schema.safeParse(raw);
      const errors = parsed.success
        ? []
        : parsed.error.issues.map(issue => `${issue.path.join(".") || "row"}: ${issue.message}`);
      for (const field of definition.required) {
        if (raw[field] === undefined || raw[field] === null || String(raw[field]).trim() === "") {
          errors.push(`${field}: required value is blank.`);
        }
      }
      let uniqueKey = "";
      if (parsed.success) {
        const record = parsed.data as Record<string, unknown>;
        uniqueKey = kind === "employees" ? String(record.employee_code ?? "").toLowerCase()
          : kind === "departments" ? `${record.company_id ?? "unassigned"}|${String(record.code ?? "").toUpperCase()}`
          : kind === "designations" ? `${record.company_id ?? "unassigned"}|${String(record.code ?? record.name ?? "").toLowerCase()}`
          : [record.company_id, record.name, record.city, record.state, record.country_code].map(value => String(value ?? "").trim().toLowerCase()).join("|");
        if (uniqueKey && seen.has(uniqueKey)) errors.push(`Duplicates row ${seen.get(uniqueKey)} in this file.`);
        else if (uniqueKey) seen.set(uniqueKey, row);
      }
      return { row, payload: parsed.success && !errors.length ? parsed.data as Record<string, unknown> : null, errors };
    });
    return { digest: file.digest, total: rows.length, rows, valid: rows.length > 0 && rows.every(row => row.errors.length === 0) };
  }

  async preview(kind: CoreImportKind, body: unknown, fileName: string) {
    const { digest, total, rows, valid } = await this.parse(kind, body, fileName);
    return { digest, total, valid, rows };
  }

  async commit(kind: CoreImportKind, body: unknown, fileName: string, expectedDigest: string | undefined, user: CoreUser, ip: string) {
    const hasMasterCreate = user.permissionCodes
      ? user.permissionCodes.includes("hrms.masters.create")
      : user.accessProfileAssigned !== true && ["owner", "admin", "hr_admin"].includes(user.role);
    if (kind !== "employees" && !hasMasterCreate) {
      throw new ForbiddenException("You also need master-create permission to import these records.");
    }
    const { digest, rows, valid } = await this.parse(kind, body, fileName);
    if (!expectedDigest || expectedDigest !== digest) throw new ConflictException("The selected file changed after preview. Preview the file again before importing.");
    if (!valid) throw new BadRequestException({ message: "Review all row errors. No records were imported.", rows });

    const results: Array<{ row: number; status: "created" | "failed"; message?: string }> = [];
    for (const entry of rows) {
      try {
        const payload = entry.payload!;
        if (kind === "departments") await this.core.createDepartment(user, payload as never, ip);
        else if (kind === "designations") await this.core.createDesignation(user, payload as never, ip);
        else if (kind === "locations") await this.locationExtensions.create(user, payload as never, ip);
        else await this.core.createEmployee(user, payload as never, ip);
        results.push({ row: entry.row, status: "created" });
      } catch (error) {
        results.push({ row: entry.row, status: "failed", message: errorMessage(error) });
      }
    }
    return { imported: results.filter(result => result.status === "created").length, rows: results };
  }
}
