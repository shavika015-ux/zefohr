import { test, expect, type Page } from "@playwright/test";

const user = {
  id: "u-import",
  tenantId: "t-import",
  fullName: "Import Admin",
  email: "hr@example.test",
  role: "hr_admin",
  permissionCodes: ["hrms.masters.view", "hrms.masters.create", "hrms.masters.import", "hrms.employees.view", "hrms.employees.create"],
};

const departmentFields = [
  { field: "name", label: "Department name", requirement: "Required", notes: "A name." },
  { field: "code", label: "Department code", requirement: "Required", notes: "A unique code." },
  { field: "parent_id", label: "Parent department ID", requirement: "Optional", notes: "Optional." },
];
const employeeFields = [
  { field: "employee_code", label: "Employee code", requirement: "Required", notes: "Unique identifier." },
  { field: "full_name", label: "Full name", requirement: "Required", notes: "Employee name." },
  { field: "work_email", label: "Work email", requirement: "Required", notes: "Creates a pending login." },
  { field: "employment_type", label: "Employment type", requirement: "Required", notes: "Use full_time, part_time, contractor, or intern." },
];

async function mockImports(page: Page) {
  const calls: { path: string; method: string; digest?: string; fileName?: string }[] = [];
  await page.route("**/platform/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const kind = path.includes("/employees/") ? "employees" : "departments";
    const fields = kind === "employees" ? employeeFields : departmentFields;
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf-import" });
    if (path.endsWith("/fields") && request.method() === "GET") {
      return json(kind === "employees"
        ? { title: kind, sheets: [{ name: "Employees", label: "Basic details", repeatable: false, fields }], max_file_bytes: 2 * 1024 * 1024, max_rows: 500, format: "xlsx" }
        : { title: kind, fields, max_file_bytes: 2 * 1024 * 1024, max_rows: 500 });
    }
    if (path.endsWith("/template") && request.method() === "GET") {
      calls.push({ path, method: request.method() });
      return route.fulfill({ status: 200, contentType: "text/csv", body: "name,code\n" });
    }
    if (path.endsWith("/preview") && request.method() === "POST") {
      calls.push({ path, method: request.method(), fileName: request.headers()["x-file-name"] });
      const payload = kind === "employees"
        ? { employee_code: "E-101", full_name: "Avery Example", work_email: "avery@example.test", employment_type: "full_time", status: "active" }
        : { name: "People", code: "HR" };
      return json({ digest: "a".repeat(64), total: 1, valid: true, rows: [{ row: 2, payload, errors: [] }] });
    }
    if (path.endsWith("/commit") && request.method() === "POST") {
      calls.push({ path, method: request.method(), digest: request.headers()["x-import-digest"], fileName: request.headers()["x-file-name"] });
      return json({ imported: 1, rows: [{ row: 2, status: "created" }] });
    }
    return json({ message: `Unexpected ${request.method()} ${path}` }, 404);
  });
  return calls;
}

async function mockCoreLists(page: Page) {
  await page.route("**/platform/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (value: unknown) => route.fulfill({ status: 200, json: value });
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf-import" });
    if (path === "/hrms/core/departments/extensions/meta" || path === "/hrms/core/designations/extensions/meta" || path === "/hrms/core/locations/extensions/meta") {
      return json({ ready: false, validation_date: "2026-01-01", can_seed: false });
    }
    if (path === "/hrms/core/departments" || path === "/hrms/core/designations" || path === "/hrms/core/locations") {
      return json({ items: [], next_cursor: null });
    }
    if (path === "/hrms/core/employees") return json({ items: [], next_cursor: null, total: 0, page: 1, page_size: 25, total_pages: 1 });
    if (path === "/hrms/core/summary") return json({ employees: 0, active_employees: 0, departments: 0 });
    if (path === "/hrms/masters/companies" || path === "/hrms/masters/employee-categories") {
      return json({ items: [], total: 0, page: 1, page_size: 100 });
    }
    return route.fulfill({ status: 404, json: { message: `Unexpected ${request.method()} ${path}` } });
  });
}

test("department import offers templates and only creates after preview", async ({ page }) => {
  const calls = await mockImports(page);
  await page.goto("/platform/imports/departments");
  await expect(page.getByRole("heading", { name: "Import departments" })).toBeVisible();
  await expect(page.getByText("Department code", { exact: true })).toBeVisible();

  const templateDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV template" }).click();
  expect((await templateDownload).suggestedFilename()).toBe("departments-template.csv");

  await page.getByLabel("Select departments import file").setInputFiles({
    name: "departments.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,code\nPeople,HR\n"),
  });
  await expect(page.getByText("1 rows · 1 ready · 0 need attention")).toBeVisible();
  await page.getByRole("button", { name: "Import 1 department" }).click();
  await expect(page.getByRole("status")).toContainText("1 department imported");
  expect(calls.some(call => call.path.endsWith("/preview"))).toBe(true);
  expect(calls.find(call => call.path.endsWith("/commit"))?.digest).toBe("a".repeat(64));
});

test("department, designation, location and employee masters expose import links", async ({ page }) => {
  await mockCoreLists(page);
  const pages = [
    { path: "/platform/departments", label: "Import" },
    { path: "/platform/designations", label: "Import" },
    { path: "/platform/locations", label: "Import" },
    { path: "/platform/employees", label: "Import" },
  ];
  for (const item of pages) {
    await page.goto(item.path);
    await expect(page.getByRole("link", { name: item.label, exact: true })).toBeVisible();
  }
});

test("employee import keeps sensitive fields out and requires a work email", async ({ page }) => {
  await mockImports(page);
  await page.goto("/platform/upload");
  await expect(page.getByRole("heading", { name: "Import employees" })).toBeVisible();
  await expect(page.getByText(/Sensitive values are deliberately excluded from the preview/)).toBeVisible();
  await expect(page.getByText("Work email", { exact: true })).toBeVisible();
});
