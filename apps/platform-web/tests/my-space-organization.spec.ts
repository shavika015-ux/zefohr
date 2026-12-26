import { test, expect, type Page } from "@playwright/test";

const employeeUser = {
  id: "employee-user",
  tenantId: "tenant-1",
  fullName: "Aarav Mehta",
  email: "aarav@example.test",
  role: "employee",
  activeRoleCode: "employee",
  permissionCodes: [
    "hrms.attendance.view",
    "hrms.attendance.punch",
    "hrms.leave.request",
    "hrms.employee_details.view",
  ],
  enabledModules: ["hrms_core", "attendance", "leave"],
};

const hrUser = {
  id: "hr-user",
  tenantId: "tenant-1",
  fullName: "Riya Sharma",
  email: "riya@example.test",
  role: "hr_admin",
  activeRoleCode: "hr_admin",
  workspaceName: "Northstar India",
  permissionCodes: ["hrms.employees.view"],
  enabledModules: ["hrms_core"],
};

const managerUser = {
  id: "manager-user",
  tenantId: "tenant-1",
  fullName: "Dev Malhotra",
  email: "dev@example.test",
  role: "manager",
  activeRoleCode: "manager",
  permissionCodes: ["hrms.attendance.view"],
  enabledModules: ["hrms_core", "attendance"],
};

async function configure(page: Page, user: typeof employeeUser | typeof hrUser | typeof managerUser, requested: string[]) {
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    requested.push(path);
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });

    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf-test" });
    if (path === "/hrms/notifications") return json({ unread_count: 0 });
    if (path === "/hrms/attendance/team") return json({
      work_date: "2026-12-24",
      timezone: "Asia/Kolkata",
      manager: { full_name: "Dev Malhotra" },
      summary: { active_employees: 0, marked: 0, present: 0, absent: 0, half_day: 0, on_leave: 0 },
      items: [],
    });
    if (path.startsWith("/hrms/attendance/submissions") || path.startsWith("/hrms/attendance/corrections")) return json({ items: [] });
    if (path === "/hrms/core/employees/me") return json({
      employee: {
        employee_code: "ZF-0148",
        full_name: "Aarav Mehta",
        job_title: "People Operations Analyst",
        department_name: "People",
        designation_name: "Analyst",
        location_name: "Pune",
        manager_name: "Riya Sharma",
        employment_type: "full_time",
        status: "active",
        hire_date: "2024-09-16",
      },
    });
    if (path === "/hrms/attendance/my") return json({
      timezone: "Asia/Kolkata",
      employee: { full_name: "Aarav Mehta" },
      records: [],
      corrections: [],
      today_punch: {
        sessions: [],
        completed_minutes: 0,
        completed_session_count: 0,
        open_session_started_at: null,
        approval_status: "not_submitted",
        approval_comment: null,
        missed_punch_out: false,
      },
    });
    if (path.startsWith("/hrms/attendance/my/holidays")) return json({ timezone: "Asia/Kolkata", items: [] });
    if (path === "/hrms/leave/my/balances") return json({ timezone: "Asia/Kolkata", as_of: "2026-03-01", items: [] });
    if (path === "/hrms/leave/my" || path === "/hrms/leave/my/types") return json({ items: [] });
    if (path === "/hrms/core/onboarding/my-tasks") return json({ items: [] });
    if (path === "/hrms/payroll/my/periods") return json({ items: [] });
    if (path === "/hrms/core/employees/me/documents") return json({ items: [] });
    if (path === "/hrms/core/dashboard") return json({
      summary: { employees: 18, active_employees: 17, new_hires_this_month: 2, departments: 4 },
      monthly_hires: [{ month: "2026-03-01", hires: 2 }],
      department_distribution: [{ name: "People", employee_count: 5 }],
      recent_employees: [{
        id: "person-1",
        employee_code: "ZF-0148",
        full_name: "Aarav Mehta",
        job_title: "People Operations Analyst",
        hire_date: "2024-09-16",
        created_at: "2024-09-16T09:00:00Z",
        department_name: "People",
      }],
      missing_joining: { count: 0, employee_codes: [] },
    });
    if (path === "/auth/logout") return json({ success: true });
    return json({ items: [], next_cursor: null, total: 0, page: 1, page_size: 25, total_pages: 1 });
  });
}

test("employee root entry resolves to My Space and uses the saved self-service records", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, employeeUser, requested);
  await page.goto("/platform/");

  await expect(page).toHaveURL(/\/platform\/my-space$/);
  await expect(page.locator(".employee-dashboard")).toBeVisible();
  await expect(page.getByRole("region", { name: "Your profile summary" }).getByText("Aarav Mehta", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "My Space" })).toHaveAttribute("href", "/platform/my-space");
  await expect.poll(() => requested.includes("/hrms/core/employees/me")).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("my-space.png"), fullPage: true });
});

test("employee role cannot open Organization or request the organization dashboard", async ({ page }) => {
  const requested: string[] = [];
  await configure(page, employeeUser, requested);
  await page.goto("/platform/organization");

  await expect(page.getByRole("heading", { name: "This page isn’t available for your role." })).toBeVisible();
  expect(requested).not.toContain("/hrms/core/dashboard");
});

test("manager without an assigned access profile cannot open My Space and sees Team active at root", async ({ page }) => {
  const requested: string[] = [];
  await configure(page, managerUser, requested);
  await page.goto("/platform/my-space");

  await expect(page.getByRole("heading", { name: "This page isn’t available for your role." })).toBeVisible();
  await expect(page.locator(".topbar-space-tabs").getByRole("link", { name: "My Space" })).toHaveCount(0);
  expect(requested).not.toContain("/hrms/core/employees/me");

  await page.goto("/platform/");
  const teamTab = page.locator(".topbar-space-tabs").getByRole("link", { name: "Team" });
  await expect(teamTab).toHaveAttribute("href", "/platform/");
  await expect(teamTab).toHaveAttribute("aria-current", "page");
});

test("HR role navigation opens Organization and reads its existing dashboard", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, hrUser, requested);
  await page.goto("/platform/");

  await expect(page.getByRole("link", { name: "Organization" })).toHaveAttribute("href", "/platform/organization");
  await page.getByRole("link", { name: "Organization" }).click();
  await expect(page).toHaveURL(/\/platform\/organization$/);
  await expect(page.getByText("Active workforce")).toBeVisible();
  await expect(page.locator(".hrd-dashboard")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Approvals queue" })).toBeVisible();
  await expect.poll(() => requested.includes("/hrms/core/dashboard")).toBe(true);
  await expect(page.getByRole("link", { name: "My Space" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("organization.png"), fullPage: true });
});
