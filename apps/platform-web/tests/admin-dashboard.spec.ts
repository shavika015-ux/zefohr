import { test, expect } from "@playwright/test";

const user = {
  id: "admin-user", tenantId: "tenant-1", fullName: "Meera Kapoor", email: "meera@example.test",
  role: "owner", activeRoleCode: "super_admin", workspaceName: "Northwind India",
  permissionCodes: ["hrms.employees.view", "hrms.employees.create", "hrms.masters.view", "hrms.users.manage",
    "hrms.leave.manage", "hrms.attendance.manage", "hrms.attendance.view", "hrms.payroll.view", "hrms.employee_details.view"],
  enabledModules: ["hrms_core", "attendance", "leave", "payroll"],
  availableRoles: [{ code: "super_admin", name: "Super Admin" }],
};

test("Super Admin dashboard matches the supplied layout with saved records only", async ({ page }, testInfo) => {
  await page.route("**/platform/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf" });
    if (path === "/portal/subscription") return json({
      plan: { code: "business", name: "Business" }, status: "active", started_at: "2026-02-14T00:00:00Z",
      end_date: "2027-02-14T00:00:00Z", days_remaining: 50, grace_ends_at: null, cancel_at_period_end: false,
      auto_renew: true, user_limit: 150, active_users: 128, over_limit_by: 0,
      modules: user.enabledModules, severity: "info",
    });
    if (path === "/portal/payments") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/admin-dashboard") return json({
      role_counts: { super_admin: 2, hr: 4, payroll: 2, managers: 21, employees: 99 },
      invites: { count: 2, roles: ["hr_admin", "payroll_admin"], oldest_days: 6 },
      locations: 3,
      missing_ptrc: [{ name: "Mumbai office", staff: 42 }],
      missing_esi: [{ name: "Pune branch", staff: 18 }],
      missing_calendar: [{ name: "Delhi office", staff: 31 }],
      no_approver: { requests: 7, staff: 7 },
      salary_pending: 11,
    });
    if (path === "/hrms/payroll/runs") return json({ items: [] });
    return json({ items: [], total: 0 });
  });
  if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1024, height: 634 });
  await page.goto("/platform/?data=real");

  await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
  await expect(page.locator(".adm-metric")).toHaveCount(5);
  await expect(page.locator(".is-attention tbody tr")).toHaveCount(6);
  await expect(page.locator(".adm-card")).toHaveCount(4);
  await expect(page.locator(".adm-metric").filter({ hasText: "Compliance gaps" }).locator("strong")).toHaveText("2");
  await expect(page.getByRole("tablist")).toHaveCount(0);
  const tabs = page.getByRole("navigation", { name: "Workspace spaces" });
  await expect(tabs.getByRole("link")).toHaveCount(1);
  await expect(tabs.getByRole("link", { name: "My Space" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Search workspace screens" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.screenshot({ path: testInfo.outputPath("admin-dashboard.png") });

  // Local development fills the dashboard with the figures of the approved design.
  await page.goto("/platform/");
  await expect(page.locator(".adm-card.is-attention tbody tr")).toHaveCount(9);
  await expect(page.getByRole("heading", { name: "Pending approvals, 31" })).toBeVisible();
  await expect(page.locator(".adm-row .adm-card")).toHaveCount(11);
  await expect(page.getByRole("link", { name: "Invite user" })).toHaveAttribute("href", "/platform/team");
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveAttribute("href", "/platform/team");
});
