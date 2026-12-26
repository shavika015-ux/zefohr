import { MasterPage, type MasterConfig } from "../../../components/master-page";

const unknown = (text: string) => <span className="mp-unknown">{text}</span>;
const pill = (status: string) => <span className={`mp-status ${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>;

const reg = (name: string, label: string, hint: string, maxLength: number, placeholder: string) =>
  ({ name, label, type: "secret" as const, section: "registrations", hint, maxLength, placeholder });

export const companyMasterConfig: MasterConfig = {
  key: "companies",
  title: "Organization Details",
  singular: "company",
  description: "Manage verified legal company records for this workspace. Unknown details stay blank until verified.",
  sections: [
    { id: "identity", title: "Identity" },
    { id: "registrations", title: "Statutory registrations", note: "Write-only. Saved values are never displayed; only whether one is on file." },
    { id: "address", title: "Registered office" },
    { id: "settings", title: "Defaults" },
    { id: "lifecycle", title: "Status and validity" },
  ],
  fields: [
    { name: "code", label: "Company code", type: "text", section: "identity", maxLength: 40, upper: true, hint: "Letters, numbers, . _ / -" },
    { name: "legal_name", label: "Legal name", type: "text", section: "identity", maxLength: 200, hint: "Exactly as registered. Leave blank if not verified." },
    { name: "trade_name", label: "Trade name", type: "text", section: "identity", maxLength: 200 },
    reg("pan", "PAN", "Required to activate an Indian entity.", 10, "AAAAA9999A"),
    reg("tan", "TAN", "", 10, "AAAA99999A"),
    reg("cin", "CIN", "", 21, "U12345MH2020PTC123456"),
    reg("gstin", "GSTIN", "", 15, "27AAAAA9999A1Z5"),
    reg("pf_establishment_code", "PF establishment code", "", 60, ""),
    reg("esi_code", "ESI code", "", 60, ""),
    { name: "registered_address", label: "Registered address", type: "textarea", section: "address", maxLength: 1000, wide: true },
    { name: "registered_country_code", label: "Country", type: "country", section: "address", maxLength: 2, upper: true, hint: "Choose an active country from the Country master." },
    { name: "financial_year_start_month", label: "Financial year starts", type: "month", section: "settings" },
    { name: "currency_code", label: "Currency", type: "currency", section: "settings", maxLength: 3, upper: true },
    { name: "date_format", label: "Date format", type: "select", section: "settings", options: ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MMM-YYYY"].map((v) => ({ value: v, label: v })) },
    { name: "timezone", label: "Time zone", type: "timezone", section: "settings", maxLength: 80 },
    { name: "status", label: "Status", type: "select", section: "lifecycle", options: [{ value: "draft", label: "Draft" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive (use Deactivate)" }], hint: "Deactivate from the list after a dependency check." },
    { name: "effective_from", label: "Effective from", type: "date", section: "lifecycle" },
    { name: "effective_to", label: "Effective to", type: "date", section: "lifecycle" },
    { name: "legal_details_confirmed", label: "I have verified these legal details against registration documents", type: "checkbox", section: "lifecycle", wide: true },
  ],
  titleField: "legal_name",
  searchPlaceholder: "Search code or legal name",
  emptyHint: "Add each legal employer with its verified registration details. Unknown details stay blank and the record stays in draft.",
  inactiveWarning: "This is not an active legal employer. Do not use it for payroll or statutory filings until the details are verified and it is activated.",
  detailFlag: (r) => r.legal_details_confirmed ? null : <span className="mp-flag">Legal details not confirmed</span>,
  columns: [
    { key: "legal_name", label: "Legal name", sortField: "legal_name", render: (r) => r.legal_name ?? unknown("Legal name not provided") },
    { key: "trade_name", label: "Trade name", render: (r) => r.trade_name ?? <span className="mp-hint">—</span> },
    { key: "status", label: "Status", sortField: "status", render: (r) => pill(r.status) },
    { key: "legal_details_confirmed", label: "Legal details", render: (r) => r.legal_details_confirmed ? <span className="mp-flag ok">Confirmed</span> : <span className="mp-flag">Unconfirmed</span> },
    { key: "updated_at", label: "Updated", sortField: "updated_at", render: (r) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(r.updated_at)) },
  ],
  sorts: [
    { value: "code", label: "Code" }, { value: "legal_name", label: "Legal name" },
    { value: "status", label: "Status" }, { value: "updated_at", label: "Last updated" },
  ],
  logo: { maxBytes: 2 * 1024 * 1024, types: ["image/png", "image/jpeg", "image/svg+xml"] },
  seed: {
    label: "Create placeholder drafts",
    description: "Creates two draft company profiles with codes only, so setup can start. Legal name, registrations and address stay blank. Drafts are not legal employers and cannot be activated until real details are entered and confirmed. Only runs when no companies exist.",
  },
  cloneNote: "The clone copies defaults such as currency and time zone only. Legal name, registrations, logo and legal confirmation are not copied, and the clone starts as a draft. It is not a complete legal identity.",
  activationNote: "Activation needs legal name, registered address, country, financial year, currency, date format, time zone, confirmed legal details, and PAN for India. The server rejects activation if any are missing.",
};

export function CompanyMasterPage() {
  return <MasterPage config={companyMasterConfig} />;
}
