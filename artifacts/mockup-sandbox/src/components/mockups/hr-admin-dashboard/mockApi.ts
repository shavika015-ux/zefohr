const dashboard = {
  summary: { employees: 9, active_employees: 9, new_hires_this_month: 0, departments: 2 },
  monthly_hires: Array.from({ length: 12 }, (_, index) => ({
    month: `2026-${String(index + 1).padStart(2, "0")}`,
    hires: index === 0 ? 9 : 0,
  })),
  department_distribution: [
    { name: "Engineering", employee_count: 8 },
    { name: "Operations", employee_count: 1 },
  ],
  recent_employees: [
    { id: "1", employee_code: "AZE002", full_name: "Isha Verma", job_title: "Lead", hire_date: null, created_at: "2026-12-09", department_name: "Engineering" },
    { id: "2", employee_code: "AZE001", full_name: "Aarav Sharma", job_title: "Lead", hire_date: null, created_at: "2026-12-08", department_name: "Engineering" },
    { id: "3", employee_code: "AZE005", full_name: "Meera Reddy", job_title: "Senior Technical Lead", hire_date: null, created_at: "2026-12-07", department_name: "Engineering" },
    { id: "4", employee_code: "AZE004", full_name: "Karthik Iyer", job_title: "Senior Technical Lead", hire_date: null, created_at: "2026-12-06", department_name: "Engineering" },
    { id: "5", employee_code: "AZE003", full_name: "Priya Nair", job_title: "Senior Technical Lead", hire_date: null, created_at: "2026-12-05", department_name: "Engineering" },
  ],
};

const attendance = {
  active_employees: 9,
  marked: 1,
  present: 1,
  absent: 0,
  half_day: 0,
  on_leave: 0,
};

const responses: Array<[string, unknown]> = [
  ["/hrms/core/dashboard", dashboard],
  ["/hrms/attendance/summary", attendance],
  ["/hrms/leave/calendar", { from: "2026-12-10", to: "2027-01-09", timezone: "Asia/Kolkata", items: [] }],
  ["/hrms/recruitment/candidates/summary", { total_candidates: 0, active_candidates: 0, interviews: 0, offers: 0, hired: 0, by_stage: [] }],
  ["/hrms/core/onboarding/summary", { total_tasks: 0, completed: 0, in_progress: 0, not_started: 0, overdue: 0 }],
  ["/hrms/payroll/runs", { items: [] }],
];

export async function api<T>(path: string): Promise<T> {
  const match = responses.find(([prefix]) => path.startsWith(prefix));
  if (!match) throw new Error(`No static preview response is configured for ${path}.`);
  return match[1] as T;
}
