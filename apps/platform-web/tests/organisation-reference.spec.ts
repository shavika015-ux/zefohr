import { test, expect, type Page } from "@playwright/test";

// Synthetic fixtures only. Every API call is intercepted; nothing reaches a shared backend or persists.
const user = { id: "u-fixture", tenantId: "t-fixture", fullName: "Fixture Admin", email: "hr@example.test", role: "hr_admin",
  permissionCodes: ["hrms.masters.view","hrms.masters.import","hrms.masters.create","hrms.masters.edit","hrms.masters.deactivate","hrms.masters.export"] };
const allow = { view: true, create: true, edit: true, deactivate: true, import: true, export: true };
const co = (id: string, code: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, code, legal_name: `${code} Private Limited`, trade_name: null, status, is_active: status === "active", registered_address: null,
  registered_country_code: "IN", financial_year_start_month: 4, currency_code: "INR", date_format: null, timezone: null,
  legal_details_confirmed: true, effective_from: null, effective_to: null, created_at: "2026-01-04T05:00:00Z",
  updated_at: "2026-01-05T05:00:00Z", has_logo: false, registration_present: {}, ...extra,
});
const companies = [
  co("c-1", "KVL-MUM", "active"),
  co("c-2", "KVL-OLD", "inactive"),
  co("c-3", "KVL-FUT", "active", { effective_from: "2099-01-01" }),
  ...Array.from({ length: 100 }, (_, i) => co(`c-x${i}`, `ZZ-${String(i).padStart(3, "0")}`, "draft")),
  co("c-4", "KVL-BLR", "active"),
];
const policyNull = { level: null, min_ctc: null, max_ctc: null, notice_period_days: null, probation_months: null, leave_entitlement_group: null, travel_class: null, laptop_eligible: null, mediclaim_sum_insured: null };
const rec = (id: string, code: string, company_id: string, extra: Record<string, unknown> = {}) => ({
  id, code, name: `${code} name`, company_id, description: null, status: "active", is_active: true, effective_from: null, effective_to: null,
  created_at: "2026-01-04T05:00:00Z", updated_at: "2026-01-05T05:00:00Z", legal_name: null, has_logo: false, registration_present: {}, ...policyNull, ...extra,
});

type Opts = { permissions?: Partial<typeof allow>; ready?: boolean; validationDate?: string; extraCompanies?: ReturnType<typeof co>[]; noUsable?: boolean; companyError?: boolean };
type Log = { list: URL[]; companyPages: URL[]; downloads: URL[]; posts: { path: string; url: URL; body: unknown }[]; patches: unknown[] };

async function mock(page: Page, opts: Opts = {}): Promise<Log> {
  const log: Log = { list: [], companyPages: [], downloads: [], posts: [], patches: [] };
  await page.route("**/platform/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (v: unknown, status = 200) => route.fulfill({ status, json: v });
    const m = req.method();
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf-fixture" });
    if (path === "/hrms/masters/companies" && m === "GET") {
      log.companyPages.push(url);
      if (opts.companyError) return json({ message: "Company list unavailable." }, 503);
      const pool = [...companies, ...(opts.extraCompanies ?? [])];
      const all = opts.noUsable ? pool.filter((c) => c.status !== "active" || c.effective_from) : pool;
      const p = Number(url.searchParams.get("page")); const size = Number(url.searchParams.get("page_size"));
      return json({ items: all.slice((p - 1) * size, p * size), total: all.length, page: p, page_size: size });
    }
    const hit = path.match(/^\/hrms\/masters\/(business-units|job-families|grades|bands)(\/.*)?$/);
    if (!hit) return json({ message: `Unexpected ${m} ${path}` }, 404);
    const [, key, rest = ""] = hit;
    const items = [rec("r-1", key === "grades" ? "G4" : "BU-OPS", "c-1", { laptop_eligible: false }), rec("r-2", "LEGACY", "c-2", { status: "draft" })];
    if (rest === "/meta") return json({ permissions: { ...allow, ...opts.permissions }, ready: opts.ready ?? true,
      field_guide: [
        { field: "company_id", label: "Company ID", requirement: "Required", notes: "Select a company first." },
        { field: "code", label: "Code", requirement: "Required", notes: "Unique record code." },
        { field: "description", label: "Description", requirement: "Optional", notes: "May be left blank." },
      ],
      ...(opts.validationDate ? { validation_date: opts.validationDate } : {}) });
    if (rest === "" && m === "GET") {
      log.list.push(url);
      const cid = url.searchParams.get("company_id");
      const out = cid ? items.filter((i) => i.company_id === cid) : items;
      return json({ items: out, total: out.length, page: 1, page_size: 25 });
    }
    const isJson = (req.headers()["content-type"] ?? "").includes("application/json");
    const body = m !== "GET" && isJson && req.postData() ? req.postDataJSON() : null;
    if (rest === "" && m === "POST") { log.posts.push({ path, url, body }); return json(rec("r-9", body.code, body.company_id, { ...body, status: "draft" })); }
    if (rest === "/r-1" && m === "GET") return json(items[0]);
    if (rest === "/r-2" && m === "GET") return json(items[1]);
    if (rest.match(/^\/r-\d$/) && m === "PATCH") { log.patches.push(body); return json({ ...items[0], ...body }); }
    if (rest.endsWith("/clone")) { log.posts.push({ path, url, body }); return json(rec("r-8", body.code, "c-1", { name: body.name, status: "draft" })); }
    if (rest === "/seed-catalogue") { log.posts.push({ path, url, body }); return json({ created: 9, matched: 3, skipped: 0 }); }
    if (rest === "/template" || rest === "/export") { log.downloads.push(url); return route.fulfill({ contentType: "text/csv", body: "code\n" }); }
    if (rest === "/import/preview") { log.posts.push({ path, url, body: null }); return json({ valid: true, total: 1, rows: [{ row: 2, code: "NEW-1", errors: [] }] }); }
    if (rest === "/import/commit") { log.posts.push({ path, url, body: null }); return json({ imported: 1 }); }
    if (rest.endsWith("/audit")) return json({ items: [] });
    return json({ message: `Unexpected ${m} ${path}` }, 404);
  });
  return log;
}

// Desktop shows the sidebar; narrow viewports need the topbar toggle and use the mobile nav.
async function openMenu(page: Page) {
  const toggle = page.getByRole("button", { name: "Open navigation" });
  if (await toggle.isVisible()) {
    await toggle.click();
    return page.getByRole("navigation", { name: "Mobile workspace navigation" });
  }
  return page.getByRole("navigation", { name: "Workspace navigation", exact: true });
}

const configs = [
  { path: "business-units", title: "Business units", singular: "business unit", menu: "Business units" },
  { path: "job-families", title: "Job families", singular: "job family", menu: "Job families" },
  { path: "grades", title: "Grades", singular: "grade", menu: "Grades" },
  { path: "bands", title: "Bands", singular: "band", menu: "Bands" },
];

test("Master Data menu links all four organisation reference screens", async ({ page }) => {
  await mock(page);
  await page.goto("/platform/masters/business-units");
  const nav=page.getByRole("navigation",{name:"Master Data pages"});
  for (const c of configs) {
    if(!await nav.isVisible()){
      const workspaceNav=await openMenu(page);
      await workspaceNav.getByRole("button",{name:"Master Data",exact:true}).click();
    }
    await nav.getByRole("link", { name: c.menu, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/platform/masters/${c.path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(c.title);
    await expect(page.getByRole("button", { name: `Add ${c.singular}`, exact: true })).toBeEnabled();
  }
  await expect(page.getByRole("columnheader", { name: "Level" })).toBeVisible();
});

test("company options paginate fully; only active and effective are usable; filter travels to list and export", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/grades");
  await expect.poll(() => log.companyPages.length).toBe(2);
  expect(log.companyPages[0].searchParams.get("status")).toBe("all");
  expect(log.companyPages[0].searchParams.get("page_size")).toBe("100");
  await expect(page.getByRole("cell", { name: "KVL-OLD", exact: true })).toBeVisible();
  const filter = page.getByRole("combobox", { name: "Filter by company" });
  await filter.selectOption("c-4");
  await expect.poll(() => log.list.at(-1)?.searchParams.get("company_id")).toBe("c-4");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).first().click();
  await dl;
  expect(log.downloads.at(-1)!.searchParams.get("company_id")).toBe("c-4");
  const tl = page.waitForEvent("download");
  await page.getByRole("button", { name: "XLSX", exact: true }).last().click();
  await tl;
  expect(log.downloads.at(-1)!.pathname.endsWith("/template")).toBe(true);
  expect(log.downloads.at(-1)!.searchParams.has("company_id")).toBe(false);
});

test("create sends explicit company and keeps empty money and benefits NULL by omission; tri-state laptop", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/grades");
  await page.getByRole("button", { name: "Add grade", exact: true }).click();
  const d = page.getByRole("dialog");
  const company = d.locator("#mp-grades-company_id");
  await expect(company.locator("option[value=c-2]")).toHaveCount(0);
  await expect(company.locator("option[value=c-3]")).toHaveCount(0);
  await d.locator("#mp-grades-code").fill("g7");
  await d.getByRole("button", { name: "Create grade" }).click();
  await expect(d.getByRole("alert")).toContainText("Select an active");
  expect(log.posts).toHaveLength(0);
  await company.selectOption("c-1");
  await d.locator("#mp-grades-level").fill("7");
  await d.locator("#mp-grades-min_ctc").fill("abc");
  await d.getByRole("button", { name: "Create grade" }).click();
  await expect(d.getByRole("alert")).toContainText("Minimum CTC");
  await d.locator("#mp-grades-min_ctc").fill("");
  await d.locator("#mp-grades-laptop_eligible").selectOption("false");
  await d.getByRole("button", { name: "Create grade" }).click();
  await expect(page.getByText("G7 created as draft.")).toBeVisible();
  expect(log.posts[0].body).toEqual({ company_id: "c-1", code: "G7", level: 7, status: "draft", laptop_eligible: false });
});

test("edit cannot change company, sends NULL for cleared values", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/grades");
  await page.getByRole("button", { name: "Edit LEGACY" }).click();
  const d = page.getByRole("dialog");
  await expect(d.locator("#mp-grades-company_id")).toContainText("KVL-OLD");
  await expect(d.locator("select#mp-grades-company_id")).toHaveCount(0);
  await d.locator("#mp-grades-laptop_eligible").selectOption("");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("LEGACY updated.")).toBeVisible();
  const body = log.patches[0] as Record<string, unknown>;
  expect("company_id" in body).toBe(false);
  expect(body.laptop_eligible).toBeNull();
  expect(body.min_ctc).toBeNull();
  expect(body.mediclaim_sum_insured).toBeNull();
});

test("clone asks for code and name", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/bands");
  await page.getByRole("button", { name: "Clone BU-OPS as draft" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("New code").fill("bu-ops2");
  await expect(d.getByRole("button", { name: "Create draft" })).toBeDisabled();
  await d.getByLabel("New name").fill("Operations II");
  await d.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("Draft BU-OPS2 created")).toBeVisible();
  expect(log.posts.at(-1)!.body).toEqual({ code: "BU-OPS2", name: "Operations II" });
});

test("import requires company context and changing it clears the preview", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/job-families");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(d.getByLabel("Import file")).toBeDisabled();
  await d.getByLabel("Company context").selectOption("c-1");
  await d.getByLabel("Import file").setInputFiles({ name: "jf.csv", mimeType: "text/csv", buffer: Buffer.from("code\nNEW-1") });
  await expect(d.getByText("1 rows passed validation")).toBeVisible();
  await d.getByLabel("Company context").selectOption("c-4");
  await expect(d.getByText("1 rows passed validation")).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Confirm import" })).toBeDisabled();
  await d.getByLabel("Import file").setInputFiles({ name: "jf.csv", mimeType: "text/csv", buffer: Buffer.from("code\nNEW-1") });
  await d.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText("1 records imported.")).toBeVisible();
  const posts = log.posts.filter((p) => p.path.includes("/import/"));
  expect(posts.map((p) => p.url.searchParams.get("company_id"))).toEqual(["c-1", "c-4", "c-4"]);
});

test("import dialog shows field requirements and both downloadable templates", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/job-families");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByText("View mandatory and optional fields").click();
  await expect(dialog.getByText("Company ID", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Required", { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText("Description", { exact: true })).toBeVisible();
  const excel=page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Excel template (.xlsx)" }).click();
  await excel;
  expect(log.downloads.at(-1)?.pathname.endsWith("/template")).toBe(true);
  expect(log.downloads.at(-1)?.searchParams.get("format")).toBe("xlsx");
  const csv=page.waitForEvent("download");
  await dialog.getByRole("button", { name: "CSV template" }).click();
  await csv;
  expect(log.downloads.at(-1)?.searchParams.get("format")).toBe("csv");
});

test("catalogue top-up needs a company and confirmation, works on non-empty lists", async ({ page }) => {
  const log = await mock(page);
  await page.goto("/platform/masters/bands");
  await expect(page.getByRole("cell", { name: "BU-OPS", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Top up from catalogue", exact: true }).first().click();
  const d = page.getByRole("dialog");
  await expect(d.getByText("13 reference named bands")).toBeVisible();
  const go = d.getByRole("button", { name: "Add missing entries" });
  await expect(go).toBeDisabled();
  await d.locator("#mp-bands-catalogue-company").selectOption("c-1");
  await expect(go).toBeDisabled();
  await d.getByRole("checkbox", { name: /active references/ }).check();
  await go.click();
  await expect(page.getByText("9 created, 3 already present, 0 skipped")).toBeVisible();
  expect(log.posts.at(-1)!.body).toEqual({ company_id: "c-1" });
});

test("missing usable company shows guidance to Companies and blocks create, import and seed", async ({ page }) => {
  const log = await mock(page, { noUsable: true });
  await page.goto("/platform/masters/business-units");
  await expect(page.getByText("No usable company yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Companies" })).toHaveAttribute("href", "/platform/masters/companies");
  for (const name of ["Add business unit", "Import", "Top up from catalogue"]) {
    const buttons = page.getByRole("button", { name, exact: true });
    for (const b of await buttons.all()) await expect(b).toBeDisabled();
    await expect(buttons.first()).toBeVisible();
  }
  expect(log.posts).toHaveLength(0);
});

test("company load error is explicit", async ({ page }) => {
  await mock(page, { companyError: true });
  await page.goto("/platform/masters/grades");
  await expect(page.getByText("Companies could not be loaded")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add grade", exact: true })).toBeDisabled();
});

test("view-only permissions hide mutating actions", async ({ page }) => {
  await mock(page, { permissions: { create: false, edit: false, deactivate: false, import: false, export: false } });
  await page.goto("/platform/masters/grades");
  await expect(page.getByRole("cell", { name: "G4", exact: true })).toBeVisible();
  for (const name of ["Add grade", "Import", "Top up from catalogue", "Edit G4", "Clone G4 as draft", "Deactivate G4", "CSV", "XLSX"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
});

test("pending migration state shows no records", async ({ page }) => {
  await mock(page, { ready: false });
  await page.goto("/platform/masters/bands");
  await expect(page.getByText("waiting for approved migrations")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("details show tri-state and blank policies; keyboard Escape returns focus", async ({ page }) => {
  await mock(page);
  await page.goto("/platform/masters/grades");
  const opener = page.getByRole("button", { name: "View G4" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const d = page.getByRole("dialog");
  await expect(d.getByText("Not eligible", { exact: true })).toBeVisible();
  await expect(d.getByText("Not provided").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("mobile layout has no horizontal page overflow and dialog fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await page.goto("/platform/masters/business-units");
  await expect(page.getByRole("cell", { name: "BU-OPS", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "Add business unit", exact: true }).click();
  const box = await page.getByRole("dialog").boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
});

test("company usability follows server validation_date, not the browser day", async ({ page }) => {
  // Browser clock is far later than the server date; the company starts the day after the server date.
  await page.clock.setFixedTime(new Date("2031-06-01T12:00:00Z"));
  await mock(page, {
    validationDate: "2030-03-31",
    extraCompanies: [co("c-next", "KVL-NEXT", "active", { effective_from: "2030-04-01" }), co("c-today", "KVL-TODAY", "active", { effective_from: "2030-03-31" })],
  });
  await page.goto("/platform/masters/business-units");
  await page.getByRole("button", { name: "Add business unit", exact: true }).click();
  const company = page.getByRole("dialog").locator("#mp-business-units-company_id");
  await expect(company.locator("option[value=c-today]")).toHaveCount(1);
  await expect(company.locator("option[value=c-next]")).toHaveCount(0);
});
