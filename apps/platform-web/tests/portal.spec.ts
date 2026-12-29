import { test, expect, type Page } from "@playwright/test";
import { HRMS_ROLE_TEMPLATES } from "../../platform-api/src/security/hrms-role-catalog";

const user = {
  id: "test-user", tenantId: "test-tenant", fullName: "Preview Reviewer",
  email: "reviewer@example.test", role: "owner",
};
const subscription = {
  plan: { code: "trial", name: "Trial" }, status: "trial",
  started_at: "2026-11-16T00:00:00Z", end_date: "2026-11-30T00:00:00Z",
  days_remaining: 14, grace_ends_at: null, cancel_at_period_end: false,
  auto_renew: false, user_limit: 20, active_users: 6, over_limit_by: 0,
  modules: ["hrms_core", "attendance", "payroll"], severity: "info",
};
const first = {
  payment_id: "PAY-2026-000001", date: "2026-11-15T10:00:00Z",
  plan: "Platinum", billing_period: "monthly", amount_minor: 100000,
  tax_minor: 18000, total_minor: 118000, currency: "INR", status: "success",
  method: "test", invoice_no: "INV-2026-000001", test_mode: true,
};
const second = { ...first, payment_id: "PAY-2026-000002", status: "failed", invoice_no: null };

async function configured(
  page: Page,
  role = "owner",
  // The same permissions the API gives this role, unless a test needs a narrower set.
  permissionCodes: readonly string[] = HRMS_ROLE_TEMPLATES.find((template) => template.userRole === role)?.permissions ?? [],
  userOverrides: Record<string, unknown> = {},
) {
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({
      user: { ...user, role, permissionCodes, enabledModules: ["hrms_core", "attendance", "leave", "payroll", "recruitment"], ...userOverrides }, csrf_token: "csrf-fixture",
    });
    if (path === "/auth/logout") return json({ success: true });
    if (path === "/portal/subscription") return json(subscription);
    if (path === "/portal/payments-export") return route.fulfill({ contentType: "text/csv", body: "payment_id,total_minor\nPAY-2026-000001,118000" });
    if (path.endsWith("/pdf")) return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\nfixture" });
    if (path === `/portal/payments/${first.payment_id}`) return json({
      ...first, provider: "mock", provider_reference: "test_reference",
      period_start: subscription.started_at, period_end: subscription.end_date,
      failure_reason: null,
    });
    if (path === `/portal/payments/${second.payment_id}`) return json({
      ...second, provider: "mock", provider_reference: null,
      period_start: null, period_end: null, failure_reason: "Simulated payment failure.",
    });
    if (path === "/portal/payments") {
      if (url.searchParams.get("status") === "failed") return json({ items: [second], next_cursor: null });
      if (url.searchParams.has("cursor")) return json({ items: [second], next_cursor: null });
      return json({ items: [first], next_cursor: url.searchParams.get("limit") === "1" ? null : "fixture-cursor" });
    }
    return json({ message: "Unexpected test endpoint" }, 404);
  });
}

test("unconfigured workspace shows an honest setup state without fake billing", async ({ page }) => {
  await page.route("**/platform/api/v1/readyz", (route) => route.fulfill({
    status: 503, json: { status: "not_ready", reason: "platform_database_not_configured" },
  }));
  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Your workspace is ready for setup" })).toBeVisible();
  await expect(page.getByText("₹ 3,497")).toHaveCount(0);
  await expect(page.getByText("Subscription active", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check connection again" })).toBeVisible();
});

test("approved workspace shows API-provided plan and module entitlements", async ({ page }, testInfo) => {
  // Without HR permissions the owner home is the subscription overview.
  await configured(page, "owner", []);
  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Welcome, Preview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "HRMS Core", exact: true })).toBeVisible();
  await expect(page.getByText("Trial · 14 days left", { exact: true })).toBeVisible();
  const hero = page.locator(".workspace-hero");
  const manageSubscription = hero.locator(".hero-topline").getByRole("link", { name: "Manage subscription" });
  await expect(manageSubscription).toBeVisible();
  const heroBox = await hero.boundingBox();
  const manageBox = await manageSubscription.boundingBox();
  if (!heroBox || !manageBox) throw new Error("The subscription action must be visible in the welcome hero.");
  expect(manageBox.y - heroBox.y).toBeLessThan(60);
  expect(manageBox.x + manageBox.width).toBeGreaterThan(heroBox.x + heroBox.width * 0.7);
  await page.screenshot({ path: testInfo.outputPath("overview.png"), fullPage: true });
  await manageSubscription.click();
  await expect(page.getByText("6 of 20 used")).toBeVisible();
  await expect(page.getByRole("link", { name: "Request plan change" })).toHaveAttribute("href", /mailto:support@zefohr.com/);
});

test("HR dashboard shows tenant metrics and only requests permitted module panels", async ({ page }, testInfo) => {
  await configured(page, "admin", [
    "hrms.employees.view",
    "hrms.attendance.view",
    "hrms.attendance.manage",
    "hrms.leave.view",
    "hrms.leave.manage",
    "hrms.payroll.view",
    "hrms.recruitment.view",
    "hrms.onboarding.view",
    "hrms.onboarding.manage",
    "hrms.users.manage",
  ], { workspaceName: "azoratech pvt. ltd" });
  await page.route("**/platform/api/v1/portal/subscription", (route) => route.fulfill({
    json: { ...subscription, modules: [...subscription.modules, "leave", "recruitment"] },
  }));
  await page.route("**/platform/api/v1/hrms/users/dashboard-summary", (route) => route.fulfill({ json: {
    total_accounts: 13,
    pending_accounts: 2,
    by_role: [
      { role: "employee", total: 12, pending: 2 },
      { role: "hr_admin", total: 1, pending: 0 },
    ],
  } }));
  const today = new Date();
  const future = new Date(today);
  future.setDate(future.getDate() + 3);
  const dateOnly = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const monthlyHires = Array.from({ length: 12 }, (_, index) => {
    const month = new Date();
    month.setDate(1);
    month.setMonth(month.getMonth() - 11 + index);
    return {
      month: `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`,
      hires: [1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 0, 2][index],
    };
  });
  await page.route("**/platform/api/v1/hrms/core/dashboard", (route) => route.fulfill({ json: {
    summary: { employees: 6, active_employees: 5, new_hires_this_month: 2, departments: 3 },
    monthly_hires: monthlyHires,
    department_distribution: [{ name: "People", employee_count: 3 }, { name: "Finance", employee_count: 2 }],
    recent_employees: [{
      id: "20000000-0000-4000-8000-000000000001",
      employee_code: "E-104",
      full_name: "Avery Singh",
      job_title: "HR Partner",
      hire_date: dateOnly(future),
      created_at: new Date().toISOString(),
      department_name: "People",
    }],
    missing_joining: { count: 1, employee_codes: ["EMP-T-07"] },
  } }));
  await page.route("**/platform/api/v1/hrms/attendance/summary?*", (route) => route.fulfill({ json: {
    active_employees: 5, marked: 4, present: 3, absent: 1, half_day: 0, on_leave: 0,
  } }));
  await page.route("**/platform/api/v1/hrms/leave/calendar?*", (route) => route.fulfill({ json: {
    from: dateOnly(today),
    to: dateOnly(future),
    timezone: "Asia/Kolkata",
    items: [{
      id: "30000000-0000-4000-8000-000000000001",
      employee_id: "20000000-0000-4000-8000-000000000001",
      leave_type: "annual",
      starts_on: dateOnly(future),
      ends_on: dateOnly(future),
      reason: "Personal time",
      status: "pending",
      created_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
      submitted_by: "employee-1",
      employee_code: "E-104",
      full_name: "Avery Singh",
      department_name: "People",
    }],
  } }));
  await page.route("**/platform/api/v1/hrms/recruitment/candidates/summary", (route) => route.fulfill({ json: {
    total_candidates: 8,
    active_candidates: 6,
    interviews: 2,
    offers: 1,
    hired: 2,
    by_stage: [
      { stage: "applied", count: 2 },
      { stage: "screening", count: 1 },
      { stage: "interview", count: 2 },
      { stage: "offer", count: 1 },
      { stage: "hired", count: 2 },
    ],
  } }));
  await page.route("**/platform/api/v1/hrms/core/onboarding/summary", (route) => route.fulfill({ json: {
    total_tasks: 12,
    completed: 7,
    in_progress: 3,
    not_started: 2,
    overdue: 1,
  } }));
  await page.route("**/platform/api/v1/hrms/payroll/runs?*", (route) => route.fulfill({ json: {
    items: [{
      id: "40000000-0000-4000-8000-000000000001",
      period_start: "2026-11-01",
      period_end: "2026-11-30",
      status: "locked",
      employee_count: 8,
    }],
  } }));
  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Company health" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs your attention" })).toBeVisible();
  await expect(page.getByText("1 employee missing joining date", { exact: true })).toBeVisible();
  await expect(page.getByText("Oldest request has waited 8 days.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Plan and billing" })).toBeVisible();
  const userSummary = page.locator(".zhr-admin-users");
  await expect(userSummary.getByText("13 accounts")).toBeVisible();
  await expect(userSummary.getByText("Pending accounts")).toBeVisible();
  await expect(userSummary.getByText("HR Admin")).toBeVisible();
  await expect(page.getByText("Employees", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("New hires this month", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Workforce mix by department" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Active employees by department/ })).toBeVisible();
  await expect(page.getByText("Monthly hires", { exact: true })).toBeVisible();
  const hireChart = page.locator(".zhr-hires-svg");
  await expect(hireChart.locator(".zhr-chart-label")).toHaveCount(12);
  expect(await page.locator(".zhr-chart-scroll").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  const chartBox = await hireChart.boundingBox();
  const firstMonth = await hireChart.locator(".zhr-chart-label").first().boundingBox();
  const lastMonth = await hireChart.locator(".zhr-chart-label").last().boundingBox();
  if (!chartBox || !firstMonth || !lastMonth) throw new Error("The monthly chart must show its full date range.");
  expect(firstMonth.x).toBeLessThan(chartBox.x + chartBox.width * .15);
  expect(lastMonth.x + lastMonth.width).toBeGreaterThan(chartBox.x + chartBox.width * .85);
  await expect(page.getByText("Avery Singh", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Present today" })).toBeVisible();
  await expect(page.getByRole("img", { name: /present of .* active employees/ })).toBeVisible();
  const attendanceMetric = page.locator(".zhr-attendance-metric");
  await expect(attendanceMetric.getByText("4 of 5 employees have marked attendance.", { exact: true })).toBeVisible();
  expect(await attendanceMetric.locator(".zhr-attendance-copy p").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  const sectionTabs = page.getByRole("tablist", { name: "Overview sections" });
  await expect(sectionTabs.getByRole("tab", { name: "People" })).toHaveAttribute("aria-selected", "true");
  await expect(sectionTabs.getByRole("tab", { name: "People" })).toHaveAttribute("aria-controls", "zhr-section-panel");
  await expect(page.getByRole("heading", { name: "Upcoming time off" })).toHaveCount(0);
  await sectionTabs.getByRole("tab", { name: "People" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(sectionTabs.getByRole("tab", { name: "Attendance & leave" })).toHaveAttribute("aria-selected", "true");
  await sectionTabs.getByRole("tab", { name: "People" }).click();
  await expect(page.getByRole("heading", { name: "Workforce mix by department" })).toBeVisible();
  await page.getByRole("tab", { name: "Attendance & leave" }).click();
  await expect(page.getByRole("heading", { name: "Upcoming time off" })).toBeVisible();
  await expect(page.getByText("Avery Singh", { exact: true }).last()).toBeVisible();
  await page.getByRole("tab", { name: "Payroll & hiring" }).click();
  await expect(page.getByRole("heading", { name: "Recruitment snapshot" })).toBeVisible();
  await expect(page.getByText("Total candidates", { exact: true })).toBeVisible();
  await expect(page.locator("#zhr-section-panel").getByRole("heading", { name: "Onboarding progress" })).toBeVisible();
  await expect(page.locator("#zhr-section-panel").getByText("Overdue", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Latest payroll run" })).toBeVisible();
  await expect(page.getByText("locked", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Modules & plan" }).click();
  await expect(page.getByRole("heading", { name: "Modules, seats and billing" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your modules" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Subscription at a glance" })).toBeVisible();
  await sectionTabs.getByRole("tab", { name: "People" }).click();
  const identity = page.getByRole("region", { name: "Workspace and company identity" });
  const topRow = page.locator(".zhr-dashboard-overview-row");
  const subscriptionHero = topRow.locator(".workspace-hero");
  const metricCards = page.locator(".zhr-metrics-grid > *");
  const departmentsCard = metricCards.nth(3);
  const fifthCard = metricCards.nth(4);
  await expect(identity).toBeVisible();
  await expect(page.getByText("draft using the signup name only", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review company" })).toHaveAttribute("href", "/platform/settings/account");
  await expect(page.getByRole("tablist", { name: "Overview sections" })).toBeVisible();
  await expect(topRow).toBeVisible();
  const heroBox = await subscriptionHero.boundingBox();
  const overviewBox = await topRow.boundingBox();
  const departmentsBox = await departmentsCard.boundingBox();
  const attendanceBox = await fifthCard.boundingBox();
  if (!heroBox || !overviewBox || !departmentsBox || !attendanceBox) throw new Error("The full-width workspace hero and five KPI cards must be visible.");
  await expect(metricCards).toHaveCount(5);
  await expect(fifthCard).toHaveClass(/zhr-attendance-metric/);
  expect(Math.abs(heroBox.width - overviewBox.width)).toBeLessThan(3);
  expect(attendanceBox.y).toBeGreaterThanOrEqual(departmentsBox.y);
  if (testInfo.project.use.viewportSize && testInfo.project.use.viewportSize.width > 1100) {
    expect(Math.abs(attendanceBox.y - departmentsBox.y)).toBeLessThan(8);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(testInfo.project.use.viewportSize?.width ?? 1280);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("hr-dashboard.png"), fullPage: true });
});

test("manager home shows scoped team attendance and leave actions", async ({ page }, testInfo) => {
  const today = new Date();
  const future = new Date(today);
  future.setDate(future.getDate() + 3);
  const later = new Date(today);
  later.setDate(later.getDate() + 8);
  const dateOnly = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const todayValue = dateOnly(today);
  const futureValue = dateOnly(future);
  const laterValue = dateOnly(later);
  const requests: string[] = [];
  await configured(page, "manager", [
    "hrms.attendance.view",
    "hrms.leave.view",
    "hrms.leave.approve",
    "hrms.attendance.correct",
  ], { activeRoleCode: "manager", enabledModules: ["attendance", "leave"] });
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    requests.push(path);
    if (path === "/hrms/attendance/team") return route.fulfill({ json: {
      work_date: todayValue,
      timezone: "Asia/Kolkata",
      manager: { full_name: "Preview Reviewer" },
      summary: { active_employees: 5, marked: 4, present: 2, absent: 1, half_day: 0, on_leave: 1 },
      items: [
        { employee_id: "e-1", employee_code: "E-101", full_name: "Sam Rivera", job_title: "Analyst", department_name: "Operations", attendance_id: "a-1", status: "present", check_in_at: `${todayValue}T03:30:00.000Z`, check_out_at: null, note: null },
        { employee_id: "e-2", employee_code: "E-102", full_name: "Mina Patel", job_title: "Coordinator", department_name: "People", attendance_id: "a-2", status: "work_from_home", check_in_at: `${todayValue}T03:45:00.000Z`, check_out_at: null, note: null },
        { employee_id: "e-3", employee_code: "E-103", full_name: "Dev Shah", job_title: "Designer", department_name: "Product", attendance_id: "a-3", status: "on_leave", check_in_at: null, check_out_at: null, note: null },
        { employee_id: "e-4", employee_code: "E-104", full_name: "Jo Lee", job_title: "Engineer", department_name: "Engineering", attendance_id: "a-4", status: "absent", check_in_at: null, check_out_at: null, note: null },
        { employee_id: "e-5", employee_code: "E-105", full_name: "Ari Das", job_title: "Specialist", department_name: "Support", attendance_id: null, status: null, check_in_at: null, check_out_at: null, note: null },
      ],
    } });
    if (path === "/hrms/leave/calendar") return route.fulfill({ json: {
      from: url.searchParams.get("from") ?? todayValue,
      to: url.searchParams.get("to") ?? laterValue,
      timezone: "Asia/Kolkata",
      items: [
        { id: "l-1", employee_id: "e-1", leave_type: "casual", starts_on: futureValue, ends_on: futureValue, reason: "Personal appointment", status: "pending", employee_code: "E-101", full_name: "Sam Rivera", department_name: "Operations" },
        { id: "l-2", employee_id: "e-3", leave_type: "earned", starts_on: laterValue, ends_on: laterValue, reason: "Family plans", status: "approved", employee_code: "E-103", full_name: "Dev Shah", department_name: "Product" },
      ],
    } });
    return route.fulfill({ status: 404, json: { message: `Unexpected manager dashboard request: ${path}` } });
  });

  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Good to see you, Preview." })).toBeVisible();
  await expect(page.getByText("Team members", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Present today", { exact: true })).toBeVisible();
  await expect(page.getByText("Pending leave", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Attendance snapshot" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upcoming time off" })).toBeVisible();
  await expect(page.getByText("Sam Rivera", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Team attendance" })).toHaveAttribute("href", "/platform/team-attendance");
  await expect(page.getByRole("link", { name: "Open leave calendar" })).toHaveAttribute("href", "/platform/team-leave");
  expect(new Set(requests)).toEqual(new Set([
    "/hrms/attendance/team",
    "/hrms/leave/calendar",
    "/hrms/attendance/submissions",
    "/hrms/attendance/corrections",
    "/hrms/notifications",
    "/hrms/masters/workspace-logo",
  ]));
  await page.screenshot({ path: testInfo.outputPath("manager-dashboard.png"), fullPage: true });
});

test("signed-out visitors can sign in and sign out without storing tokens in web storage", async ({ page, isMobile }) => {
  // The app loads the profile again after sign-in, so accept it from then on.
  let signedIn = false;
  await configured(page);
  await page.route("**/platform/api/v1/auth/me", (route) => signedIn
    ? route.fulfill({ json: { user, csrf_token: "csrf-fixture" } })
    : route.fulfill({ status: 401, json: { message: "Authentication required." } }));
  await page.route("**/platform/api/v1/auth/csrf", (route) => route.fulfill({ status: 401, json: { message: "Session expired." } }));
  await page.route("**/platform/api/v1/auth/login", (route) => {
    const body = route.request().postDataJSON();
    expect(body.identifier).toBe("reviewer@example.test");
    signedIn = true;
    return route.fulfill({ json: { user, csrf_token: "csrf-fixture" } });
  });
  await page.route("**/platform/api/v1/auth/logout", (route) => {
    expect(route.request().headers()["x-csrf-token"]).toBe("csrf-fixture");
    return route.fulfill({ json: { success: true } });
  });
  await page.goto("/platform/login");
  // Phones show the sign-in card without the brand slides.
  if (!isMobile) await expect(page.getByRole("heading", { name: "One place for every part of your people operations" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign up now" })).toHaveAttribute("href", "/register?mode=trial");
  await expect(page.getByRole("button", { name: /Google|Microsoft|Apple/ })).toHaveCount(0);
  await page.getByLabel("Email address or employee ID", { exact: true }).fill("reviewer@example.test");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill("FixturePassword123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Preview" })).toBeVisible();
  // Only display preferences may be kept in the browser.
  const stored = await page.evaluate(() => ({ ...localStorage, ...sessionStorage }));
  expect(Object.keys(stored).filter((key) => !key.startsWith("zefohr_ui_"))).toEqual([]);
  expect(JSON.stringify(stored)).not.toMatch(/csrf-fixture|FixturePassword123/);
  await page.getByRole("button", { name: /^Account menu for/ }).click();
  await page.getByRole("button", { name: /Sign out/ }).click();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
});

test("expired access sessions refresh before the portal is loaded", async ({ page }) => {
  let refreshed = false;
  await configured(page);
  await page.route("**/platform/api/v1/auth/me", (route) => route.fulfill({
    status: refreshed ? 200 : 401,
    json: refreshed ? { user, csrf_token: "rotated-csrf" } : { message: "Authentication required." },
  }));
  await page.route("**/platform/api/v1/auth/csrf", (route) => route.fulfill({ json: { csrf_token: "old-csrf" } }));
  await page.route("**/platform/api/v1/auth/refresh", (route) => {
    expect(route.request().headers()["x-csrf-token"]).toBe("old-csrf");
    refreshed = true;
    return route.fulfill({ json: { user, csrf_token: "rotated-csrf" } });
  });
  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Welcome, Preview" })).toBeVisible();
  expect(refreshed).toBe(true);
});

test("payment drawer, failure filters, pagination, invoice and CSV downloads work", async ({ page }) => {
  await configured(page);
  await page.goto("/platform/payments");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download invoice INV-2026-000001", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("INV-2026-000001.pdf");
  await page.getByRole("button", { name: first.payment_id, exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("test_reference", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.getByRole("button", { name: second.payment_id, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous page", exact: true }).click();
  await expect(page.getByRole("button", { name: first.payment_id, exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("failed");
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await page.getByRole("button", { name: second.payment_id, exact: true }).click();
  await expect(page.getByText("Simulated payment failure.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close payment details" }).click();
  const csv = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await csv).suggestedFilename()).toBe("zefohr-payment-history.csv");
});

test("employee sessions never request billing endpoints or see billing navigation", async ({ page }) => {
  let billingCalls = 0;
  page.on("request", (request) => {
    if (request.url().includes("/portal/")) billingCalls++;
  });
  await configured(page, "employee");
  await page.route("**/platform/api/v1/hrms/core/onboarding/my-tasks", (route) => route.fulfill({
    json: { employee: { full_name: "Preview Reviewer" }, items: [] },
  }));
  await page.goto("/platform/my-onboarding");
  await expect(page.getByRole("heading", { name: "My onboarding", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Payment history", exact: true })).toHaveCount(0);
  for (const path of ["payments", "subscription"]) {
    await page.goto(`/platform/${path}`);
    await expect(page.getByRole("heading", { name: "This page isn’t available for your role." })).toBeVisible();
  }
  expect(billingCalls).toBe(0);
});

test("HR administrators can access HR pages without billing or owner controls", async ({ page }) => {
  await configured(page, "hr_admin");
  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Preview\.$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Payment history", exact: true })).toHaveCount(0);
  await page.goto("/platform/employees");
  await expect(page.getByRole("region", { name: "Employee directory controls" })).toBeVisible();
  for (const path of ["payments", "subscription", "team"]) {
    await page.goto(`/platform/${path}`);
    await expect(page.getByRole("heading", { name: "This page isn’t available for your role." })).toBeVisible();
  }
});

test("HR can create onboarding steps and track employee progress", async ({ page }) => {
  const employee = {
    id: "20000000-0000-4000-8000-000000000091",
    employee_code: "E-901",
    full_name: "Avery Singh",
    status: "active",
  };
  const taskId = "80000000-0000-4000-8000-000000000091";
  let task: Record<string, unknown> | null = null;
  let submitted: Record<string, unknown> | null = null;
  let progress: Record<string, unknown> | null = null;
  await configured(page, "hr_admin");
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/onboarding/tasks" && route.request().method() === "GET") {
      return json({ items: task ? [{ ...task, id: taskId, employee_id: employee.id, employee_code: employee.employee_code, full_name: employee.full_name }] : [] });
    }
    if (path === "/hrms/core/onboarding/tasks" && route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      task = { ...submitted, status: "not_started", completed_at: null };
      return json({ ...task, id: taskId });
    }
    if (path === `/hrms/core/onboarding/tasks/${taskId}` && route.request().method() === "PATCH") {
      progress = route.request().postDataJSON();
      task = { ...task, status: progress.status, completed_at: progress.status === "completed" ? "2026-11-18T10:00:00.000Z" : null };
      return json({ ...task, id: taskId });
    }
    if (path === "/hrms/core/employees") return json({ items: [employee], next_cursor: null });
    return json({ message: "Unexpected onboarding endpoint" }, 404);
  });
  await page.goto("/platform/onboarding");
  await expect(page.getByRole("heading", { name: "Onboarding", exact: true })).toBeVisible();
  await page.locator(".onboarding-form select").selectOption(employee.id);
  await page.getByLabel("Step title").fill("Review the employee handbook");
  await page.getByLabel("Instructions").fill("Read the guide and note any questions.");
  await page.getByLabel("Due date").fill("2026-11-25");
  await page.getByRole("button", { name: "Add step" }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Onboarding step added.");
  await expect(page.getByText("Review the employee handbook", { exact: true })).toBeVisible();
  expect(submitted).toMatchObject({
    employee_id: employee.id,
    title: "Review the employee handbook",
    description: "Read the guide and note any questions.",
    due_date: "2026-11-25",
  });
  await page.getByLabel("Progress for Review the employee handbook").selectOption("completed");
  expect(progress).toEqual({ status: "completed" });
  await expect(page.locator(".onboarding-task-heading .hr-status")).toHaveText("Completed");
});

test("employees see and update only their own onboarding steps", async ({ page }) => {
  const taskId = "80000000-0000-4000-8000-000000000092";
  let status = "not_started";
  await configured(page, "employee");
  await page.route("**/platform/api/v1/hrms/core/onboarding/my-tasks**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, responseStatus = 200) => route.fulfill({ status: responseStatus, json: body });
    if (path === "/hrms/core/onboarding/my-tasks" && route.request().method() === "GET") {
      return json({ employee: { full_name: "Preview Reviewer" }, items: [{
        id: taskId, title: "Read the employee handbook", description: "Review the first-week guide.",
        due_date: "2026-11-25", status, completed_at: status === "completed" ? "2026-11-18T10:00:00.000Z" : null,
      }] });
    }
    if (path === `/hrms/core/onboarding/my-tasks/${taskId}` && route.request().method() === "PATCH") {
      status = route.request().postDataJSON().status;
      return json({ id: taskId, title: "Read the employee handbook", status });
    }
    return json({ message: "Unexpected employee onboarding endpoint" }, 404);
  });
  await page.goto("/platform/my-onboarding");
  await expect(page.getByRole("heading", { name: "My onboarding", exact: true })).toBeVisible();
  await expect(page.getByText("Review the first-week guide.")).toBeVisible();
  await page.getByLabel("Progress for Read the employee handbook").selectOption("completed");
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Progress saved for “Read the employee handbook”.");
  await expect(page.locator(".onboarding-task-heading .hr-status")).toHaveText("Completed");
});

test("HR can close an offboarding case only after its date and checklist are complete", async ({ page }) => {
  const employee = {
    id: "20000000-0000-4000-8000-000000000093",
    employee_code: "E-903",
    full_name: "Avery Singh",
    work_email: "avery@example.test",
    status: "active" as "active" | "terminated",
    hire_date: "2026-01-01",
  };
  const caseId = "80000000-0000-4000-8000-000000000093";
  let offboardingCase: Record<string, any> | null = null;
  let submitted: Record<string, any> | null = null;
  let completed = false;
  const checklistTitles = [
    "Transfer work and document current responsibilities",
    "Return company-issued equipment",
    "Complete HR handover",
  ];
  await configured(page, "hr_admin");
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/offboarding/cases" && route.request().method() === "GET") {
      return json({ items: offboardingCase ? [offboardingCase] : [] });
    }
    if (path === "/hrms/core/offboarding/cases" && route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      offboardingCase = {
        id: caseId, employee_id: employee.id, employee_code: employee.employee_code,
        full_name: employee.full_name, work_email: employee.work_email,
        employee_status: "active", last_working_day: submitted.last_working_day,
        status: "in_progress", completed_at: null,
        tasks: submitted.tasks.map((task: Record<string, any>, index: number) => ({
          ...task, id: `90000000-0000-4000-8000-00000000009${index}`, status: "not_started", completed_at: null,
        })),
      };
      return json(offboardingCase);
    }
    if (path === `/hrms/core/offboarding/cases/${caseId}/complete` && route.request().method() === "POST") {
      completed = true;
      employee.status = "terminated";
      offboardingCase = { ...offboardingCase, status: "completed", employee_status: "terminated", completed_at: "2026-11-18T10:00:00.000Z" };
      return json(offboardingCase);
    }
    const taskMatch = path.match(new RegExp(`^/hrms/core/offboarding/cases/${caseId}/tasks/([^/]+)$`));
    if (taskMatch && route.request().method() === "PATCH" && offboardingCase) {
      const { status } = route.request().postDataJSON();
      offboardingCase = {
        ...offboardingCase,
        tasks: offboardingCase.tasks.map((task: Record<string, any>) =>
          task.id === taskMatch[1]
            ? { ...task, status, completed_at: status === "completed" ? "2026-11-18T10:00:00.000Z" : null }
            : task),
      };
      return json(offboardingCase.tasks.find((task: Record<string, any>) => task.id === taskMatch[1]));
    }
    if (path === "/hrms/core/employees") {
      if (url.searchParams.get("status") === "active" && employee.status === "active") return json({ items: [employee], next_cursor: null });
      return json({ items: [], next_cursor: null });
    }
    return json({ message: "Unexpected offboarding endpoint" }, 404);
  });

  await page.goto("/platform/offboarding");
  await expect(page.getByRole("heading", { name: "Offboarding", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: /^Employee/ }).selectOption(employee.id);
  await page.getByLabel("Last working day").fill("2026-11-18");
  await page.getByRole("button", { name: "Start case" }).click();
  await expect(page.locator(".success-banner[role='status']")).toContainText("Offboarding case created");
  expect(submitted?.tasks).toHaveLength(3);
  await expect(page.getByRole("heading", { name: employee.full_name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Complete offboarding" })).toBeDisabled();

  for (const title of checklistTitles) {
    await page.getByLabel(`Progress for ${title}`).selectOption("completed");
  }
  await expect(page.getByRole("button", { name: "Complete offboarding" })).toBeEnabled();
  await page.getByRole("button", { name: "Complete offboarding" }).click();
  await expect(page.locator(".success-banner[role='status']")).toContainText("now marked terminated");
  await expect(page.locator(".offboarding-case-heading .hr-status")).toHaveText("Completed");
  expect(completed).toBe(true);
});

test("workspace owners can invite a member by email", async ({ page }) => {
  const memberId = "20000000-0000-4000-8000-000000000011";
  let member = {
    id: memberId,
    full_name: "Sam Taylor",
    email: "sam@example.test",
    role: "employee",
    status: "pending",
    created_at: "2026-11-18T00:00:00.000Z",
    has_password: false,
  };
  await configured(page, "owner");
  await page.route("**/platform/api/v1/hrms/users**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/users/roles") return json({
      roles: HRMS_ROLE_TEMPLATES.map((role) => ({ ...role, base_role: role.userRole, is_custom: false })),
      permissions: [], assignable_user_permissions: [],
    });
    if (path === "/hrms/users" && route.request().method() === "GET") {
      return json({ items: [member], next_cursor: null });
    }
    if (path === "/hrms/users" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body.role).toBe("employee");
      expect(body.email).toBe("sam@example.test");
      return json({ ...member, invitation_email_sent: true });
    }
    return json({ message: "Unexpected team endpoint" }, 404);
  });
  await page.goto("/platform/team");
  await expect(page.getByRole("heading", { name: "Roles", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "+ Invite user" }).click();
  await page.getByLabel(/^Name/).fill("Sam Taylor");
  await page.getByLabel(/^Work email/).fill("sam@example.test");
  await page.getByRole("combobox", { name: /^Role/ }).selectOption("employee");
  await page.getByRole("button", { name: "Send invite", exact: true }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Invitation sent to sam@example.test.");
});

test("workspace stays within desktop, tablet and mobile widths and mobile navigation works", async ({ page }, testInfo) => {
  // Without HR permissions the owner home is the subscription overview.
  await configured(page, "owner", []);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Welcome, Preview" })).toBeVisible();
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width === 768) await page.screenshot({ path: testInfo.outputPath("workspace-tablet.png"), fullPage: true });
  }
  await page.getByRole("button", { name: "Open navigation" }).click();
  const mobileNavigation = page.getByRole("navigation", { name: "Mobile workspace navigation" });
  await mobileNavigation.getByRole("button", { name: "Account" }).click();
  await page.getByRole("link", { name: "Payment history", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Payment history" })).toBeVisible();
});

test("attendance screen records and updates a daily employee record", async ({ page }) => {
  const employee = {
    id: "20000000-0000-4000-8000-000000000001", employee_code: "E-101",
    full_name: "Jordan Lee", status: "active", job_title: "People Partner",
    department_name: "People",
  };
  let record: Record<string, unknown> | null = null;
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/work-schedule") return json({
      settings: {
        timezone: "Asia/Kolkata", working_days: [true, true, true, true, true, false, false],
        starts_at: "09:00:00", ends_at: "18:00:00", break_minutes: 60, grace_minutes: 10,
        half_day_hours: 4, full_day_hours: 8,
      },
      settings_configured: false, holidays: [], shifts: [],
    });
    if (path === "/hrms/core/employees") return json({ items: [employee], next_cursor: null });
    if (path === "/hrms/attendance/summary") return json({
      work_date: "2026-11-17", active_employees: 1, present: record ? 1 : 0,
      absent: 0, half_day: 0, on_leave: 0, marked: record ? 1 : 0,
    });
    if (path === "/hrms/attendance/records" && route.request().method() === "GET") {
      return json({ work_date: "2026-11-17", items: record ? [{ ...employee, ...record }] : [] });
    }
    if (path === "/hrms/attendance/records" && route.request().method() === "POST") {
      record = { id: "30000000-0000-4000-8000-000000000001", ...route.request().postDataJSON() };
      return json(record);
    }
    return json({ message: "Unexpected test endpoint" }, 404);
  });
  await page.goto("/platform/attendance");
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Record attendance" }).click();
  await page.getByRole("combobox", { name: /^Employee/ }).selectOption(employee.id);
  await page.getByLabel("Work date").fill("2026-11-17");
  await page.getByLabel("Check-in").fill("2026-11-17T09:00");
  await page.getByLabel("Check-out").fill("2026-11-17T17:30");
  await page.getByRole("button", { name: "Save attendance" }).click();
  await expect(page.getByText("Attendance recorded.", { exact: true })).toBeVisible();
  await expect(page.getByRole("article").getByText("Present", { exact: true })).toBeVisible();
  await expect(page.getByRole("article").getByText(/09:00.*05:30/i)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("HR can configure workdays, add a holiday and create a default shift", async ({ page }) => {
  let settings = {
    timezone: "Asia/Kolkata", working_days: [true, true, true, true, true, false, false],
    starts_at: "09:00:00", ends_at: "18:00:00", break_minutes: 60, grace_minutes: 10,
    half_day_hours: 4, full_day_hours: 8,
  };
  const holidays: Array<Record<string, unknown>> = [];
  const shifts: Array<Record<string, unknown>> = [];
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/work-schedule" && route.request().method() === "GET") {
      return json({ settings, settings_configured: false, holidays, shifts });
    }
    if (path === "/hrms/work-schedule/settings" && route.request().method() === "PATCH") {
      settings = { ...settings, ...route.request().postDataJSON() };
      return json(settings);
    }
    if (path === "/hrms/work-schedule/holidays" && route.request().method() === "POST") {
      const holiday = { id: "71000000-0000-4000-8000-000000000001", ...route.request().postDataJSON(), archived_at: null };
      holidays.push(holiday);
      return json(holiday);
    }
    if (path === "/hrms/work-schedule/shifts" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      const shift = {
        id: "72000000-0000-4000-8000-000000000001", ...body,
        starts_at: `${body.starts_at}:00`, ends_at: `${body.ends_at}:00`,
        is_default: body.is_default || !shifts.some((item) => !item.archived_at && item.is_default),
        archived_at: null,
      };
      shifts.push(shift);
      return json(shift);
    }
    return json({ message: "Unexpected test endpoint" }, 404);
  });
  await page.goto("/platform/work-schedule");
  await expect(page.getByRole("heading", { name: "Work schedule", exact: true })).toBeVisible();
  await expect(page.getByText("Using the built-in workweek defaults")).toBeVisible();
  await page.getByLabel("Time zone").fill("UTC");
  await page.getByLabel("Saturday").check();
  await page.getByRole("button", { name: "Save calendar rules" }).click();
  await expect(page.getByText("Attendance and schedule settings saved.")).toBeVisible();
  await expect.poll(() => settings.timezone).toBe("UTC");
  await page.getByRole("button", { name: "Holidays" }).click();
  await page.getByLabel("Holiday name").fill("Founders Day");
  await page.getByLabel("Date").fill("2026-12-25");
  await page.getByRole("button", { name: "Add holiday" }).click();
  await expect(page.getByText("Founders Day", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Shifts" }).click();
  await page.getByLabel("Shift name").fill("Day shift");
  await page.getByLabel("Start time").fill("08:30");
  await page.getByLabel("End time").fill("17:30");
  await page.getByRole("button", { name: "Add shift", exact: true }).click();
  await expect(page.getByText("Day shift", { exact: false })).toBeVisible();
  await expect(page.getByText("Default", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("HR can copy a published holiday template into an independent company calendar",async({page})=>{
  const location={id:"73000000-0000-4000-8000-000000000003",name:"Mumbai HQ",city:"Mumbai",state:"Maharashtra"};
  const template={
    id:"74000000-0000-4000-8000-000000000004",state_id:null,state_name:null,state_code:null,
    calendar_year:2027,version:1,name:"All India official list",optional_holiday_limit:1,
    holidays:[{holiday_date:"2027-01-26",name:"Republic Day",kind:"public",source_reference:"Official notice"}],
  };
  let calendars:Record<string,unknown>[]=[];
  let requestBody:Record<string,unknown>|null=null;
  const settings={timezone:"Asia/Kolkata",working_days:[true,true,true,true,true,false,false],
    starts_at:"09:00:00",ends_at:"18:00:00",break_minutes:60,grace_minutes:10,half_day_hours:4,full_day_hours:8};
  await configured(page,"owner",["hrms.attendance.manage"],{enabledModules:["hrms_core","attendance"]});
  await page.route("**/platform/api/v1/hrms/**",async route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.replace("/platform/api/v1","");
    const json=(body:unknown,status=200)=>route.fulfill({status,json:body});
    if(path==="/hrms/work-schedule"&&route.request().method()==="GET")
      return json({settings,settings_configured:true,holidays:[],calendars,calendar_schema_ready:true,
        shifts:[],locations:[location],attendance_setup_ready:false,weekly_off_policies:[],shift_rosters:[],employees:[]});
    if(path==="/hrms/work-schedule/calendars/templates")
      return json({items:[template]});
    if(path===`/hrms/work-schedule/calendars/templates/${template.id}/copy`&&route.request().method()==="POST"){
      requestBody=route.request().postDataJSON() as Record<string,unknown>;
      const calendar={id:"75000000-0000-4000-8000-000000000005",code:"TPL-2027-12345678",
        name:requestBody.name,calendar_year:2027,optional_holiday_limit:1,status:"active",
        source_template_name:template.name,source_template_version:template.version,locations:[location],copied_holidays:1};
      calendars=[calendar];
      return json(calendar);
    }
    return json({message:`Unexpected endpoint: ${path}`},404);
  });
  await page.goto("/platform/work-schedule");
  await page.getByRole("button",{name:"Holiday calendars"}).click();
  await page.getByRole("button",{name:"Copy published template"}).click();
  const copyPanel=page.locator(".template-copy-panel");
  await expect(copyPanel.getByLabel("Published template")).toHaveValue(template.id);
  await copyPanel.getByRole("checkbox").check();
  await copyPanel.getByLabel("Company calendar name").fill("Mumbai 2027 company copy");
  await copyPanel.getByRole("button",{name:"Copy into company calendar"}).click();
  await expect(page.getByText("Copied 1 holidays into Mumbai 2027 company copy.",{exact:false})).toBeVisible();
  await expect(page.getByText(/copied from All India official list v1/)).toBeVisible();
  expect(requestBody?.location_ids).toEqual([location.id]);
});

test("employee directory filters by status and opens the next page", async ({ page, isMobile }) => {
  const contractor = {
    id: "20000000-0000-4000-8000-000000000021",
    employee_code: "C-101",
    full_name: "Jordan Lee",
    work_email: "jordan@example.test",
    phone: null,
    employment_type: "contractor",
    status: "active",
    hire_date: null,
    job_title: "Analyst",
    department_id: null,
    department_name: null,
    manager_id: null,
    manager_name: null,
  };
  const nextContractor = { ...contractor, id: "20000000-0000-4000-8000-000000000022", employee_code: "C-102", full_name: "Avery Singh" };
  const employeeCalls: URL[] = [];
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/employees") {
      employeeCalls.push(url);
      return json(url.searchParams.get("page") === "2"
        ? { items: [nextContractor], next_cursor: null, total: 11, page: 2, total_pages: 2 }
        : { items: [contractor], next_cursor: null, total: 11, page: 1, total_pages: 2 });
    }
    if (path === "/hrms/core/departments") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/designations" || path === "/hrms/core/locations") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/summary") return json({ employees: 2, active_employees: 2, departments: 0 });
    return json({ message: "Unexpected employee endpoint" }, 404);
  });
  await page.goto("/platform/employees");
  await expect(page.getByRole("region", { name: "Employee directory controls" })).toBeVisible();
  await page.getByRole("button", { name: /^Status filter:/ }).click();
  await page.getByRole("option", { name: "Active", exact: true }).click();
  const employeeList = page.locator(isMobile ? ".employee-mobile-card" : ".hr-table tbody tr");
  await expect(employeeList.getByText("Jordan Lee", { exact: true })).toBeVisible();
  const filtered = () => employeeCalls.filter((url) => url.searchParams.has("page") && url.searchParams.has("status")).at(-1)?.searchParams;
  await expect.poll(() => filtered()?.get("status")).toBe("active");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(employeeList.getByText("Avery Singh", { exact: true })).toBeVisible();
  expect(filtered()?.get("page")).toBe("2");
});

test("HR can create and edit an employee with validated core work details", async ({ page, isMobile }, testInfo) => {
  const employeeId = "20000000-0000-4000-8000-000000000031";
  const managerId = "20000000-0000-4000-8000-000000000032";
  const managerCandidate = {
    id: managerId, employee_code: "M-001", full_name: "Asha Manager",
    work_email: null, phone: null, employment_type: "full_time", status: "active",
    hire_date: null, job_title: "People Lead", department_id: null, department_name: null,
    manager_id: null, manager_name: null,
  };
  let record: Record<string, unknown> | null = null;
  let createBody: Record<string, unknown> | null = null;
  let updateBody: Record<string, unknown> | null = null;
  await configured(page,"owner",["hrms.employees.view","hrms.employees.create","hrms.employees.edit","hrms.masters.view"]);
  const savedSections: string[] = [];
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/reference-masters/geography/seed-india-defaults") return json({ totalCreated: 0 });
    if (path === "/hrms/reference-masters/countries") return json({
      items: [{ id: "country-in", code: "IN", name: "India", status: "active" }], total: 1,
    });
    if (path === "/hrms/reference-masters/states") return json({
      items: [{ id: "state-up", code: "UP", name: "Uttar Pradesh", status: "active" }], total: 1,
    });
    if (path === "/hrms/reference-masters/cities") return json({
      items: [{ id: "city-noida", code: "NOIDA", name: "Noida", status: "active" }], total: 1,
    });
    if (path === "/hrms/core/employees" && route.request().method() === "GET") {
      if (url.searchParams.get("status") === "active") return json({ items: [managerCandidate], next_cursor: null });
      return json({ items: record ? [record] : [], next_cursor: null });
    }
    if (path === "/hrms/core/employees" && route.request().method() === "POST") {
      createBody = route.request().postDataJSON();
      record = {
        id: employeeId,
        ...createBody,
        department_name: null,
        manager_name: null,
        created_at: "2026-11-18T00:00:00.000Z",
        updated_at: "2026-11-18T00:00:00.000Z",
      };
      return json(record);
    }
    if (path.startsWith(`/hrms/core/employees/${employeeId}/details/`) && route.request().method() === "PUT") {
      savedSections.push(path.split("/").pop()!);
      return json({ saved: true });
    }
    if (/^\/hrms\/masters\/(companies|employee-categories|document-types|grades)$/.test(path)) {
      return json({ items: [], total: 0, page: 1, page_size: 100 });
    }
    if (path === `/hrms/core/employees/${employeeId}` && route.request().method() === "PATCH") {
      updateBody = route.request().postDataJSON();
      record = { ...record, ...updateBody, department_name: null, manager_name: null };
      return json(record);
    }
    if (path === `/hrms/core/employees/${employeeId}` && route.request().method() === "GET") {
      const {pan:_pan,aadhaar:_aadhaar,...safeRecord}=record??{};
      return json({employee:{...safeRecord,government_ids_saved:true},history:[]});
    }
    if (path === "/hrms/core/departments") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/designations" || path === "/hrms/core/locations") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/summary") return json({ employees: record ? 1 : 0, active_employees: record ? 1 : 0, departments: 0 });
    return json({ message: "Unexpected employee endpoint" }, 404);
  });
  await page.goto("/platform/employees");
  await page.getByRole("button", { name: "Add employee" }).click();
  const add = page.locator(".ae-page");
  await expect(add.getByRole("heading", { name: "Add Employee" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("add-employee.png"), fullPage: true });
  await add.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(add.getByRole("button", { name: "Employee ID is required." })).toBeVisible();
  expect(createBody).toBeNull();
  const basic = add.getByRole("button", { name: "Basic & personal information", exact: false });
  await basic.click();
  await expect(basic).toHaveAttribute("aria-expanded", "false");
  await basic.click();
  await add.getByRole("button", { name: "Expand all" }).click();
  const field = (label: string) => add.getByRole("textbox", { name: new RegExp(`^${label}`) });
  await field("Employee ID").fill("E-301");
  await field("First name").fill("Riya");
  await field("Last name").fill("Kapoor");
  await field("Father's").fill("Anil Kapoor");
  await add.getByRole("combobox", { name: /^Gender \*/ }).selectOption("female");
  await add.getByLabel(/^Date of birth \*/).fill("1995-03-10");
  await add.getByLabel(/^Date of joining \*/).fill("2026-03-01");
  await add.getByLabel(/^Reporting manager/).selectOption(managerId);
  await add.getByLabel("Probation (months)").fill("3");
  await add.getByRole("combobox", { name: /^Differently abled/ }).selectOption("no");
  await add.getByLabel("Passport number").fill("P1234567");
  await add.getByRole("button", { name: "Save draft" }).click();
  expect(await page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("zefohr-add-employee-draft"))?.[1] ?? "")).not.toContain("P1234567");
  await field("Mobile number").fill("+91 98765 43210");
  await field("Official email").fill("riya@example.test");
  await field("Emergency contact name").fill("Anil Kapoor");
  await field("Emergency mobile").fill("+91 98765 00000");
  await add.getByRole("textbox", { name: /^Address line 1/ }).first().fill("Sector 63");
  await add.getByRole("combobox", { name: /^State/ }).first().selectOption("Uttar Pradesh");
  await add.getByRole("textbox", { name: /^City/ }).first().fill("Noida");
  await add.getByRole("textbox", { name: /^PIN code/ }).first().fill("201301");
  await add.getByLabel("Aadhaar number").fill("123");
  await add.getByLabel("PAN number").fill("ABCDE1234F");
  await add.getByLabel("Bank account number").fill("123456789");
  await add.getByLabel("IFSC").fill("HDFC0001234");
  await add.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(add.getByRole("button", { name: "Aadhaar must be 12 digits." })).toBeVisible();
  await add.getByLabel("Aadhaar number").fill("123456789012");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await add.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(add.getByRole("status")).toContainText("Riya Kapoor was added.");
  expect(createBody).toMatchObject({
    employee_code: "E-301",
    full_name: "Riya Kapoor",
    work_email: "riya@example.test",
    employment_type: "full_time",
    manager_id: managerId,
    hire_date: "2026-03-01",
    confirmation_date:"2026-06-01",
    date_of_birth:"1995-03-10",
    current_address:"Sector 63",
    permanent_address:"Sector 63",
    permanent_same_as_current:true,
    pan:"ABCDE1234F",
    aadhaar:"123456789012",
  });
  expect(savedSections).toEqual(["family_details", "bank_details", "additional_details"]);
  await add.getByRole("link", { name: "View employees" }).click();
  const form = page.locator(".ew-wizard");
  if (isMobile) {
    await page.getByRole("button", { name: "Edit employee" }).click();
  } else {
    await page.locator("summary[aria-label='Actions for Riya Kapoor']").click();
    await page.getByRole("menuitem", { name: "Edit employee" }).click();
  }
  await page.locator(".employee-wall").getByRole("button", { name: "Edit" }).click();
  await form.getByLabel("Job title").fill("Senior People Operations Specialist");
  await expect(form.locator("#ew-pan")).toHaveValue("");
  await expect(form.locator("#ew-aadhaar")).toHaveValue("");
  await form.getByRole("checkbox",{name:"Remove saved PAN",exact:false}).check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Employee record updated.");
  expect(updateBody).toMatchObject({ job_title: "Senior People Operations Specialist",pan:null });
  expect(updateBody).not.toHaveProperty("aadhaar");
});

test("employee profile shows dated history and accepts a new work change", async ({ page, isMobile }) => {
  const employeeId = "20000000-0000-4000-8000-000000000041";
  const employee = {
    id: employeeId, employee_code: "E-401", full_name: "Jordan Lee",
    work_email: "jordan@example.test", phone: null, employment_type: "full_time",
    status: "active", hire_date: "2025-01-10", job_title: "People Partner",
    department_id: null, department_name: null, designation_id: null,
    designation_name: null, location_id: null, location_name: null,
    manager_id: null, manager_name: null,
  };
  const history: Array<Record<string, unknown>> = [{
    id: "50000000-0000-4000-8000-000000000041",
    change_type: "employee_created",
    effective_date: "2025-01-10",
    details: { employee_code: "E-401" },
    created_at: "2025-01-10T10:00:00.000Z",
    created_by_name: "Workspace Owner",
  }];
  const documentId = "70000000-0000-4000-8000-000000000041";
  let documents: Array<Record<string, unknown>> = [];
  const documentBytes = Buffer.from("%PDF-1.7");
  let submitted: Record<string, unknown> | null = null;
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/employees" && route.request().method() === "GET") {
      return json({ items: [employee], next_cursor: null });
    }
    if (path === `/hrms/core/employees/${employeeId}` && route.request().method() === "GET") {
      return json({ employee, history });
    }
    if (path === "/hrms/masters/document-types") return json({
      items: [{ id: "type-offer", name: "Offer letter", status: "active", applicable_employee_types: "", allowed_formats: "pdf", max_size_mb: 5 }],
      total: 1, page: 1, page_size: 100,
    });
    if (path === `/hrms/core/employees/${employeeId}/documents` && route.request().method() === "GET") {
      return json({ items: documents });
    }
    if (path === `/hrms/core/employees/${employeeId}/documents` && route.request().method() === "POST") {
      expect(route.request().headers()["content-type"]).toBe("application/octet-stream");
      expect(route.request().headers()["x-file-name"]).toBe("offer.pdf");
      expect(route.request().headers()["x-document-type-id"]).toBe("type-offer");
      expect(route.request().headers()["x-file-media-type"]).toBe("application/pdf");
      expect(route.request().postDataBuffer()).toEqual(documentBytes);
      documents = [{
        id: documentId, file_name: "offer.pdf", media_type: "application/pdf",
        byte_size: documentBytes.length, created_at: "2026-11-18T10:00:00.000Z",
      }];
      return json(documents[0]);
    }
    if (path === `/hrms/core/employees/${employeeId}/documents/${documentId}/content`) {
      return route.fulfill({ status: 200, contentType: "application/pdf", body: documentBytes });
    }
    if (path === `/hrms/core/employees/${employeeId}/history` && route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      history.unshift({
        id: "50000000-0000-4000-8000-000000000042",
        change_type: submitted.change_type,
        effective_date: submitted.effective_date,
        details: { note: submitted.details },
        created_at: "2026-11-18T10:00:00.000Z",
        created_by_name: "Workspace Owner",
      });
      return json(history[0]);
    }
    if (path === "/hrms/core/departments") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/designations" || path === "/hrms/core/locations") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/summary") return json({ employees: 1, active_employees: 1, departments: 0 });
    return json({ message: "Unexpected employee history endpoint" }, 404);
  });
  await page.goto("/platform/employees");
  await page.getByRole("button", { name: isMobile ? "View profile" : /^Jordan Lee/ }).click();
  await expect(page.getByRole("heading", { name: /Jordan Lee/ }).first()).toBeVisible();
  await page.getByRole("tab",{name:"Files",exact:true}).click();
  await expect(page.getByText("No employee files have been uploaded.")).toBeVisible();
  await page.getByRole("combobox", { name: /^Document type/ }).selectOption("type-offer");
  await page.getByLabel(/^Choose file/).setInputFiles({
    name: "offer.pdf", mimeType: "application/pdf", buffer: documentBytes,
  });
  await page.getByRole("button", { name: "Upload document" }).click();
  await expect(page.getByText("Employee document uploaded.")).toBeVisible();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Preview offer.pdf" })).toBeVisible();
  const documentDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  expect((await documentDownload).suggestedFilename()).toBe("offer.pdf");
  await page.getByRole("button", { name: "Close document preview" }).click();
  await page.getByRole("tab",{name:"Career History",exact:true}).click();
  await expect(page.getByText("Employee ID E-401", { exact: true })).toBeVisible();
  await page.getByText("Add an employment change").click();
  await page.getByLabel("Change type").selectOption("promotion");
  await page.getByLabel("Effective date").fill("2026-11-01");
  await page.getByLabel("Details").fill("Promoted to Senior People Partner.");
  await page.getByRole("button", { name: "Add history entry" }).click();
  await expect(page.getByText("Employment history added.", { exact: true })).toBeVisible();
  await expect(page.getByText("Promoted to Senior People Partner.", { exact: true })).toBeVisible();
  expect(submitted).toMatchObject({
    change_type: "promotion",
    effective_date: "2026-11-01",
    details: "Promoted to Senior People Partner.",
  });
});

test("organization designations can be created, archived and restored", async ({ page }) => {
  const designationId = "60000000-0000-4000-8000-000000000001";
  let designation: Record<string, unknown> | null = null;
  await configured(page);
  await page.route("**/platform/api/v1/hrms/core/designations**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/designations" && route.request().method() === "GET") {
      const includeArchived = url.searchParams.get("include_archived") === "true";
      return json({ items: designation && (!designation.archived_at || includeArchived) ? [designation] : [], next_cursor: null });
    }
    if (path === "/hrms/core/designations" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({ name: "People Partner", level: "L3" });
      designation = { id: designationId, ...body, archived_at: null, employee_count: 0 };
      return json(designation);
    }
    if (path === `/hrms/core/designations/${designationId}` && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      designation = { ...designation, ...body, archived_at: body.archived ? "2026-11-18T00:00:00.000Z" : null };
      return json(designation);
    }
    return json({ message: "Unexpected designation endpoint" }, 404);
  });
  await page.goto("/platform/designations");
  await expect(page.getByRole("heading", { name: "Designations", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add designation", exact: true }).click();
  await page.getByLabel("Designation name").fill("People Partner");
  await page.getByLabel("Legacy level text").fill("L3");
  await page.getByRole("button", { name: "Create designation" }).click();
  await expect(page.getByText("People Partner", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Designation archived.");
  await page.getByLabel("Show archived").check();
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Designation restored.");
  expect(designation?.archived_at).toBeNull();
});

test("work locations keep country and time zone while being archived", async ({ page }) => {
  const locationId = "60000000-0000-4000-8000-000000000002";
  let location: Record<string, unknown> | null = null;
  let submitted: Record<string, unknown> | null = null;
  await configured(page, "owner", ["hrms.masters.view", "hrms.masters.create", "hrms.masters.edit"]);
  await page.route("**/platform/api/v1/hrms/core/locations/extensions/meta", (route) => route.fulfill({
    json: { ready: true, validation_date: "2026-11-18", can_seed: false },
  }));
  await page.route("**/platform/api/v1/hrms/reference-masters/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/hrms/reference-masters/geography/seed-india-defaults") {
      return route.fulfill({ json: { totalCreated: 0 } });
    }
    if (path === "/hrms/reference-masters/countries") {
      return route.fulfill({ json: { items: [{ id: "country-in", code: "IN", name: "India", status: "active" }], total: 1 } });
    }
    if (path === "/hrms/reference-masters/states") {
      return route.fulfill({ json: { items: [{ id: "state-up", code: "UP", name: "Uttar Pradesh", status: "active" }], total: 1 } });
    }
    if (path === "/hrms/reference-masters/cities") {
      return route.fulfill({ json: { items: [{ id: "city-noida", code: "NOI", name: "Noida", status: "active" }], total: 1 } });
    }
    if (path === "/hrms/reference-masters/location_codes") {
      const items = Array.from({ length: 100 }, (_, index) => ({
        id: `location-code-${index + 1}`,
        code: `LOC-${String(index + 1).padStart(4, "0")}`,
        name: `LOC-${String(index + 1).padStart(4, "0")}`,
        status: "active",
        is_used: false,
      }));
      return route.fulfill({ json: { items, total: items.length } });
    }
    return route.fulfill({ status: 404, json: { message: `Unexpected reference master endpoint: ${path}` } });
  });
  await page.route("**/platform/api/v1/hrms/masters/companies**", (route) => route.fulfill({
    json: { items: [{ id: "company-1", code: "northwind", status: "active", legal_name: "Northwind India Private Limited" }], total: 1 },
  }));
  await page.route("**/platform/api/v1/hrms/core/locations**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/locations/extensions/meta") return json({ ready: true, validation_date: "2026-11-18", can_seed: false });
    if (path === "/hrms/core/locations" && route.request().method() === "GET") {
      const includeArchived = url.searchParams.get("include_archived") === "true";
      return json({ items: location && (!location.archived_at || includeArchived) ? [location] : [], next_cursor: null });
    }
    if (path === "/hrms/core/locations" && route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      location = { id: locationId, ...submitted, archived_at: null, employee_count: 0 };
      return json(location);
    }
    if (path === `/hrms/core/locations/${locationId}` && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      location = { ...location, ...body, archived_at: body.archived ? "2026-11-18T00:00:00.000Z" : null };
      return json(location);
    }
    return json({ message: "Unexpected location endpoint" }, 404);
  });
  await page.goto("/platform/locations");
  await expect(page.getByRole("heading", { name: "Work locations", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add location", exact: true }).click();
  await page.getByLabel("Location name").fill("Noida Office");
  await page.getByLabel("Country code").selectOption("IN");
  await page.getByLabel("State or region").selectOption("Uttar Pradesh");
  await page.getByRole("combobox", { name: /^City/ }).selectOption("Noida");
  await page.getByLabel("Time zone").selectOption("Asia/Kolkata");
  await page.locator(".hr-form-grid").getByLabel("Company").selectOption("company-1");
  await page.getByLabel("Location code").selectOption("LOC-0001");
  await page.getByRole("button", { name: "Create location" }).click();
  await expect(page.getByText("Noida Office", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Work location archived.");
  expect(submitted).toMatchObject({ country_code: "IN", timezone: "Asia/Kolkata", city: "Noida" });
});

test("departments with employees can be archived and restored without deleting assignments", async ({ page }) => {
  const departmentId = "60000000-0000-4000-8000-000000000003";
  let department: Record<string, unknown> = {
    id: departmentId,
    name: "People",
    code: "PEOPLE",
    parent_id: null,
    parent_name: null,
    archived_at: null,
    employee_count: 2,
  };
  await configured(page);
  await page.route("**/platform/api/v1/hrms/core/departments**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/departments" && route.request().method() === "GET") {
      const includeArchived = url.searchParams.get("include_archived") === "true";
      return json({ items: department.archived_at && !includeArchived ? [] : [department], next_cursor: null });
    }
    if (path === `/hrms/core/departments/${departmentId}` && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      department = { ...department, archived_at: body.archived ? "2026-11-18T00:00:00.000Z" : null };
      return json(department);
    }
    return json({ message: "Unexpected department endpoint" }, 404);
  });
  await page.goto("/platform/departments");
  await expect(page.getByRole("heading", { name: "Departments", exact: true })).toBeVisible();
  await expect(page.getByText(/2 employees/)).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Department archived.");
  await page.getByLabel("Show archived").check();
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.locator(".success-banner[role='status']")).toHaveText("Department restored.");
  expect(department.employee_count).toBe(2);
  expect(department.archived_at).toBeNull();
});

test("reporting structure includes every page of the tenant and filters through ancestors", async ({ page, isMobile }) => {
  const ceoId = "70000000-0000-4000-8000-000000000001";
  const leadId = "70000000-0000-4000-8000-000000000002";
  const analystId = "70000000-0000-4000-8000-000000000003";
  const supportId = "70000000-0000-4000-8000-000000000004";
  const ceo = {
    id: ceoId, employee_code: "E-001", full_name: "Maya Shah",
    job_title: "Chief Executive", department_name: "Leadership",
    manager_id: null, manager_name: null, status: "active",
  };
  const lead = {
    id: leadId, employee_code: "E-002", full_name: "Arjun Rao",
    job_title: "People Lead", department_name: "People",
    manager_id: ceoId, manager_name: "Maya Shah", status: "active",
  };
  const analyst = {
    id: analystId, employee_code: "E-003", full_name: "Riya Kapoor",
    job_title: "People Analyst", department_name: "People",
    manager_id: leadId, manager_name: "Arjun Rao", status: "on_leave",
  };
  const support = {
    id: supportId, employee_code: "E-004", full_name: "Noah Patel",
    job_title: "Client Support", department_name: "Customer Success",
    manager_id: ceoId, manager_name: "Maya Shah", status: "active",
  };
  const cursors: string[] = [];
  await configured(page);
  await page.route("**/platform/api/v1/hrms/core/employees**", async (route) => {
    const url = new URL(route.request().url());
    cursors.push(url.searchParams.get("cursor") ?? "first");
    const items = url.searchParams.has("cursor") ? [analyst, support] : [ceo, lead];
    return route.fulfill({
      status: 200,
      json: { items, next_cursor: url.searchParams.has("cursor") ? null : "org-chart-next" },
    });
  });
  await page.goto("/platform/reporting-structure");
  await expect(page.getByRole("heading", { name: "Reporting structure", exact: true })).toBeVisible();
  await expect(page.locator(".reporting-stat").first()).toContainText("4");
  await expect(page.getByText("Maya Shah", { exact: true })).toBeVisible();
  expect(cursors).toContain("org-chart-next");
  await page.getByLabel("Search reporting structure").fill("Client Support");
  await expect(page.getByText("Maya Shah", { exact: true })).toBeVisible();
  await expect(page.getByText("Noah Patel", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (isMobile) await expect(page.getByText(/Client Support/)).toBeVisible();
});

test("leave requests can be added and approved by an administrator", async ({ page }) => {
  const employee = {
    id: "20000000-0000-4000-8000-000000000001", employee_code: "E-101",
    full_name: "Jordan Lee", status: "active", job_title: "People Partner",
    department_name: "People",
  };
  let request: Record<string, unknown> | null = null;
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/employees") return json({ items: [employee], next_cursor: null });
    if (path === "/hrms/leave/types") return json({ items: [{
      id: "50000000-0000-4000-8000-000000000001",
      code: "annual", name: "Annual leave", description: null,
      accrual_mode: "annual", accrual_amount: "12.00",
      prorate_partial_periods: false, archived_at: null,
    }] });
    if (path === "/hrms/leave/requests" && route.request().method() === "GET") {
      return json({ items: request ? [{ ...employee, ...request }] : [] });
    }
    if (path === "/hrms/leave/requests" && route.request().method() === "POST") {
      request = {
        id: "40000000-0000-4000-8000-000000000001",
        ...route.request().postDataJSON(), status: "pending",
      };
      return json(request);
    }
    if (path === `/hrms/leave/requests/${request?.id}` && route.request().method() === "PATCH") {
      request = { ...request, ...route.request().postDataJSON() };
      return json(request);
    }
    return json({ message: "Unexpected test endpoint" }, 404);
  });
  await page.goto("/platform/leave");
  await expect(page.getByRole("heading", { name: "Leave", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add request" }).click();
  await page.getByRole("combobox", { name: /^Employee/ }).selectOption(employee.id);
  await page.getByLabel("From").fill("2026-12-01");
  await page.getByLabel("Through").fill("2026-12-02");
  await page.getByLabel("Reason").fill("Annual leave");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByRole("article").getByText("Pending", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Request approved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("article").getByText("Approved", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a separate payroll reviewer can approve and lock a submitted run", async ({ page }) => {
  const runId = "50000000-0000-4000-8000-000000000001";
  const currentUser = { id: "reviewer-user", enabledModules: ["hrms_core", "attendance", "payroll"] };
  let run: Record<string, unknown> = {
    id: runId, period_start: "2026-12-01", period_end: "2026-12-31", status: "pending_review",
    created_by: "maker-user", submitted_by: "maker-user", reviewed_by: null,
    submitted_at: "2026-12-01T08:00:00Z", decision_note: null, employee_count: 1,
  };
  const entry = {
    id: "60000000-0000-4000-8000-000000000001",
    employee_id: "20000000-0000-4000-8000-000000000001",
    employee_code: "E-101", full_name: "Jordan Lee",
    gross_amount: "50000.00", deductions_amount: "5000.00", net_amount: "45000.00",
  };
  await configured(page, "owner",
    ["hrms.payroll.view", "hrms.payroll.approve", "hrms.payroll.lock"], currentUser);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/payroll/runs" && method === "GET") return json({ items: [run] });
    if (path === `/hrms/payroll/runs/${runId}` && method === "GET") {
      return json({ ...run, entries: [entry] });
    }
    if (path === `/hrms/payroll/runs/${runId}/review` && method === "POST") {
      run = { ...run, status: "approved", reviewed_by: currentUser.id };
      return json(run);
    }
    if (path === `/hrms/payroll/runs/${runId}/lock` && method === "POST") {
      run = { ...run, status: "locked", locked_by: currentUser.id };
      return json(run);
    }
    if (path.startsWith("/hrms/attendance/payroll-month")) {
      return json({ period: "2026-12", locked: true, employees: [] });
    }
    return json({ message: "Unexpected test endpoint" }, 404);
  });

  await page.goto("/platform/payroll");
  await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Independent review" })).toBeVisible();
  await page.getByRole("button", { name: "Approve run" }).click();
  await expect(page.getByRole("heading", { name: "Approved for locking" })).toBeVisible();
  await page.getByRole("button", { name: "Lock payroll run" }).click();
  await expect(page.getByText("This payroll run is locked. Its entries can no longer be changed.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Super Admin can approve and lock their own submitted payroll run", async ({ page }) => {
  const runId = "50000000-0000-4000-8000-000000000003";
  let currentUser = {
    id: "super-admin-user", activeRoleCode: "super_admin",
    enabledModules: ["hrms_core", "attendance", "payroll"],
  };
  let run: Record<string, unknown> = {
    id: runId, period_start: "2026-11-01", period_end: "2026-11-30", status: "pending_review",
    created_by: currentUser.id, submitted_by: currentUser.id, reviewed_by: null,
    submitted_at: "2026-12-01T08:00:00Z", decision_note: null, employee_count: 1,
  };
  await configured(page, "owner",
    ["hrms.payroll.view", "hrms.payroll.approve", "hrms.payroll.lock"], currentUser);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/core/employees") return json({ items: [], next_cursor: null });
    if (path === "/hrms/payroll/runs" && method === "GET") return json({ items: [run] });
    if (path === `/hrms/payroll/runs/${runId}` && method === "GET") return json({ ...run, entries: [] });
    if (path === `/hrms/payroll/runs/${runId}/review` && method === "POST") {
      run = { ...run, status: "approved", reviewed_by: currentUser.id };
      return json(run);
    }
    if (path === `/hrms/payroll/runs/${runId}/lock` && method === "POST") {
      run = { ...run, status: "locked", locked_by: currentUser.id };
      return json(run);
    }
    return json({ message: "Unexpected test endpoint" }, 404);
  });

  await page.goto("/platform/payroll");
  await expect(page.getByRole("heading", { name: "November 2026" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Super Admin review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve run" })).toBeVisible();
  await page.getByRole("button", { name: "Approve run" }).click();
  await expect(page.getByRole("heading", { name: "Approved for locking" })).toBeVisible();
  await page.getByRole("button", { name: "Lock payroll run" }).click();
  await expect(page.getByText("This payroll run is locked. Its entries can no longer be changed.")).toBeVisible();
});

test("Super Admin can reverse a locked run with a reason and payment confirmation", async ({ page }) => {
  const runId = "50000000-0000-4000-8000-000000000002";
  let currentRun: Record<string, unknown> = {
    id: runId, period_start: "2026-11-01", period_end: "2026-11-30", status: "locked",
    created_by: "maker-user", submitted_by: "maker-user", reviewed_by: "reviewer-user",
    submitted_at: "2026-12-01T08:00:00Z", reviewed_at: "2026-12-01T09:00:00Z",
    locked_at: "2026-12-01T10:00:00Z", decision_note: null, employee_count: 1,
  };
  let reversalPayload: Record<string, unknown> | null = null;
  await configured(page);
  await page.route("**/platform/api/v1/auth/me", (route) => route.fulfill({
    json: {
      user: {
        ...user,
        activeRoleCode: "super_admin",
        permissionCodes: ["hrms.payroll.view", "hrms.payroll.lock"],
        enabledModules: ["hrms_core", "attendance", "payroll"],
      },
      csrf_token: "csrf-fixture",
    },
  }));
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/payroll/runs" && method === "GET") {
      return json({ items: [{ ...currentRun, employee_count: 1 }] });
    }
    if (path === `/hrms/payroll/runs/${runId}` && method === "GET") {
      return json({ ...currentRun, entries: [] });
    }
    if (path.startsWith("/hrms/attendance/payroll-month")) {
      return json({ period: "2026-11", locked: false });
    }
    if (path === `/hrms/payroll/runs/${runId}/reverse` && method === "POST") {
      reversalPayload = route.request().postDataJSON();
      currentRun = {
        ...currentRun,
        status: "reversed",
        reversed_at: "2026-12-02T10:00:00Z",
        reversal_reason: reversalPayload.reason,
        payment_not_sent_confirmed: reversalPayload.payment_not_sent_confirmed,
      };
      return json(currentRun);
    }
    return json({ message: "Unexpected payroll request" }, 404);
  });

  await page.goto("/platform/payroll");
  await expect(page.getByRole("heading", { name: "November 2026" })).toBeVisible();
  await page.getByRole("button", { name: "Reverse locked run" }).click();
  await page.getByLabel("Reason").fill("Correcting the approved salary values");
  await page.getByLabel("I confirm no bank transfer was sent for this payroll run.").check();
  await page.getByRole("button", { name: "Confirm reversal" }).click();
  await expect(page.getByText("This locked payroll run was reversed.")).toBeVisible();
  await expect(page.locator(".hr-status.reversed").last()).toContainText("Reversed");
  await expect(page.getByRole("button", { name: "Create corrected run" })).toBeVisible();
  await page.getByRole("button", { name: "Create corrected run" }).click();
  await expect(page.getByLabel("Payroll month")).toHaveValue("2026-11");
  expect(reversalPayload).toMatchObject({
    reason: "Correcting the approved salary values",
    payment_not_sent_confirmed: true,
  });
});

test("selects the existing payroll draft after a duplicate-period response", async ({ page }) => {
  const runId = "50000000-0000-4000-8000-000000000003";
  const existingRun = {
    id: runId, period_start: "2026-11-01", period_end: "2026-11-30", status: "draft",
    created_by: user.id, submitted_by: null, reviewed_by: null, submitted_at: null,
    reviewed_at: null, locked_at: null, decision_note: null, employee_count: 0,
  };
  await configured(page,"owner",["hrms.payroll.view","hrms.payroll.create","hrms.payroll.edit"]);
  await page.route("**/platform/api/v1/auth/me", (route) => route.fulfill({
    json: {
      user: {
        ...user,
        permissionCodes:["hrms.payroll.view","hrms.payroll.create","hrms.payroll.edit"],
        enabledModules:["hrms_core","attendance","payroll"],
      },
      csrf_token:"csrf-fixture",
    },
  }));
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({status,json:body});
    if (path === "/hrms/payroll/runs" && method === "GET") return json({items:[existingRun]});
    if (path === "/hrms/payroll/runs" && method === "POST") {
      return json({message:"A payroll run or employee entry already exists for this period."},409);
    }
    if (path === `/hrms/payroll/runs/${runId}` && method === "GET") {
      return json({...existingRun,entries:[]});
    }
    if (path === `/hrms/payroll/runs/${runId}/batch-preview`) {
      return json({period:"2026-11",basis:"working_days",eligible_count:0,items:[]});
    }
    if (path.startsWith("/hrms/attendance/payroll-month")) {
      return json({period:"2026-11",locked:true,employees:[]});
    }
    return json({message:"Unexpected payroll request"},404);
  });

  await page.goto("/platform/payroll");
  await page.getByRole("button",{name:"Create payroll run"}).click();
  await page.getByLabel("Payroll month").fill("2026-11");
  await page.getByRole("button",{name:"Create draft"}).click();
  await expect(page.getByText(
    "November 2026 payroll run already exists. Opened the existing run.",
    {exact:true},
  )).toBeVisible();
  await expect(page.getByRole("heading",{name:"November 2026"})).toBeVisible();
});

test("payroll page explains its module requirements when not enabled", async ({ page }) => {
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/platform/api/v1", "");
    if (path === "/hrms/payroll/runs") {
      return route.fulfill({ status: 403, json: {
        code: "MODULE_NOT_ENABLED",
        message: "This module is not enabled for the current subscription.",
      } });
    }
    return route.fulfill({ json: { items: [] } });
  });
  await page.goto("/platform/payroll");
  await expect(page.getByRole("heading", { name: "Payroll isn’t enabled" })).toBeVisible();
  await expect(page.getByText(/HRMS Core and Attendance modules/)).toBeVisible();
});

test("employees can request attendance corrections without choosing another employee", async ({ page }) => {
  await configured(page, "employee");
  let posted: Record<string, unknown> | null = null;
  const correction = {
    id: "30000000-0000-4000-8000-000000000001",
    work_date: "2026-11-18",
    requested_status: "absent",
    check_in_at: null,
    check_out_at: null,
    reason: "I worked remotely and missed the punch.",
    request_status: "pending",
    decision_note: null,
    decided_at: null,
    created_at: "2026-11-18T08:00:00.000Z",
  };
  await page.route("**/platform/api/v1/hrms/attendance/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/hrms/attendance/my") {
      return route.fulfill({ json: {
        timezone: "Asia/Kolkata",
        employee: { id: "20000000-0000-4000-8000-000000000001", full_name: "Preview Reviewer", employee_code: "E-1" },
        records: [],
        corrections: posted ? [correction] : [],
      } });
    }
    if (path === "/hrms/attendance/corrections" && route.request().method() === "POST") {
      posted = route.request().postDataJSON();
      return route.fulfill({ json: correction });
    }
    return route.fulfill({ status: 404, json: { message: "Unexpected attendance request" } });
  });
  await page.goto("/platform/my-attendance");
  await expect(page.getByRole("heading", { name: "My attendance" })).toBeVisible();
  await page.getByLabel("Correction work date").fill(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()));
  await page.getByLabel("Requested status").selectOption("absent");
  await page.getByLabel("Reason for this correction").fill("I worked remotely and missed the punch.");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Correction request sent to your manager" })).toBeVisible();
  expect(posted).not.toBeNull();
  expect(posted).not.toHaveProperty("employee_id");
  expect(posted?.status).toBe("absent");
});

test("managers get a team attendance view and can approve a pending correction", async ({ page }) => {
  await configured(page, "manager", ["hrms.attendance.view", "hrms.attendance.approve"], { enabledModules: ["attendance"] });
  let decided = false;
  const correction = {
    id: "30000000-0000-4000-8000-000000000001",
    employee_id: "20000000-0000-4000-8000-000000000001",
    employee_code: "E-1",
    full_name: "Direct Report",
    work_date: "2026-11-17",
    requested_status: "present",
    check_in_at: "2026-11-17T03:30:00.000Z",
    check_out_at: "2026-11-17T12:30:00.000Z",
    reason: "Forgot to submit the check-in.",
    status: "pending",
    decision_note: null,
    created_at: "2026-11-17T13:00:00.000Z",
  };
  await page.route("**/platform/api/v1/hrms/attendance/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown) => route.fulfill({ json: body });
    if (path === "/hrms/attendance/team") return json({
      work_date: "2026-11-18",
      timezone: "Asia/Kolkata",
      manager: { full_name: "Preview Reviewer" },
      summary: { active_employees: 1, marked: 0, present: 0, absent: 0, half_day: 0, on_leave: 0 },
      items: [{
        employee_id: correction.employee_id, employee_code: "E-1", full_name: "Direct Report",
        job_title: "Analyst", department_name: "Operations", attendance_id: null,
        status: null, check_in_at: null, check_out_at: null, note: null,
      }],
    });
    if (path === "/hrms/attendance/corrections" && route.request().method() === "GET") {
      return json({ timezone: "Asia/Kolkata", items: decided ? [] : [correction] });
    }
    if (path === `/hrms/attendance/corrections/${correction.id}` && route.request().method() === "PATCH") {
      expect(route.request().postDataJSON().status).toBe("approved");
      decided = true;
      return json({ ...correction, status: "approved" });
    }
    return route.fulfill({ status: 404, json: { message: "Unexpected attendance request" } });
  });
  await page.goto("/platform/team-attendance");
  await expect(page.getByRole("heading", { name: "Team attendance" })).toBeVisible();
  await expect(page.getByText("Direct Report")).toBeVisible();
  await expect(page.getByText("Not marked")).toBeVisible();
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("link", { name: "Review corrections" }).click();
  await expect(page.getByRole("heading", { name: "Attendance corrections" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Direct Report" })).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Correction approved and attendance updated.", { exact: true })).toBeVisible();
  expect(decided).toBe(true);
});

test("HR can configure accrual rules and employee leave balances", async ({ page }) => {
  await configured(page, "hr_admin");
  const leaveTypeId = "50000000-0000-4000-8000-000000000001";
  let leaveType: Record<string, unknown> | null = null;
  let balanceConfigured = false;
  let savedSetup: Record<string, unknown> | null = null;
  await page.route("**/platform/api/v1/hrms/leave/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/leave/types" && route.request().method() === "GET") {
      return json({ items: leaveType ? [leaveType] : [] });
    }
    if (path === "/hrms/leave/types" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body.accrual_mode).toBe("annual");
      leaveType = {
        id: leaveTypeId, ...body, accrual_amount: String(body.accrual_amount), archived_at: null,
      };
      return json(leaveType);
    }
    if (path === "/hrms/leave/balances" && route.request().method() === "GET") {
      return json({
        type: leaveType, as_of: "2026-11-18", timezone: "Asia/Kolkata",
        items: [{
          employee_id: "20000000-0000-4000-8000-000000000001",
          employee_code: "E-101", full_name: "Jordan Lee", department_name: "People",
          accrual_start_on: balanceConfigured ? "2026-01-01" : null,
          opening_balance: balanceConfigured ? 2 : 0, adjustments: 0, used_days: 0,
          accrued_days: balanceConfigured ? 10 : 0, configured: balanceConfigured,
          available_days: balanceConfigured ? 12 : null,
        }],
      });
    }
    if (path === `/hrms/leave/balances/20000000-0000-4000-8000-000000000001/${leaveTypeId}` && route.request().method() === "PUT") {
      savedSetup = route.request().postDataJSON();
      balanceConfigured = true;
      return json({ id: "balance-one", ...savedSetup });
    }
    return json({ message: "Unexpected leave policy request" }, 404);
  });
  await page.goto("/platform/leave-policies");
  await expect(page.getByRole("heading", { name: "Leave policies" })).toBeVisible();
  await page.getByLabel("Code").fill("annual_leave");
  await page.getByLabel("Display name").fill("Annual leave");
  await page.getByLabel("Accrual mode").selectOption("annual");
  await page.getByLabel("Days per interval").fill("12");
  await page.getByRole("button", { name: "Create leave type" }).click();
  await expect(page.locator(".success-banner[role='status']")).toContainText("Leave type created");
  await page.getByRole("tab", { name: "Balances" }).click();
  await expect(page.getByText("Jordan Lee", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Set up" }).click();
  await page.getByLabel("Accrual starts on").fill("2026-01-01");
  await page.getByLabel("Opening balance (days)").fill("2");
  await page.getByRole("button", { name: "Save balance" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Employee balance setup saved" })).toBeVisible();
  expect(savedSetup).toEqual({ accrual_start_on: "2026-01-01", opening_balance: 2 });
  await expect(page.getByText("12.00", { exact: true })).toBeVisible();
});

test("employees submit leave for their own profile, view history and cancel pending requests", async ({ page }) => {
  const requestId = "40000000-0000-4000-8000-000000000001";
  let request: Record<string, unknown> | null = null;
  let submitted: Record<string, unknown> | null = null;
  await configured(page, "employee");
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === "/hrms/leave/my/types") return json({ items: [{ code: "annual", name: "Annual leave", description: null }] });
    if (path === "/hrms/leave/my" && route.request().method() === "GET") {
      return json({ employee: { full_name: "Jordan Lee", employee_code: "E-101" }, timezone: "Asia/Kolkata", items: request ? [request] : [] });
    }
    if (path === "/hrms/leave/my" && route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      request = {
        id: requestId, ...submitted, status: "pending", decision_note: null,
        created_at: "2026-11-18T08:00:00Z",
      };
      return json(request);
    }
    if (path === `/hrms/leave/requests/${requestId}/history`) {
      return json({ items: [{ event_type: "submitted", previous_status: null, status: "pending", note: "Planned leave", actor_name: "Jordan Lee", created_at: "2026-11-18T08:00:00Z" }] });
    }
    if (path === `/hrms/leave/requests/${requestId}/cancel` && route.request().method() === "POST") {
      request = { ...request, status: "cancelled", decision_note: "Cancelled by employee." };
      return json(request);
    }
    return json({ message: "Unexpected employee leave request" }, 404);
  });
  await page.goto("/platform/my-leave");
  await expect(page.getByRole("heading", { name: "My leave" })).toBeVisible();
  await page.getByLabel("From").fill("2099-05-01");
  await page.getByLabel("Through").fill("2099-05-02");
  await page.getByLabel("Reason").fill("Family plans");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Leave request submitted" })).toBeVisible();
  expect(submitted).not.toHaveProperty("employee_id");
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByText("Request submitted", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel request" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Leave request cancelled" })).toBeVisible();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
});

test("managers review scoped leave requests from the team calendar", async ({ page }) => {
  const requestId = "40000000-0000-4000-8000-000000000002";
  const today = new Date();
  const monthEnd = new Date(today.getFullYear(), today.getMonth()+1, 0).getDate();
  const start = new Date(today.getFullYear(), today.getMonth(), Math.min(today.getDate()+2, monthEnd));
  const startsOn = `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,"0")}-${String(start.getDate()).padStart(2,"0")}`;
  let status: "pending" | "approved" = "pending";
  await configured(page, "manager", ["hrms.leave.approve"], { enabledModules: ["leave"] });
  await page.route("**/platform/api/v1/hrms/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (body: unknown, code = 200) => route.fulfill({ status: code, json: body });
    if (path === "/hrms/leave/my/types") return json({ items: [{ code: "annual", name: "Annual leave" }] });
    if (path === "/hrms/leave/calendar") return json({
      from: url.searchParams.get("from"), to: url.searchParams.get("to"), timezone: "Asia/Kolkata",
      items: [{
        id: requestId, employee_id: "30000000-0000-4000-8000-000000000001", leave_type: "annual",
        starts_on: startsOn, ends_on: startsOn, reason: "Family plans", status,
        employee_code: "E-203", full_name: "Sam Rivera", department_name: "Support",
      }],
    });
    if (path === `/hrms/leave/requests/${requestId}/review` && route.request().method() === "PATCH") {
      status = route.request().postDataJSON().status;
      return json({ id: requestId, status });
    }
    if (path === `/hrms/leave/requests/${requestId}/history`) {
      return json({ items: [{ event_type: "submitted", previous_status: null, status: "pending", note: null, actor_name: "Sam Rivera", created_at: "2026-11-18T08:00:00Z" }] });
    }
    return json({ message: "Unexpected team leave request" }, 404);
  });
  await page.goto("/platform/team-leave");
  await expect(page.getByRole("heading", { name: "Leave calendar" })).toBeVisible();
  await expect(page.getByText("Sam Rivera", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Leave request approved.", { exact: true })).toBeVisible();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
});

test("payroll administrators configure and archive employer-defined setup", async ({ page }) => {
  const groupId="60000000-0000-4000-8000-000000000001";
  const componentId="70000000-0000-4000-8000-000000000001";
  let group:Record<string,unknown>|null=null;
  let component:Record<string,unknown>|null=null;
  await configured(page);
  await page.route("**/platform/api/v1/hrms/payroll/setup/**",async(route)=>{
    const path=new URL(route.request().url()).pathname.replace("/platform/api/v1","");
    const method=route.request().method();
    const json=(body:unknown,status=200)=>route.fulfill({status,json:body});
    if(path==="/hrms/payroll/setup/pay-groups"&&method==="GET")return json({items:group?[group]:[]});
    if(path==="/hrms/payroll/setup/components"&&method==="GET")return json({items:component?[component]:[]});
    if(path==="/hrms/payroll/setup/pay-groups"&&method==="POST"){
      group={id:groupId,...route.request().postDataJSON(),archived_at:null};
      return json(group);
    }
    if(path==="/hrms/payroll/setup/components"&&method==="POST"){
      component={id:componentId,...route.request().postDataJSON(),archived_at:null};
      return json(component);
    }
    if(path===`/hrms/payroll/setup/components/${componentId}/archive`&&method==="POST"){
      component={...component,archived_at:"2026-11-18T08:00:00Z"};
      return json(component);
    }
    return json({message:"Unexpected payroll setup request"},404);
  });
  await page.goto("/platform/payroll-settings");
  await expect(page.getByRole("heading",{name:"Payroll setup"})).toBeVisible();
  await page.getByRole("button",{name:"Add pay group"}).click();
  await page.getByRole("textbox",{name:"Code",exact:true}).fill("operations");
  await page.getByRole("textbox",{name:"Name",exact:true}).fill("Operations");
  await page.getByLabel("Currency code").fill("INR");
  await page.getByRole("button",{name:"Create pay group"}).click();
  await expect(page.getByRole("status").filter({ hasText: "Pay group created" })).toBeVisible();
  await expect(page.getByText("Operations",{exact:true})).toBeVisible();
  await page.goto("/platform/payroll/salary-components");
  await page.getByRole("link",{name:"Add salary component"}).click();
  await page.getByLabel("Component name").fill("Travel allowance");
  await page.getByLabel("Component code").fill("travel_allowance");
  await page.getByLabel("Component type").selectOption("earning");
  await page.getByLabel("Calculated as").selectOption("manual");
  await page.getByRole("button",{name:"Save component"}).click();
  await expect(page.getByText("Travel allowance",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Archive Travel allowance"}).click();
  await expect(page.getByText("Archived",{exact:true})).toBeVisible();
});

test("payroll administrators can download a locked run statement",async({page})=>{
  const runId="80000000-0000-4000-8000-000000000001";
  let exported=false;
  const run={
    id:runId,period_start:"2026-11-01",period_end:"2026-11-30",status:"locked",
    created_by:"owner-one",submitted_by:"maker-one",submitted_at:"2026-12-01T10:00:00Z",
    reviewed_by:"reviewer-two",reviewed_at:"2026-12-01T11:00:00Z",decision_note:null,
    locked_by:"reviewer-two",locked_at:"2026-12-01T11:10:00Z",employee_count:1,
  };
  const detail={...run,entries:[{
    id:"entry-one",employee_id:"employee-one",employee_code:"E-101",full_name:"Jordan Lee",
    department_name:"People",gross_amount:"50000.00",deductions_amount:"5000.00",
    net_amount:"45000.00",currency:"INR",note:"Private note",
  }]};
  await configured(page);
  await page.route("**/platform/api/v1/hrms/**",async(route)=>{
    const url=new URL(route.request().url());
    const path=url.pathname.replace("/platform/api/v1","");
    const json=(body:unknown)=>route.fulfill({status:200,json:body});
    if(path==="/hrms/payroll/runs")return json({items:[run]});
    if(path==="/hrms/core/employees")return json({items:[]});
    if(path===`/hrms/payroll/runs/${runId}`)return json(detail);
    if(path===`/hrms/payroll/runs/${runId}/statement`){
      exported=true;
      return route.fulfill({
        status:200,
        headers:{
          "content-type":"text/csv; charset=utf-8",
          "content-disposition":'attachment; filename="zefohr-payroll-2026-11-statement.csv"',
        },
        body:"\uFEFFemployee_code,gross_amount,deductions_amount,net_amount\r\nE-101,50000.00,5000.00,45000.00",
      });
    }
    return route.fulfill({status:404,json:{message:"Unexpected payroll request"}});
  });
  await page.goto("/platform/payroll");
  await expect(page.getByRole("button",{name:"Download locked CSV"})).toBeVisible();
  const downloadPromise=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download locked CSV"}).click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toBe("zefohr-payroll-2026-11-statement.csv");
  expect(exported).toBe(true);
});

test("employee dashboard shows only the signed-in employee's own records",async({page},testInfo)=>{
  await configured(page,"employee");
  const calls:string[]=[];
  await page.route("**/platform/api/v1/hrms/**",async(route)=>{
    const path=new URL(route.request().url()).pathname.replace("/platform/api/v1","");
    calls.push(path);
    const json=(body:unknown)=>route.fulfill({status:200,json:body});
    if(path==="/hrms/core/employees/me")return json({employee:{
      employee_code:"E-101",full_name:"Jordan Lee",job_title:"People Partner",department_name:"People",
      designation_name:"Senior Partner",location_name:"Noida",manager_name:"Casey Morgan",
      employment_type:"full_time",status:"active",hire_date:"2024-06-01",
    }});
    if(path==="/hrms/attendance/my")return json({timezone:"Asia/Kolkata",
      employee:{full_name:"Jordan Lee",employee_code:"E-101"},
      records:[{id:"attendance-one",work_date:"2026-11-18",status:"present"}],
      corrections:[{id:"correction-one",request_status:"pending",work_date:"2026-11-17"}],
    });
    if(path==="/hrms/attendance/my/holidays")return json({timezone:"Asia/Kolkata",items:[]});
    if(path==="/hrms/leave/my/balances")return json({timezone:"Asia/Kolkata",as_of:"2026-12-24",
      items:[{id:"balance-one",code:"annual",name:"Annual leave",available_days:8,used_days:2,configured:true}],
    });
    if(path==="/hrms/leave/my")return json({employee:{full_name:"Jordan Lee",employee_code:"E-101"},
      timezone:"Asia/Kolkata",items:[{id:"leave-one",leave_type:"annual",
        starts_on:"2026-12-01",ends_on:"2026-12-02",status:"pending"}],
    });
    if(path==="/hrms/leave/my/types")return json({items:[{code:"annual",name:"Annual leave"}]});
    if(path==="/hrms/core/onboarding/my-tasks")return json({employee:{full_name:"Jordan Lee"},
      items:[{id:"task-one",title:"Review the handbook",due_date:"2026-11-25",status:"in_progress"}],
    });
    if(path==="/hrms/payroll/my/periods")return json({items:[
      {run_id:"run-one",period_start:"2026-10-01",period_end:"2026-10-31",locked_at:"2026-11-01T08:00:00Z"},
      {run_id:"run-unlocked",period_start:"2026-11-01",period_end:"2026-11-30",locked_at:null},
    ]});
    if(path==="/hrms/core/employees/me/documents")return json({items:[]});
    return route.fulfill({status:404,json:{message:"Unexpected employee-home request"}});
  });
  await page.goto("/platform/");
  await expect(page.getByRole("heading",{name:/Good (morning|afternoon|evening),/})).toBeVisible();
  await expect(page.getByText("Jordan Lee",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Hours worked this week"})).toBeVisible();
  await expect(page.locator(".employee-kpi.teal").getByText("2",{exact:true})).toBeVisible();
  await expect(page.locator(".employee-kpi.rust")).toContainText("Hours this week");
  await expect(page.getByRole("heading",{name:"Onboarding"})).toBeVisible();
  await expect(page.getByText("Review the handbook").first()).toBeVisible();
  await page.getByRole("tab",{name:"Leave"}).click();
  await expect(page.getByRole("heading",{name:"Leave balances"})).toBeVisible();
  await expect(page.getByText("Annual leave",{exact:true}).first()).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("employee-dashboard.png"),fullPage:true});
  await page.getByRole("tab",{name:"Payslips & documents"}).click();
  await expect(page.getByRole("heading",{name:"My payslips"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Download payslip for Oct 2026"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Download payslip for Nov 2026"})).toHaveCount(0);
  await expect(page.getByRole("link",{name:"View my attendance"}).first()).toHaveAttribute("href","#employee-tabs");
  await expect(page.getByRole("link",{name:"Plan time away"}).first()).toHaveAttribute("href","#employee-tabs");
  await expect(page.getByText("Casey Morgan",{exact:true})).toHaveCount(0);
  await expect(page.getByText("Team at a glance",{exact:true})).toHaveCount(0);
  expect(calls).toEqual(expect.arrayContaining([
    "/hrms/core/employees/me","/hrms/attendance/my","/hrms/leave/my",
    "/hrms/attendance/my/holidays","/hrms/leave/my/balances","/hrms/leave/my/types",
    "/hrms/core/onboarding/my-tasks","/hrms/payroll/my/periods","/hrms/core/employees/me/documents",
  ]));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test("employee payslip shows saved component lines and prints without workspace controls",async({page},testInfo)=>{
  await configured(page,"employee",["hrms.payroll.self_view"],{enabledModules:["payroll"]});
  await page.route("**/platform/api/v1/hrms/payroll/my",async(route)=>route.fulfill({
    status:200,
    json:{
      company_name:"Aster Manufacturing Pvt Ltd",
      employee:{
        employee_code:"EMP-001",full_name:"Jordan Lee",
        department_name:"Operations",designation_name:"Operations Manager",
      },
      items:[{
        run_id:"locked-november",period_start:"2026-11-01",period_end:"2026-11-30",
        locked_at:"2026-12-01T08:00:00Z",currency:"INR",
        scheduled_working_days:"20.00",payable_working_days:"18.00",lop_working_days:"2.00",
        gross_amount:"37800.00",deductions_amount:"2120.00",net_amount:"35680.00",
        breakdown_available:true,
        earnings_lines:[
          {name:"Basic",amount:"27000.00"},
          {name:"House Rent Allowance",amount:"10800.00"},
        ],
        deduction_lines:[
          {name:"Employee PF",amount:"1620.00"},
          {name:"Advance recovery: Advance repayment",amount:"500.00"},
        ],
      }],
    },
  }));
  await page.goto("/platform/my-payslips");
  await expect(page.getByRole("heading",{name:"Payslip for November 2026"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Aster Manufacturing Pvt Ltd"})).toBeVisible();
  await expect(page.getByText("Basic",{exact:true})).toBeVisible();
  await expect(page.getByText("House Rent Allowance",{exact:true})).toBeVisible();
  await expect(page.getByText("Employee PF",{exact:true})).toBeVisible();
  await expect(page.getByText("Advance recovery: Advance repayment",{exact:true})).toBeVisible();
  await expect(page.getByText("Payable working days",{exact:true})).toBeVisible();
  await expect(page.locator(".ess-payslip-print").getByText("₹35,680.00",{exact:true})).toBeVisible();
  await expect(page.getByText("Employer’s signature",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath("employee-payslip.png"),fullPage:true});
  await page.emulateMedia({media:"print"});
  await expect(page.locator(".ess-payslip-print")).toHaveCSS("visibility","visible");
  await expect(page.locator(".no-print").first()).toHaveCSS("display","none");
});
