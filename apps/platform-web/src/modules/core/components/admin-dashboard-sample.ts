import type { Payment, Subscription } from "../../../lib/types";
import type { Figures } from "./admin-charts";
import type { Row, Summary } from "./admin-dashboard";

/**
 * Made-up figures that fill the Admin dashboard exactly as in the approved design.
 *
 * They show on a local development server only, or in a demo build made with
 * VITE_DASHBOARD_SAMPLE=true. Any other build shows the workspace's own records.
 * Locally, open /platform/?data=real to see the real records.
 */
export const showsSample = () =>
  (import.meta.env.DEV || import.meta.env.VITE_DASHBOARD_SAMPLE === "true") && new URLSearchParams(window.location.search).get("data") !== "real";

const months = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`);
const headcount = [92, 94, 97, 101, 104, 106, 111, 115, 119, 122, 125, 128];
const logins = [70, 78, 84, 90, 95, 99, 101, 108, 113, 118, 120, 124];
const present = [112, 113, 114, 113, 112, 60, 57, 115, 115, 113, 41, 112, 110, 112];
const onLeave = [8, 8, 7, 8, 8, 6, 6, 8, 8, 8, 84, 9, 8, 8];

const figures: Figures = {
  headcount: months.map((month, index) => ({ month, employees: headcount[index]! })),
  logins: months.map((month, index) => ({ month, users: logins[index]! })),
  attendance: present.map((value, index) => ({ date: `2026-12-${15 + index}`, staff: 128, present: value, on_leave: onLeave[index]! })),
  pending: {
    total: 31,
    kinds: [
      { label: "Leave", value: 11, tone: "blue" }, { label: "Attendance regularization", value: 7, tone: "green" },
      { label: "Expense claims", value: 4, tone: "gold" }, { label: "Loans and advances", value: 3, tone: "violet" },
      { label: "Overtime", value: 2, tone: "red" },
    ],
    ages: [14, 9, 5, 3],
  },
  payroll: [4080000, 4160000, 4250000, 4380000, 4440000, 4800000].map((gross, index) => ({ month: months[6 + index]!, gross })),
  statutory: [{ name: "Mumbai office", percent: 80 }, { name: "Pune branch", percent: 85 }, { name: "Delhi office", percent: 100 }, { name: "Remote team", percent: 100 }],
  activity: [
    { text: "Salary template changed for Engineer L2", actor: "Priya Nair", at: "2 hours ago" },
    { text: 'Role "Payroll executive" created', actor: "Meera Nair", at: "yesterday" },
    { text: "Location Pune edited", actor: "Admin", at: "yesterday" },
    { text: "Employee Aarav Mehta salary revised", actor: "HR", at: "2 days ago" },
    { text: "3 users invited", actor: "Admin", at: "6 days ago" },
  ],
  upcoming: [
    { date: "2026-12-28", title: "Attendance lock", note: "Dec muster, 14 requests open", href: "/attendance-processing" },
    { date: "2026-12-31", title: "Pay day", note: "Run payroll by 29 Dec", href: "/payroll" },
    { date: "2027-01-15", title: "PF return", note: "Nov ECR, 128 members", href: "/company-setup" },
    { date: "2027-02-14", title: "Plan renewal", note: "Business plan, ₹ 38,400", href: "/subscription" },
  ],
  trends: {
    users: [96, 101, 107, 113, 119, 124, 128], setup: [43, 57, 64, 71, 79, 84, 86], gaps: [7, 7, 5, 5, 4, 4, 3, 3, 2],
    invites: [1, 3, 2, 4, 3, 2, 2], stuck: [3, 4, 3, 6, 9, 8, 7],
  },
  bank_missing: 2, probation_due: 4, storage_bytes: 34 * 1024 ** 3, storage_limit_bytes: 100 * 1024 ** 3,
  statutory_note: "PT, ESI, PF, LWF and holiday calendar complete",
  axes: { pending: ["16", "10", "5", "0"], attendance: ["140", "93", "46", "0"], payroll: ["53", "35", "18", "0"] },
};

const summary: Summary = {
  role_counts: { super_admin: 2, hr: 4, payroll: 2, managers: 21, employees: 99 },
  invites: { count: 2, roles: ["hr_admin", "payroll_admin"], oldest_days: 6 },
  locations: 4, missing_ptrc: [{ name: "Mumbai office", staff: 42 }], missing_esi: [{ name: "Pune branch", staff: 18 }], missing_calendar: [],
  no_approver: { requests: 7, staff: 7 }, salary_pending: 11, figures,
};

const rows: Row[] = [
  ["PTRC number missing", "Statutory", "Mumbai office has no PT registration number", "42 staff", "Fix", "/company-setup?step=3"],
  ["ESI branch code missing", "Statutory", "Pune branch cannot file ESI", "18 staff", "Fix", "/company-setup?step=3"],
  ["3 roles have no approver", "Workflows", "Leave requests stall without an approver", "7 staff", "Assign", "/reporting-structure"],
  ["2 invites not accepted", "Users", "HR and payroll invites sent 6 days ago", "2 users", "Resend", "/team"],
  ["Holiday calendar not set", "Attendance", "Delhi office uses the default calendar", "31 staff", "Set", "/company-setup?step=3"],
  ["Salary template pending", "Payroll", "11 employees have no salary template", "11 staff", "Assign", "/salary-details"],
  ["Bank details missing", "Payroll", "2 employees cannot be paid by bank transfer", "2 staff", "Fix", "/employees"],
  ["Leave policy 2027 pending", "Leave", "New year policy is not published yet", "128 staff", "Publish", "/leave-policies"],
  ["Probation reviews due", "HRMS", "4 confirmations fall due in January", "4 staff", "Open", "/employees"],
].map(([item, area, problem, affects, action, href]) => ({ item: item!, area: area!, problem: problem!, affects: affects!, action: action!, href: href! }));

const subscription: Subscription = {
  plan: { code: "business", name: "Business" }, status: "active", started_at: "2026-02-14T00:00:00Z", end_date: "2027-02-14T00:00:00Z", days_remaining: 48,
  grace_ends_at: null, cancel_at_period_end: false, auto_renew: true, user_limit: 150, active_users: 128, over_limit_by: 0,
  modules: ["hrms_core", "attendance", "leave", "payroll"], severity: "info",
};
const latest: Payment = {
  payment_id: "sample", date: "2026-02-14T00:00:00Z", plan: "Business", billing_period: "annual", amount_minor: 3840000, tax_minor: 0, total_minor: 3840000,
  currency: "INR", status: "paid", method: "Card ending 4821", invoice_no: null,
};

export const sampleDashboard = {
  summary, rows, subscription, latest,
  setup: { percent: 86, left: 2, rows: [["Company", "Done"], ["Locations", "2 gaps"], ["Salary rules", "Done"], ["First payroll", "Not run"]] },
};
