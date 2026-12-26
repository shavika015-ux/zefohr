import { api, apiResponse, downloadBlob } from "./api";

export type MasterAction = "view" | "create" | "edit" | "deactivate" | "import" | "export";
export type MasterRecord = {
  id: string; code: string; company_id?: string | null; name?: string | null; legal_name: string | null; trade_name: string | null;
  status: "draft" | "active" | "inactive"; is_active: boolean;
  registered_address: string | null; registered_country_code: string | null;
  financial_year_start_month: number | null; currency_code: string | null;
  date_format: string | null; timezone: string | null; legal_details_confirmed: boolean;
  effective_from: string | null; effective_to: string | null;
  created_at: string; updated_at: string; has_logo: boolean;
  registration_present: Record<string, boolean>;
  /** Profile fields: the keys are absent until the database has the columns. */
  website?: string | null; organization_type?: string | null; contact_person?: string | null;
  contact_number?: string | null; contact_email?: string | null; address_line1?: string | null;
  address_line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null;
};
export type MasterPageResult = { items: MasterRecord[]; total: number; page: number; page_size: number };
export type MasterFieldGuide = { field: string; label: string; requirement: "Required" | "Optional" | "Conditional"; notes: string };
export type MasterCapabilities = { permissions: Record<MasterAction, boolean>; ready: boolean; field_guide?: MasterFieldGuide[]; /** Server CURRENT_DATE (YYYY-MM-DD) used for company usability. */ validation_date?: string };
export type MasterDependencies = { total: number; items: { module: string; count: number; examples: { id: string; label: string }[] }[] };
export type MasterPreview = { valid: boolean; rows: { row: number; code: string; errors: string[] }[]; total: number };
export type MasterAudit = { id: string; action: string; created_at: string; actor_user_id: string; before_value: Record<string, unknown> | null; after_value: Record<string, unknown> | null; changed_fields?: string[] };
export type SeedCatalogueResult = { created: number; matched: number; skipped: number };
export type MasterReferenceKind = "departments" | "employees" | "business-units" | "cost-centers" | "employee-categories";
export type MasterReferenceOptions = { items: { id: string; label: string }[]; next_cursor: string | null };
const ctx = (companyId?: string) => companyId ? `?${new URLSearchParams({ company_id: companyId })}` : "";
const root = (master: string) => `/hrms/masters/${encodeURIComponent(master)}`;
export const masters = {
  meta: (master: string) => api<MasterCapabilities>(`${root(master)}/meta`),
  list: (master: string, query: URLSearchParams) => api<MasterPageResult>(`${root(master)}?${query}`),
  get: (master: string, id: string) => api<MasterRecord>(`${root(master)}/${id}`),
  create: (master: string, body: Record<string, unknown>) => api<MasterRecord>(root(master), { method: "POST", body: JSON.stringify(body) }),
  update: (master: string, id: string, body: Record<string, unknown>) => api<MasterRecord>(`${root(master)}/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  clone: (master: string, id: string, code: string, name?: string) => api<MasterRecord>(`${root(master)}/${id}/clone`, { method: "POST", body: JSON.stringify(name ? { code, name } : { code }) }),
  seedCatalogue: (master: string, companyId: string) => api<SeedCatalogueResult>(`${root(master)}/seed-catalogue`, { method: "POST", body: JSON.stringify({ company_id: companyId }) }),
  dependencies: (master: string, id: string) => api<MasterDependencies>(`${root(master)}/${id}/dependencies`),
  deactivate: (master: string, id: string) => api<MasterRecord>(`${root(master)}/${id}/deactivate`, { method: "POST", body: "{}" }),
  seed: (master: string) => api<SeedCatalogueResult>(`${root(master)}/seed-drafts`, { method: "POST", body: "{}" }),
  audit: (master: string, id: string) => api<{ items: MasterAudit[] }>(`${root(master)}/${id}/audit`),
  preview: (master: string, file: File, companyId?: string) => api<MasterPreview>(`${root(master)}/import/preview${ctx(companyId)}`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Media-Type": file.type || (file.name.endsWith(".csv") ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") } }),
  commitImport: (master: string, file: File, companyId?: string) => api<{ imported: number }>(`${root(master)}/import/commit${ctx(companyId)}`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Media-Type": file.type || (file.name.endsWith(".csv") ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") } }),
  uploadLogo: (master: string, id: string, file: File) => api<MasterRecord>(`${root(master)}/${id}/logo`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Media-Type": file.type } }),
  removeLogo: (master: string, id: string) => api<MasterRecord>(`${root(master)}/${id}/logo`, { method: "DELETE" }),
  logo: async (master: string, id: string) => (await apiResponse(`${root(master)}/${id}/logo`)).blob(),
  referenceOptions: (kind: MasterReferenceKind, companyId: string, search: string, cursor?: string) => {
    const query = new URLSearchParams({ kind, limit: "100" });
    if (companyId) query.set("company_id", companyId);
    if (search.trim()) query.set("search", search.trim());
    if (cursor) query.set("cursor", cursor);
    return api<MasterReferenceOptions>(`/hrms/core/department-options?${query}`);
  },
  download: async (master: string, kind: "template" | "export", format: "csv" | "xlsx", query?: URLSearchParams) => {
    const params = new URLSearchParams(query); params.set("format", format);
    const response = await apiResponse(`${root(master)}/${kind}?${params}`);
    downloadBlob(await response.blob(), `${master}-${kind}.${format}`);
  },
};
