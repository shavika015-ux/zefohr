import { test, expect, type Page } from "@playwright/test";

const user = {
  id: "setup-user",
  tenantId: "setup-tenant",
  fullName: "Setup Reviewer",
  email: "setup@example.test",
  role: "owner",
  activeRoleCode: "super_admin",
  workspaceName: "Northwind India",
  permissionCodes: ["hrms.masters.view", "hrms.masters.edit", "hrms.payroll.setup", "hrms.employees.view", "hrms.employees.edit"],
  enabledModules: ["hrms_core", "attendance", "leave", "payroll"],
  availableRoles: [{ code: "super_admin", name: "Super Admin" }],
};
const employee = {
  id: "employee-1",
  company_id: null,
  employee_code: "EMP-001",
  full_name: "Aarav Mehta",
  work_email: "aarav@example.test",
  phone: null,
  employment_type: "full_time",
  status: "active",
  hire_date: "2026-01-15",
  job_title: "Analyst",
  department_id: null,
  department_name: null,
  designation_id: null,
  designation_name: null,
  location_id: null,
  location_name: null,
  manager_id: null,
  manager_name: null,
  government_ids_saved: false,
};

async function configure(page: Page, requested: string[], ready = false, initialSetup: Record<string, unknown> = {}) {
  const setup: Record<string, unknown> = { ...initialSetup };
  let location = {
    id: "location-1", name: "Mumbai office", city: "Mumbai", state: "Maharashtra",
    address: "Andheri East", postal_code: "400069", company_id: "company-1", employee_count: 84, archived_at: null,
  };
  let holidayCalendar = {
    id: "calendar-mah-2027", code: "MH-2027", name: "Maharashtra", calendar_year: 2027,
    optional_holiday_limit: 0, status: "active", locations: [] as Array<{ id: string; name: string }>,
  };
  let sensitive = { responsible_person_pan: false };
  const setupOptions = [
    ["company-setup:details:industry", "information_technology", "Information Technology"],
    ["company-setup:details:employees", "1_10", "1–10"],
    ["company-setup:pay-cycle:pay_period", "monthly", "1st – end of month"],
    ["company-setup:pay-cycle:pay_period", "weekly", "Weekly"],
    ["company-setup:pay-cycle:pay_period", "biweekly", "Bi-weekly"],
    ["company-setup:pay-cycle:pay_period", "semi_monthly", "Semi-monthly (1st–15th and 16th–end)"],
    ["company-setup:pay-cycle:inputs_lock", "20th", "20th"],
    ["company-setup:pay-cycle:inputs_lock", "23rd", "23rd"],
    ["company-setup:pay-cycle:inputs_lock", "25th", "25th"],
    ["company-setup:pay-cycle:inputs_lock", "28th", "28th"],
    ["company-setup:pay-cycle:pay_day", "last_working_day", "Last working day"],
    ["company-setup:pay-cycle:pay_day", "first_next_month", "1st of next month"],
    ["company-setup:pay-cycle:pay_day", "third_next_month", "3rd of next month"],
    ["company-setup:pay-cycle:pay_day", "fifth_next_month", "5th of next month"],
    ["company-setup:pay-cycle:pay_day", "seventh_next_month", "7th of next month"],
    ["company-setup:details:pay_practices", "minimum_wages", "Workers on minimum wages", "Minimum wages"],
    ["company-setup:details:pay_practices", "overtime", "Overtime pay", "Overtime rules"],
    ["company-setup:details:pay_practices", "multi_state", "Offices in more than one state", "Multi-state PT and LWF"],
    ["company-setup:details:pay_practices", "bonus_threshold", "Employees within a statutory bonus eligibility range", "Statutory bonus"],
    ["company-setup:portal:sections", "80c", "80C"],
    ["company-setup:portal:sections", "80d", "80D"],
  ].map(([master_key, code, name, description], index) => ({
    id: `setup-option-${index + 1}`,
    master_key: master_key!,
    code: code!,
    name: name!,
    description: description ?? null,
    sort_order: index + 1,
    is_active: true,
    is_system: true,
  }));
  const seedComponentRules: Record<string, {
    description: string; taxable: boolean; pf_wage: boolean | null; esi_wage: boolean;
    bonus_wage: boolean; gratuity_wage: boolean; counts_as_wages: boolean;
  }> = {
    basic: { description:"50% of gross",taxable:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,counts_as_wages:true },
    dearness_allowance: { description:"Linked to VDA",taxable:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,counts_as_wages:true },
    house_rent_allowance: { description:"40% / 50% of Basic",taxable:false,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    special_allowance: { description:"Balance of gross",taxable:true,pf_wage:null,esi_wage:true,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    conveyance_allowance: { description:"Flat",taxable:true,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    shift_night_allowance: { description:"Per shift",taxable:true,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    overtime: { description:"2× ordinary rate",taxable:true,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    minimum_wage_top_up: { description:"Shortfall vs rate",taxable:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,counts_as_wages:true },
    arrears: { description:"From revisions",taxable:true,pf_wage:true,esi_wage:true,bonus_wage:true,gratuity_wage:true,counts_as_wages:true },
    commission_incentive: { description:"Flat",taxable:true,pf_wage:false,esi_wage:true,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    statutory_bonus: { description:"From bonus rules",taxable:true,pf_wage:false,esi_wage:false,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
    leave_encashment: { description:"Per-day × days",taxable:false,pf_wage:false,esi_wage:false,bonus_wage:false,gratuity_wage:false,counts_as_wages:false },
  };
  let payComponents = [
    ["basic", "Basic"], ["dearness_allowance", "Dearness Allowance"], ["house_rent_allowance", "House Rent Allowance"],
    ["special_allowance", "Special Allowance"], ["conveyance_allowance", "Conveyance Allowance"],
    ["shift_night_allowance", "Shift/Night Allowance"], ["overtime", "Overtime"],
    ["minimum_wage_top_up", "Minimum Wage Top-up"], ["arrears", "Arrears"],
    ["commission_incentive", "Commission / Incentive"], ["statutory_bonus", "Statutory Bonus"],
    ["leave_encashment", "Leave Encashment"],
  ].map(([code, name]) => ({
    id: `component-${code}`, code, name, name_on_payslip: null, description: seedComponentRules[code]?.description ?? null,
    component_type: "earning", calculation_basis: "manual", pay_frequency: "monthly",
    amount_per_month: null, rounding_rule: "nearest_rupee", effective_from: null,
    prorate_by_paid_days: null,
    bonus_wage: seedComponentRules[code]?.bonus_wage ?? null,
    gratuity_wage: seedComponentRules[code]?.gratuity_wage ?? null,
    counts_as_wages: seedComponentRules[code]?.counts_as_wages ?? null,
    taxable: seedComponentRules[code]?.taxable ?? null, archived_at: null,
    pf_wage: seedComponentRules[code]?.pf_wage ?? null, esi_wage: seedComponentRules[code]?.esi_wage ?? null,
  }));
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    requested.push(`${path}${url.search}`);

    if (path === "/hrms/company-setup") return json({
      ready: true, items: setup, sensitive, sensitiveStorageReady: true,
      validatedSteps: ready ? ["details"] : [],
    });
    if (path === "/hrms/company-setup/options") return json({ items: setupOptions });
    if (path === "/hrms/company-setup/minimum-wage-rates" && route.request().method() === "GET") {
      return json({ items: [{ id: "rate-zone-i", state_name: "Maharashtra", zone_name: "Zone I", status: "active", is_verified: true }] });
    }
    if (path === "/hrms/company-setup/responsible-person-pan" && route.request().method() === "PUT") {
      sensitive = { responsible_person_pan: true };
      return json({ saved: true });
    }
    if (path.startsWith("/hrms/company-setup/")) {
      const step = path.split("/").pop()!;
      setup[step] = route.request().postDataJSON().data;
      return json({ step, data: setup[step] });
    }
    if (path === "/hrms/reference-masters/countries") {
      return json({ items: [{ id: "country-in", code: "IN", name: "India", status: "active" }], total: 1 });
    }
    if (path === "/hrms/reference-masters/geography/seed-india-defaults") return json({ totalCreated: 0 });
    if (path === "/hrms/reference-masters/states") {
      return json({ items: [
        { id: "state-ka", code: "KA", name: "Karnataka", status: "active" },
        { id: "state-mh", code: "MH", name: "Maharashtra", status: "active" },
      ], total: 2 });
    }
    if (path === "/hrms/reference-masters/cities") {
      const items = url.searchParams.get("parent_id") === "state-ka"
        ? [{ id: "city-blr", code: "BLR", name: "Bengaluru", status: "active" }]
        : [{ id: "city-mum", code: "MUM", name: "Mumbai", status: "active" }];
      return json({ items, total: items.length });
    }
    if (path === "/hrms/reference-masters/location_codes") {
      const items = Array.from({ length: 100 }, (_, index) => ({
        id: `location-code-${index + 1}`,
        code: `LOC-${String(index + 1).padStart(4, "0")}`,
        name: `LOC-${String(index + 1).padStart(4, "0")}`,
        status: "active",
        is_used: false,
      }));
      return json({ items, total: items.length });
    }
    // No shared lists here, so the page uses the company's own geography masters.
    if (path.startsWith("/hrms/core/locations/global-geography/")) return json({ items: [] });
    if (path === "/hrms/core/locations/extensions/meta") {
      return json({ ready: true, validation_date: "2026-12-25", can_seed: false });
    }
    if (path === "/hrms/core/locations" && route.request().method() === "GET") {
      return json({ items: ready ? [location] : [] });
    }
    if (path === "/hrms/core/locations/location-1" && route.request().method() === "PATCH") {
      location = { ...location, ...route.request().postDataJSON() };
      return json(location);
    }
    if (path === "/hrms/work-schedule" && route.request().method() === "GET") {
      return json({ settings_configured: ready, calendar_schema_ready: true, calendars: [holidayCalendar] });
    }
    if (path === "/hrms/work-schedule/calendars/calendar-mah-2027" && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      holidayCalendar = {
        ...holidayCalendar,
        locations: (body.location_ids as string[]).map((id) => ({ id, name: id === location.id ? location.name : id })),
      };
      return json({ ...holidayCalendar, location_ids: body.location_ids });
    }
    if (path === "/hrms/payroll/setup/statutory-contributions/effective") {
      const type = url.searchParams.get("contribution_type") ?? "pf";
      return json({ item: ready ? {
        id: `${type}-master-rule`, contribution_type: type, wage_ceiling: "15000.00",
        employee_rate: "12.0000", employer_rate: "12.0000", epf_rate: "3.6700", eps_rate: "8.3300",
        effective_from: "2024-01-01", effective_to: null, status: "active",
      } : null });
    }
    if (path === "/hrms/payroll/setup/statutory-contributions") {
      const type = url.searchParams.get("contribution_type") ?? "pf";
      return json({ items: ready ? [{
        id: `${type}-master-rule`, contribution_type: type, wage_ceiling: "15000.00",
        employee_rate: "12.0000", employer_rate: "12.0000", epf_rate: "3.6700", eps_rate: "8.3300",
        effective_from: "2024-01-01", effective_to: null, status: "active",
      }] : [] });
    }
    if (path === "/hrms/payroll/setup/components" && route.request().method() === "GET") {
      return json({ items: ready ? payComponents : [] });
    }
    if (path === "/hrms/payroll/setup/components" && route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      const created = { ...body, id: `component-${body.code}`, archived_at: null };
      payComponents = [...payComponents, created];
      return json(created);
    }
    if (path.startsWith("/hrms/payroll/setup/components/") && route.request().method() === "PATCH") {
      const id = path.split("/").pop()!;
      let updated: Record<string, unknown> | undefined;
      payComponents = payComponents.map((component) => {
        if (component.id !== id) return component;
        updated = { ...component, ...route.request().postDataJSON() };
        return updated as typeof component;
      });
      return updated ? json(updated) : json({ message: "Component not found" }, 404);
    }
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/hrms/core/admin-dashboard") return json({
      role_counts: { super_admin: 1, hr: 0, payroll: 0, managers: 0, employees: 0 },
      invites: { count: 0, roles: [], oldest_days: null }, locations: ready ? 1 : 0,
      missing_ptrc: [], missing_esi: [], missing_calendar: [],
      no_approver: { requests: 0, staff: 0 }, salary_pending: 0,
    });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf-test" });
    if (path === "/auth/logout") return json({ success: true });
    if (path === "/portal/subscription") return json({
      plan: { code: "trial", name: "Trial" }, status: "trial",
      started_at: "2026-12-01T00:00:00Z", end_date: "2026-12-31T00:00:00Z",
      days_remaining: 20, grace_ends_at: null, cancel_at_period_end: false,
      auto_renew: false, user_limit: 20, active_users: 1, over_limit_by: 0,
      modules: ["hrms_core", "attendance", "leave", "payroll"], severity: "info",
    });
    if (path === "/portal/payments") return json({ items: [], next_cursor: null });
    if (path === "/hrms/core/summary") return json({ employees: ready ? 1 : 0, departments: ready ? 1 : 0 });
    if (path === "/hrms/core/dashboard") return json({
      summary: { employees: 1, active_employees: 1, new_hires_this_month: 0, departments: 1 },
      monthly_hires: [], department_distribution: [], recent_employees: [],
    });
    if (path === "/hrms/core/employees") {
      const matches = url.searchParams.get("search") ? [employee] : ready ? [employee] : [];
      return json({ items: matches, next_cursor: null, total: matches.length, page: 1, page_size: 25, total_pages: 1 });
    }
    if (path === `/hrms/core/employees/${employee.id}`) return json({ employee, history: [] });
    if (path === `/hrms/core/employees/${employee.id}/documents`) return json({ items: [] });
    if (path === "/hrms/masters/companies/meta") return json({ ready: true, permissions: { edit: true } });
    if (path === "/hrms/masters/companies") return json({
      items: [{
        id: "company-1", code: "northwind", status: ready ? "active" : "draft",
        legal_name: ready ? "Northwind India Private Limited" : null,
        registered_address: ready ? "New Delhi" : null,
        registered_country_code: ready ? "IN" : null,
        website: null, registration_present: { pan: ready, tan: ready },
      }],
      total: 1, page: 1, page_size: 100,
    });
    if (path === "/hrms/masters/companies/company-1" && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      return json({
        id: "company-1", code: "northwind", status: "draft",
        legal_name: body.legal_name, trade_name: body.trade_name ?? null,
        registered_address: body.registered_address, registered_country_code: "IN",
        address_line1: body.address_line1 ?? null, city: body.city ?? null,
        state: body.state ?? null, postal_code: body.postal_code ?? null,
        registration_present: { pan: false, tan: false },
      });
    }
    if (path.startsWith("/hrms/")) {
      const users = path === "/hrms/users" && ready ? [{ id: "user-1" }, { id: "user-2" }] : ready ? [{ id: "record-1" }] : [];
      return json({ items: users, total: users.length, page: 1, page_size: 100 });
    }
    return json({ message: `Unexpected fixture request: ${path}` }, 404);
  });
}

test("Super Admin can open the dashboard before setup is complete", async ({ page }, testInfo) => {
  await configure(page, []);
  await page.goto("/platform/");

  await expect(page).toHaveURL(/\/platform\/$/);
  await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs your attention" })).toBeVisible();
  await expect(page.locator(".sj-dashboard")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("super-admin-dashboard.png"), fullPage: true });

  await page.goto("/platform/organization");
  await expect(page).toHaveURL(/\/platform\/organization$/);

  await page.goto("/platform/getting-started");
  await expect(page.locator(".sj-dashboard")).toBeVisible();
});

test("every admin tab keeps My Space in the top bar", async ({ page }, testInfo) => {
  await configure(page, [], true);
  await page.route("**/platform/api/v1/hrms/users/roles", (route) => route.fulfill({ json: { roles: [], permissions: [], assignable_user_permissions: [] } }));
  await page.route(/\/platform\/api\/v1\/hrms\/.*approval-workflows/, (route) => route.fulfill({ json: { items: [], total: 0, page: 1, page_size: 100 } }));
  for (const path of ["", "team", "company-setup", "locations?setupReturn=locations&create=1", "locations", "masters/approval-workflows", "settings/more"]) {
    await page.goto(`/platform/${path}`);
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".topbar-space-tab")).toHaveText("My Space");
    await expect(page.locator(".topbar-page-title")).toHaveCount(0);
    await expect(page.locator(".module-page-tabs")).toHaveCount(0);
    const tabs = page.getByRole("navigation", { name: "Admin pages" });
    await expect(tabs).toHaveCount(1);
    await expect(tabs.getByRole("link")).toHaveText(["Admin dashboard", "Users and roles", "Company setup", "Locations", "Workflows", "Settings"]);
    await expect(tabs.locator("[aria-current=page]")).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath(`${path.replace(/\W+/g, "-") || "home"}.png`) });
  }
  await page.goto("/platform/employees");
  await expect(page.locator(".topbar-page-title")).toHaveText("Employees");
});

test("completed setup shows a dashboard button and opens the dashboard", async ({ page }, testInfo) => {
  await configure(page, [], true);
  await page.goto("/platform/getting-started");

  await expect(page.getByText("7 of 7 steps complete")).toBeVisible();
  await expect(page.getByText("9 of 9 readiness checks complete")).toBeVisible();
  const dashboardButton = page.getByRole("link", { name: "Go to dashboard" });
  await expect(dashboardButton).toHaveAttribute("href", "/platform/");
  await page.screenshot({ path: testInfo.outputPath("getting-started-complete.png"), fullPage: true });
  await dashboardButton.click();

  await expect(page).toHaveURL(/\/platform\/$/);
  await expect(page.locator(".sj-dashboard")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Admin dashboard" })).toBeVisible();
});

test("the PDF setup journey links to existing setup pages and reports unavailable steps", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, requested);
  await page.goto("/platform/getting-started");

  await expect(page.locator(".topbar-page-title")).toHaveText("Getting started");
  await expect(page.getByRole("navigation", { name: "Workspace spaces" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
  await expect(page.locator(".module-page-tabs")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Getting started" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Welcome, Setup\./ })).toBeVisible();
  await expect(page.getByText("1 of 7 steps complete")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your first payroll" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who does what" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Need help?" })).toBeVisible();
  await expect(page.getByText("Steps 1 to 3 and 7")).toBeVisible();
  await expect(page.getByRole("link", { name: "Start" }).first()).toHaveAttribute("href", "/platform/company-setup");
  const shellColors = await page.evaluate(() => ({
    header: getComputedStyle(document.querySelector(".topbar")!).backgroundColor,
    navigation: getComputedStyle(document.querySelector(".sidebar")!).backgroundColor,
  }));
  expect(shellColors.header).toBe(shellColors.navigation);
  expect(shellColors.header).toBe("rgb(0, 41, 122)");
  await page.screenshot({ path: testInfo.outputPath("getting-started.png"), fullPage: true });
  await expect(page.getByRole("link", { name: "Continue setup" })).toHaveAttribute("href", "/platform/company-setup");
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  await page.getByRole("link", { name: "Continue setup" }).click();

  await expect(page.getByRole("heading", { name: "Set up your company", exact: true })).toBeVisible();
  if (await page.evaluate(() => window.innerWidth > 960)) {
    await expect(page.getByRole("navigation", { name: "Workspace spaces" }).getByRole("link", { name: "My Space" })).toBeVisible();
  }
  await expect(page.locator(".module-page-tabs")).toHaveCount(0);
  const progressCount = await page.evaluate(() => window.innerWidth <= 800);
  await expect(progressCount ? page.locator(".cs-progress-count-mobile") : page.locator(".cs-progress-count-desktop"))
    .toContainText("0 of 13 steps");
  for (const section of ["Company", "Head office", "How you pay people", /^Payroll so far/]) {
    await expect(page.getByRole("region", { name: section, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Create Company" })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("company-setup-head-office.png"), fullPage: true });
  if (await page.evaluate(() => window.innerWidth > 800)) {
    const fields = page.getByRole("region", { name: "Head office" }).locator(".cs-field");
    const boxes = await Promise.all((await fields.all()).map((field) => field.boundingBox()));
    expect(boxes).toHaveLength(4);
    expect(Math.max(...boxes.map((box) => box!.y)) - Math.min(...boxes.map((box) => box!.y))).toBeLessThan(5);
  }
});

test("Manage Account progress uses the same seven saved-state steps", async ({ page }, testInfo) => {
  await configure(page, []);
  await page.goto("/platform/settings/account");

  const progress = page.locator(".setup-progress");
  await expect(progress).toHaveCount(1);
  if (testInfo.project.name === "mobile") await expect(progress).toBeHidden();
  else await expect(progress).toBeVisible();
  await expect(progress).toContainText("1 of 7 steps");
  await expect(progress.locator(".setup-progress-bar")).toHaveAttribute("aria-valuemax", "7");
  await expect(progress.locator("a")).toHaveAttribute("href", "/platform/company-setup");
});

test("each company setup step shows its form from the design and fits the screen", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const requested: string[] = [];
  await configure(page, requested);
  const titles = ["Set up your company", "Tax details", "Locations and registrations", "Pay cycle", "Salary components", "Provident Fund", "Employees' State Insurance", "Professional Tax and Labour Welfare Fund", "Minimum wages", "Bonus and gratuity", "Portal and declarations", "Employees", "YTD import"];
  for (const [index, title] of titles.entries()) {
    await page.goto(`/platform/company-setup?step=${index + 1}`);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`step-${String(index + 1).padStart(2, "0")}.png`), fullPage: true });
  }
  await expect.poll(() => requested.some((path) => path === "/hrms/payroll/setup/statutory-contributions?contribution_type=pf")).toBe(true);
});

test("company setup navigation switches to grouped chips on mobile", async ({ page }, testInfo) => {
  await configure(page, []);
  await page.goto("/platform/company-setup?step=4");
  const desktopNavigation = page.getByRole("navigation", { name: "Company setup steps" });
  const mobileNavigation = page.locator(".cs-mobile-nav");

  if (testInfo.project.name === "mobile") {
    await expect(desktopNavigation).toBeHidden();
    await expect(mobileNavigation).toBeVisible();
    await expect(mobileNavigation).toContainText("Payroll rules");
    await expect(mobileNavigation.locator(".cs-mobile-group-heading span")).toHaveText(/\d of 2 done/);
    await expect(page.getByRole("group", { name: "Payroll rules steps" }).getByRole("button", { name: "Pay cycle" })).toHaveAttribute("aria-current", "step");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("company-setup-mobile-group-nav.png"), fullPage: true });
    await page.getByRole("button", { name: "Next setup group" }).click();
    await expect(page).toHaveURL(/step=6$/);
    await expect(mobileNavigation).toContainText("Compliance");
  } else {
    await expect(desktopNavigation).toBeVisible();
    await expect(mobileNavigation).toBeHidden();
  }
});

test("pay cycle shows four periods, four cut-off days, and five pay days", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, requested);
  await page.goto("/platform/company-setup?step=4");

  const period = page.getByRole("combobox", { name: "Pay period", exact: true });
  const cutoff = page.getByRole("combobox", { name: "Cut-off", exact: true });
  const payday = page.getByRole("combobox", { name: "Pay day", exact: true });
  await expect(period.locator("option")).toHaveCount(4);
  await expect(cutoff.locator("option")).toHaveCount(4);
  await expect(payday.locator("option")).toHaveCount(5);
  await expect(period).toContainText("Weekly");
  await expect(cutoff).toContainText("23rd");
  await expect(payday).toContainText("3rd of next month");
  await page.screenshot({ path: `generated-artifacts/pay-cycle-options-${testInfo.project.name}.png`, fullPage: true });

  await period.selectOption({ label: "Bi-weekly" });
  await cutoff.selectOption({ label: "23rd" });
  await payday.selectOption({ label: "3rd of next month" });
  await page.getByRole("button", { name: "Save and next" }).click();
  await expect.poll(() => requested.some((path) => path === "/hrms/company-setup/pay-cycle")).toBe(true);
  await expect(page).toHaveURL(/step=5$/);
});

test("locations are selected from the registrations table without a second dropdown", async ({ page }, testInfo) => {
  await configure(page, [], true);
  await page.goto("/platform/company-setup?step=3");

  await expect(page.getByRole("heading", { name: "Mumbai office", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Choose location to edit" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mumbai office" })).toBeVisible();
  const editor = page.getByRole("region", { name: "Mumbai office location details and registrations" });
  const locationDetails = editor.locator(".cs-location-fields").first();
  await expect(locationDetails.getByLabel("State", { exact: true })).toHaveCount(0);
  await expect(locationDetails.getByLabel("City", { exact: true })).toHaveCount(0);
  await expect(locationDetails.getByLabel("Time zone", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: `generated-artifacts/company-setup-locations-${testInfo.project.name}.png`, fullPage: true });
});

test("setup-return Add location uses master data and returns the saved location to setup", async ({ page }, testInfo) => {
  await configure(page, [], true);
  let submitted: Record<string, unknown> | null = null;
  await page.route("**/platform/api/v1/hrms/core/locations", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    submitted = route.request().postDataJSON();
    return route.fulfill({ status: 200, json: { id: "location-2", ...submitted, archived_at: null, employee_count: 0 } });
  });
  await page.goto("/platform/locations?create=1&setupReturn=locations&selected=location-1&company=company-1");

  await expect(page.locator(".topbar-page-title")).toHaveCount(0);
  await expect(page.locator(".module-page-tabs")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Locations and registrations" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add location" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Location", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "About this location" })).toBeVisible();
  for (const label of ["Location name", "Code", "Type", "Country", "State", "City", "Address", "Pincode", "Time zone"]) {
    await expect(page.getByLabel(label, { exact: false }).first()).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Save and add another" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save location" })).toBeVisible();
  await page.screenshot({ path: `generated-artifacts/location-master-add-form-${testInfo.project.name}.png`, fullPage: true });
  await expect(page.getByLabel("Company", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("GST state code", { exact: true })).toHaveCount(0);
  const code = page.getByRole("combobox", { name: /^Code/ });
  await expect(code).toHaveValue("LOC-0001");
  await page.getByLabel("Location name", { exact: false }).fill("Mumbai branch");
  await page.getByLabel("Country", { exact: false }).selectOption("IN");
  await page.getByRole("combobox", { name: /^State/ }).selectOption("Maharashtra");
  await page.getByRole("combobox", { name: /^City/ }).selectOption("Mumbai");
  await page.getByLabel("Address", { exact: false }).fill("Andheri East, Mumbai");
  await page.getByLabel("Pincode", { exact: false }).fill("400069");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(page).toHaveURL(/company-setup\?step=3&location=location-2$/);
  expect(submitted).toMatchObject({
    company_id: "company-1",
    code: "LOC-0001",
    country_code: "IN",
    state: "Maharashtra",
    city: "Mumbai",
    postal_code: "400069",
    is_head_office: false,
  });
});

test("head office state and city choices come from the geography masters", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, requested);
  await page.goto("/platform/company-setup?step=1");
  const headOffice = page.getByRole("region", { name: "Head office" });
  const state = headOffice.locator("select").nth(0);
  const city = headOffice.locator("select").nth(1);

  await expect(state.locator('option[value="Maharashtra"]')).toHaveCount(1);
  await expect(state.locator('option[value="Karnataka"]')).toHaveCount(1);
  await state.selectOption({ label: "Maharashtra" });
  await expect(city.locator('option[value="Mumbai"]')).toHaveCount(1);
  await expect(city.locator('option[value="Bengaluru"]')).toHaveCount(0);
  await city.selectOption({ label: "Mumbai" });

  await state.selectOption({ label: "Karnataka" });
  await expect(city.locator('option[value="Bengaluru"]')).toHaveCount(1);
  await expect(city).toHaveValue("");
  await page.screenshot({ path: testInfo.outputPath("head-office-geography.png"), fullPage: true });
  expect(requested).toContain("/hrms/reference-masters/states?page=1&page_size=100&status=active&parent_id=country-in");
  expect(requested).toContain("/hrms/reference-masters/cities?page=1&page_size=100&status=active&parent_id=state-mh");
  expect(requested).toContain("/hrms/reference-masters/cities?page=1&page_size=100&status=active&parent_id=state-ka");
});

test("step C updates the setup additions when pay-practice chips change", async ({ page }, testInfo) => {
  await configure(page, []);
  await page.goto("/platform/company-setup?step=1");
  const additions = page.locator(".cs-practice-summary");
  await expect(additions).toContainText("Select a pay practice");

  for (const practice of [
    "Workers on minimum wages",
    "Overtime pay",
    "Offices in more than one state",
    "Employees within a statutory bonus eligibility range",
  ]) {
    await page.getByRole("button", { name: new RegExp(practice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
  }

  await expect(additions).toHaveText("Adds to your setup: Minimum wages · Overtime rules · Multi-state PT and LWF · Statutory bonus");
  await page.screenshot({ path: testInfo.outputPath("pay-practice-additions.png"), fullPage: true });
  await page.getByRole("button", { name: /Overtime pay/ }).click();
  await expect(additions).toHaveText("Adds to your setup: Minimum wages · Multi-state PT and LWF · Statutory bonus");
});

test("saving company details continues directly to Tax details", async ({ page }) => {
  await configure(page, []);
  await page.goto("/platform/company-setup");
  await page.getByLabel("Legal name *").fill("Northwind India Private Limited");
  await page.getByLabel("Industry *").selectOption({ label: "Information Technology" });
  await page.getByLabel("Employees *").selectOption({ label: "1–10" });
  await page.getByLabel("Address *").fill("10 Main Road");
  await page.getByLabel("PIN code *").fill("110001");
  await page.getByRole("checkbox", { name: /I'm the owner or authorised/ }).check();
  const saved = page.waitForRequest((request) => request.method() === "PATCH" && request.url().endsWith("/hrms/masters/companies/company-1"));
  await page.getByRole("button", { name: "Create Company" }).click();

  const saveRequest = await saved;
  expect(saveRequest.postDataJSON()).toMatchObject({
    legal_name: "Northwind India Private Limited",
    registered_country_code: "IN",
    registered_address: "10 Main Road, 110001",
  });
  await expect(page).toHaveURL(/\/platform\/company-setup\?step=2$/);
  await expect(page.getByRole("heading", { name: "Tax details", exact: true })).toBeVisible();
});

test("responsible person's PAN is editable and saved through the protected endpoint", async ({ page }) => {
  const requested: string[] = [];
  await configure(page, requested);
  await page.goto("/platform/company-setup?step=2");

  const personalPan = page.getByLabel("Personal PAN");
  await expect(personalPan).not.toHaveAttribute("readonly", "");
  await personalPan.fill("abcde1234f");
  await expect(page.getByText("✓ Valid format")).toBeVisible();
  const secretRequest = page.waitForRequest((request) =>
    request.method() === "PUT" && request.url().endsWith("/hrms/company-setup/responsible-person-pan"));
  const settingsRequest = page.waitForRequest((request) =>
    request.method() === "PUT" && request.url().endsWith("/hrms/company-setup/tax"));
  await page.getByRole("button", { name: "Save and next" }).click();

  expect((await secretRequest).postDataJSON()).toEqual({ pan: "ABCDE1234F" });
  expect((await settingsRequest).postDataJSON().data).not.toHaveProperty("responsible_pan");
  await expect(page).toHaveURL(/\/platform\/company-setup\?step=3$/);
  await page.goto("/platform/company-setup?step=2");
  await expect(page.getByText("✓ Saved securely (hidden)")).toBeVisible();
  await expect(personalPan).toHaveValue("");
});

test("locations step saves its address and offers the configured state wage zone", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, requested, true, {
    "minimum-wages": { rates: [{ state: "Maharashtra · Zone I", skill: "Unskilled", basic: "1000", vda: "100", from: "2026-01" }] },
  });
  await page.goto("/platform/company-setup?step=3");
  const editor = page.getByRole("region", { name: "Mumbai office location details and registrations" });
  const address = editor.getByLabel("Address", { exact: true });
  const wageZone = editor.getByLabel("Minimum wage zone");
  const calendar = editor.getByLabel("Holiday calendar");
  await expect(address).toHaveValue("Andheri East");
  await address.fill("Andheri East, Mumbai 400069");
  await wageZone.selectOption({ label: "Zone I" });
  await expect(wageZone).toHaveValue("Zone I");
  await calendar.selectOption({ label: "Maharashtra · 2027" });
  await page.screenshot({ path: testInfo.outputPath("location-address-and-wage-zone.png"), fullPage: true });

  const savedLocation = page.waitForRequest((request) => request.method() === "PATCH" && request.url().endsWith("/hrms/core/locations/location-1"));
  const savedCalendar = page.waitForRequest((request) => request.method() === "PATCH" && request.url().endsWith("/hrms/work-schedule/calendars/calendar-mah-2027"));
  await page.getByRole("button", { name: "Save and next" }).click();
  expect((await savedLocation).postDataJSON()).toEqual({ address: "Andheri East, Mumbai 400069" });
  expect((await savedCalendar).postDataJSON()).toMatchObject({
    code: "MH-2027", name: "Maharashtra", calendar_year: 2027, location_ids: ["location-1"], status: "active",
  });
  await expect(page).toHaveURL(/\/platform\/company-setup\?step=4$/);
  expect(requested).toContain("/hrms/company-setup/locations");
});

test("pay-component master shows the pictured earnings matrix by category", async ({ page }, testInfo) => {
  await configure(page, [], true);
  await page.goto("/platform/payroll-settings?step=components");
  await expect(page).toHaveURL(/\/platform\/payroll\/salary-components$/);

  await expect(page.getByRole("heading", { name: "Salary components" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Earnings 12/ })).toBeVisible();
  const table = page.getByRole("table", { name: "Salary component classifications" });
  await expect(table.getByRole("columnheader", { name: "Calculation" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Income tax" })).toBeVisible();
  await expect(table.getByRole("row", { name: /Basic Fixed 50% of gross Wages/ })).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(13);
  await page.getByRole("tab", { name: /Reimbursements 0/ }).click();
  await expect(page.getByText("No components in this category yet.")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("pay-component-reference-table.png"), fullPage: true });
});

test("PF registration shows employee counts and uses the statutory master in its contribution and salary test", async ({ page }, testInfo) => {
  await configure(page, [], true);
  await page.goto("/platform/company-setup?step=6");

  const registration = page.getByRole("region", { name: "Registration" });
  await expect(registration.getByRole("columnheader", { name: "Employees" })).toBeVisible();
  await expect(registration.locator("tbody tr").first().getByRole("cell").last()).toHaveText("84");

  const contribution = page.getByRole("region", { name: "Contribution" });
  const employeeRate = contribution.getByLabel("Employee rate · PF");
  await expect(employeeRate).toHaveValue("12");
  await expect(contribution).toContainText("currently effective PF rule in the Statutory Contributions master");

  const salaryTest = page.locator(".cs-card.is-test");
  await expect(salaryTest).toContainText("Employee EPF · 12%");
  await expect(salaryTest).toContainText("Employer EPS · 8.33%");
  await expect(salaryTest).toContainText("Employer EPF remainder");
  await expect(salaryTest).toContainText("EDLI");
  await expect(salaryTest).toContainText("Admin charges");
  await expect(salaryTest).toContainText("Employer share subtotal");
  await expect(salaryTest).toContainText("PF master rule effective 2024-01-01");
  await page.screenshot({ path: testInfo.outputPath("pf-registration-master-test.png"), fullPage: true });
  await employeeRate.selectOption("10");
  await expect(salaryTest).toContainText("Employee EPF · 10%");

  await page.goto("/platform/company-setup?step=7");
  await page.getByLabel("Employee share · ESI").selectOption("0");
  await expect(page.getByRole("combobox", { name: "Ceiling", exact: true })).toHaveValue("15000");
  await page.getByRole("combobox", { name: "Ceiling", exact: true }).selectOption("25000");
});

test("salary component setup uses the master entries and saves rule changes there", async ({ page }, testInfo) => {
  const requested: string[] = [];
  await configure(page, requested, true);
  await page.route("**/platform/api/v1/hrms/payroll/setup/salary-structures**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const lines = Array.from({ length: 12 }, (_, index) => index);
    if (path.endsWith("/salary-structures")) return route.fulfill({ json: { items: [{ id: "template-1", code: "standard", name: "Standard", status: "active" }] } });
    if (path.endsWith("/preview")) return route.fulfill({ json: { total_allocated_monthly: "0", lines: [] } });
    return route.fulfill({ json: { lines: lines.map((index) => ({ pay_component_id: templateComponentIds[index], calculation_method: "fixed_monthly", fixed_monthly_amount: "1", percent_of_ctc: null, formula: null })) } });
  });
  const listed = page.waitForResponse((response) => response.url().endsWith("/hrms/payroll/setup/components"));
  await page.goto("/platform/company-setup?step=5");
  const templateComponentIds: string[] = (await (await listed).json()).items.map((item: { id: string }) => item.id);

  await expect(page.getByRole("heading", { name: "Salary components" })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Earnings/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: /Salary template/ }).selectOption("template-1");
  await expect(page.getByRole("button", { name: "Basic: counts as wages" })).toBeDisabled();
  await page.getByLabel("Sample annual CTC (₹)").fill("1200000");
  const componentTable = page.getByRole("table");
  await expect(componentTable.getByRole("columnheader", { name: "Prorate" })).toHaveCount(0);
  const basicRow = componentTable.locator("tbody tr").first();
  await expect(basicRow).toContainText("Basic");
  await expect(basicRow).toContainText("Fixed");
  await expect(basicRow).toContainText("50% of gross");
  await expect(componentTable.locator("tbody tr")).toHaveCount(12);
  await expect(page.getByText(/excluded allowances reach 50% or more of total remuneration/i)).toBeVisible();
  await expect(page.getByText("Leave Encashment")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("salary-component-setup.png"), fullPage: true });
  const patch = page.waitForRequest((request) => request.method() === "PATCH" && request.url().endsWith("/hrms/payroll/setup/components/component-basic"));
  await page.getByRole("button", { name: "Basic: counts as wages" }).click();
  expect((await patch).postDataJSON()).toEqual({ counts_as_wages: false });

  await page.getByRole("link", { name: "Open component master" }).click();
  await expect(page).toHaveURL(/\/platform\/payroll\/salary-components$/);
  await expect(page.getByRole("heading", { name: "Salary components" })).toBeVisible();
  await page.getByRole("link", { name: "Add salary component" }).click();
  await page.getByLabel("Component name").fill("Internet allowance");
  await expect(page.getByLabel("Amount per month (₹)")).toHaveValue("");
  await expect(page.getByRole("switch", { name: "Taxable: Not configured" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("pay-component-master-form.png"), fullPage: true });
  const created = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/hrms/payroll/setup/components"));
  await page.getByRole("button", { name: "Save component" }).click();
  const payload = (await created).postDataJSON();
  expect(payload).toMatchObject({
    code: "internet_allowance", name: "Internet allowance", name_on_payslip: null,
    pay_frequency: "monthly", amount_per_month: null, rounding_rule: "nearest_rupee",
    effective_from: null, taxable: null, pf_wage: null, esi_wage: null,
    prorate_by_paid_days: null, bonus_wage: null, gratuity_wage: null, counts_as_wages: null,
  });
});

test("save and next stores the step's choices and moves on; skip stores nothing", async ({ page }) => {
  const requested: string[] = [];
  await configure(page, requested);
  const options = page.waitForResponse((response) => response.url().endsWith("/hrms/company-setup/options"));
  await page.goto("/platform/company-setup?step=11");
  const { items } = await (await options).json() as { items: Array<{ id: string; master_key: string }> };
  const sections = items.filter((option) => option.master_key === "company-setup:portal:sections").map((option) => option.id);
  expect(sections).toHaveLength(2);
  await page.getByRole("button", { name: "80D" }).click();
  const saved = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/hrms/company-setup/portal"));
  await page.getByRole("button", { name: "Save and next" }).click();
  expect((await saved).postDataJSON().data.sections).toEqual(sections);
  await expect(page).toHaveURL(/step=12$/);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page).toHaveURL(/step=13$/);
  expect(requested).not.toContain("/hrms/company-setup/employees");
});

test("a configured company opens the setup overview before continuing", async ({ page }, testInfo) => {
  await configure(page, [], true);
  await page.goto("/platform/company-setup");
  await expect(page.getByRole("heading", { name: /payroll in \d+ steps?$|^Ready for .* payroll$/ })).toBeVisible();
  await expect(page.getByText("Steps done", { exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Compliance readiness" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("overview.png"), fullPage: true });
  await page.getByRole("button", { name: /^Continue:/ }).click();
  await expect(page).toHaveURL(/step=\d+$/);
});

test("the go-live check is a separate route and blocks payroll until required data is saved", async ({ page }) => {
  await configure(page, []);
  await page.goto("/platform/go-live-check");

  await expect(page.getByRole("heading", { name: "Go-live check" })).toBeVisible();
  await expect(page.getByText("0 of 9 checks complete")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Complete the open checks first" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Finish setup" })).toHaveAttribute("href", "/platform/company-setup");
  await expect(page.getByRole("link", { name: "Review payroll" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Company details", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "PF and ESI rules" })).toBeVisible();
});

test("the go-live check only enables payroll review after every required record exists", async ({ page }) => {
  await configure(page, [], true);
  await page.goto("/platform/go-live-check");

  await expect(page.getByText("9 of 9 checks complete")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your setup is ready for review" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Review payroll" })).toHaveAttribute("href", "/platform/payroll");
});

test("company setup remains usable at a tablet viewport", async ({ page }) => {
  await configure(page, []);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/platform/company-setup");

  await expect(page.getByRole("heading", { name: "Company setup", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Tax details/ })).toBeVisible();
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(horizontalOverflow).toBe(false);
});

test("employee details moves between sections without a redundant Next button", async ({ page }) => {
  await configure(page, []);
  await page.goto("/platform/employee-details");

  const lookup = page.getByRole("combobox", { name: "Employee" });
  await lookup.fill("Aarav");
  await page.getByRole("option", { name: /Aarav Mehta/ }).click();
  await page.getByRole("button", { name: "Add details" }).click();

  const wizard = page.locator(".ew-wizard");
  await expect(wizard.getByRole("heading", { name: "Basic Information" })).toBeVisible();
  await expect(wizard.getByRole("button", { name: /Next/ })).toHaveCount(0);
  await expect(wizard.getByRole("button", { name: "Save changes" })).toBeVisible();
  await wizard.getByRole("button", { name: /Section 2: Personal Information/ }).click();
  await expect(wizard.getByRole("heading", { name: "Personal Information" })).toBeVisible();
  await expect(wizard.getByRole("button", { name: /Next/ })).toHaveCount(0);
  await expect(wizard.getByRole("button", { name: "Previous" })).toBeVisible();
  await expect(wizard.getByRole("button", { name: "Save changes" })).toBeVisible();
});

test("an owner is not held on setup for a module that is switched off", async ({ page }) => {
  await configure(page, [], true);
  await page.route("**/platform/api/v1/auth/me", (route) => route.fulfill({ json: { user: { ...user, enabledModules: ["hrms_core", "attendance", "leave"] }, csrf_token: "csrf-test" } }));
  await page.goto("/platform/getting-started");
  await expect(page.getByText("6 of 6 steps complete")).toBeVisible();
});

test("a user who cannot finish setup is not redirected to it", async ({ page }) => {
  await configure(page, []);
  await page.route("**/platform/api/v1/auth/me", (route) => route.fulfill({ json: { user: { ...user, role: "hr_admin", activeRoleCode: "hr_admin" }, csrf_token: "csrf-test" } }));
  await page.goto("/platform/");
  await expect(page).toHaveURL(/\/platform\/organization$/);
});

test("YTD import takes its months, figures and mismatch rule from the masters", async ({ page }, testInfo) => {
  await configure(page, []);
  const option = (field: string, code: string, name: string, id = `ytd-${code}`) => ({
    id, master_key: `company-setup:${field}`, code, name, description: null, sort_order: 1, is_active: true, is_system: true,
  });
  const month = (field: string, code: string, name: string) => option(field, code, name, `generated-${code}`);
  await page.route("**/hrms/company-setup/options", (route) => route.fulfill({ json: { items: [
    month("details:last_month_paid", "2026-06", "June 2026"),
    month("ytd-import:covered_from", "2026-03", "March 2026"), month("ytd-import:covered_from", "2026-04", "April 2026"),
    month("ytd-import:covered_from", "2026-05", "May 2026"), month("ytd-import:covered_from", "2026-06", "June 2026"),
    month("ytd-import:covered_from", "2026-07", "July 2026"),
    option("ytd-import:source", "previous_provider", "Previous provider"),
    option("ytd-import:figures", "gross", "Gross"), option("ytd-import:figures", "tds", "TDS"), option("ytd-import:figures", "esi", "ESI"),
    option("ytd-import:mismatch_rule", "block", "Stop the import until totals match"),
    option("ytd-import:mismatch_rule", "warn", "Import and show a warning"),
  ] } }));
  await page.route("**/hrms/company-setup", (route) => route.fulfill({ json: {
    ready: true, validatedSteps: [], sensitive: {}, sensitiveStorageReady: true,
    items: { details: { payroll_history: "Already paid salaries this year", last_month_paid: "generated-2026-06" } },
  } }));
  await page.goto("/platform/company-setup?step=13");

  const from = page.getByLabel("First month covered");
  await expect(from.locator("option")).toHaveText(["April 2026", "May 2026", "June 2026"]);
  await expect(from).toHaveValue("generated-2026-04");
  await expect(page.getByLabel(/Last month covered/)).toHaveValue("June 2026");
  const preview = page.getByRole("region", { name: "Preview" });
  await expect(preview.locator("th")).toHaveText(["Employee", "Gross", "TDS", "ESI"]);
  await page.getByRole("button", { name: "✓ ESI" }).click();
  await expect(preview.locator("th")).toHaveText(["Employee", "Gross", "TDS"]);
  await from.selectOption("generated-2026-05");
  await page.getByLabel("If totals do not match").selectOption("ytd-warn");
  await page.screenshot({ path: testInfo.outputPath("ytd-import.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const saved = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/hrms/company-setup/ytd-import"));
  await page.getByRole("button", { name: "Finish setup" }).click();
  expect((await saved).postDataJSON().data).toEqual({
    covered_from: "generated-2026-05", source: "ytd-previous_provider", figures: ["ytd-gross", "ytd-tds"], mismatch_rule: "ytd-warn",
  });
});
