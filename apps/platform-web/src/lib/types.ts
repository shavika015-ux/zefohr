export interface User {
  id: string;
  tenantId: string | null;
  workspaceName?: string | null;
  fullName: string;
  email: string;
  role: string;
  permissionCodes?: string[];
  accessProfileAssigned?: boolean;
  activeRoleCode?: string | null;
  availableRoles?: Array<{ code: string; name: string }>;
  enabledModules?: string[];
  /** Company setup step 11. Sent only for employee and manager logins. */
  portal?: { closed: boolean; leave_attendance: boolean };
}

/** True when the company takes no check-in, leave or correction from employees here. */
export const requestsOff = (user: User | null | undefined) => user?.portal?.leave_attendance === false;
export const REQUESTS_OFF = "Your company does not take check-in, leave or correction requests here. Contact HR.";

/**
 * The role that decides a person's home and navigation. Custom roles, and managers limited to
 * their own records, follow their type unless an employee type was also given the directory.
 */
export function effectiveRole(user: User | null | undefined) {
  if (user?.role === "manager") return "manager";
  if (user?.role === "employee" &&
    (user.activeRoleCode === "employee" || !user.permissionCodes?.includes("hrms.employees.view"))) return "employee";
  return user?.activeRoleCode ?? user?.role;
}

export interface Subscription {
  plan: { code: string; name: string };
  status: string;
  started_at: string | null;
  end_date: string | null;
  days_remaining: number | null;
  grace_ends_at: string | null;
  cancel_at_period_end: boolean;
  auto_renew: boolean;
  user_limit: number | null;
  active_users: number;
  over_limit_by: number;
  modules: string[];
  severity: "info" | "warning" | "critical";
}

export interface Payment {
  payment_id: string;
  date: string;
  plan: string;
  billing_period: string;
  amount_minor: number;
  tax_minor: number;
  total_minor: number;
  currency: string;
  status: string;
  method: string | null;
  invoice_no: string | null;
  test_mode?: boolean;
}

export interface PaymentDetail extends Payment {
  provider: string;
  provider_reference: string | null;
  failure_reason: string | null;
  period_start: string | null;
  period_end: string | null;
}

export interface PaymentPage {
  items: Payment[];
  next_cursor: string | null;
}

export function formatDate(value?: string | null) {
  if (!value) return "Not set";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not set" : new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
  }).format(date);
}

export function formatMoney(minor: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency, maximumFractionDigits: 2,
  }).format(minor / 100);
}

export const titleCase = (value: string) =>
  value.replace(/_/g, " ").replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

export const canViewBilling = (user: User | null) =>
  Boolean(user && ["owner", "admin"].includes(user.role));
