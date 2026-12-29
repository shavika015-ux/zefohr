import { test, expect, type Page, type Request } from "@playwright/test";

// Synthetic fixtures only. Every API call is intercepted; nothing reaches a shared backend.
const user = {
  id: "u-fixture", tenantId: "t-fixture", workspaceName: "Fixture Workspace", fullName: "Fixture Admin", email: "hr@example.test", role: "hr_admin",
  permissionCodes: ["hrms.masters.view"],
};
const allow = { view: true, create: true, edit: true, deactivate: true, import: true, export: true };
const base = {
  trade_name: null, is_active: false, registered_address: null, registered_country_code: null,
  financial_year_start_month: null, currency_code: null, date_format: null, timezone: null,
  legal_details_confirmed: false, effective_from: null, effective_to: null,
  created_at: "2026-01-04T05:00:00Z", updated_at: "2026-01-05T05:00:00Z", has_logo: false,
  registration_present: {} as Record<string, boolean>,
};
const active = {
  ...base, id: "c-1", code: "KVL-MUM", legal_name: "Kaveri Looms Private Limited", trade_name: "Kaveri Looms",
  status: "active", is_active: true, registered_address: "14 Mill Road, Mumbai", registered_country_code: "IN",
  financial_year_start_month: 4, currency_code: "INR", date_format: "DD/MM/YYYY", timezone: "Asia/Kolkata",
  legal_details_confirmed: true, registration_present: { pan: true, tan: true, gstin: false, cin: false, pf_establishment_code: false, esi_code: false },
};
const draft = { ...base, id: "c-2", code: "DRAFT-02", legal_name: null, status: "draft" };
const logoPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");

type Opts = { permissions?: Partial<typeof allow>; ready?: boolean; empty?: boolean; deps?: number; workspaceLogo?: boolean; savedLogo?: boolean };
type Log = { downloads: URL[]; list: URL[]; patches: unknown[]; posts: { path: string; body: unknown }[]; logoUploads: number };

async function mock(page: Page, opts: Opts = {}): Promise<Log> {
  const log: Log = { downloads: [], list: [], patches: [], posts: [], logoUploads: 0 };
  let seeded = false;
  const company = opts.savedLogo ? { ...active, has_logo: true } : active;
  await page.route("**/platform/api/v1/**", async (route) => {
    const req: Request = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace("/platform/api/v1", "");
    const json = (v: unknown, status = 200) => route.fulfill({ status, json: v });
    const m = req.method();
    if (path === "/readyz") return json({ status: "ready" });
    if (path === "/auth/me") return json({ user, csrf_token: "csrf-fixture" });
    if (path === "/hrms/masters/workspace-logo" && opts.workspaceLogo) {
      return route.fulfill({ status: 200, contentType: "image/png", body: logoPng });
    }
    if (path === "/hrms/reference-masters/countries" && m === "GET") {
      return json({ items: [{ id: "country-in", code: "IN", name: "India" }, { id: "country-us", code: "US", name: "United States" }], total: 2, page: 1, page_size: 100 });
    }
    const root = "/hrms/masters/companies";
    if (path === `${root}/meta`) return json({ permissions: { ...allow, ...opts.permissions }, ready: opts.ready ?? true });
    if (path === root && m === "GET") {
      log.list.push(url);
      const items = opts.empty && !seeded ? [] : seeded ? [draft, { ...draft, id: "c-3", code: "DRAFT-03" }] : [company, draft];
      return json({ items, total: items.length, page: Number(url.searchParams.get("page") ?? 1), page_size: Number(url.searchParams.get("page_size") ?? 25) });
    }
    if (path === root && m === "POST") { const body = req.postDataJSON(); log.posts.push({ path, body }); return json({ ...draft, id: "c-new", code: body.code, legal_name: body.legal_name ?? null }); }
    if (path === `${root}/seed-drafts`) { seeded = true; log.posts.push({ path, body: null }); return json({ created: 2 }); }
    if (path === `${root}/c-1/logo` && m === "GET" && opts.savedLogo) return route.fulfill({ status: 200, contentType: "image/png", body: logoPng });
    if (path === `${root}/c-1` && m === "GET") return json(company);
    if (path === `${root}/c-2` && m === "GET") return json(draft);
    if (path === `${root}/c-1` && m === "PATCH") { const body = req.postDataJSON(); log.patches.push(body); return json({ ...active, registration_present: { ...active.registration_present, tan: body.tan === null ? false : true } }); }
    if (path === `${root}/c-new` && m === "PATCH") { const body = req.postDataJSON(); log.patches.push(body); return json({ ...draft, id: "c-new", code: String(body.code ?? "NEW-LOGO") }); }
    if (path === `${root}/c-new/logo` && m === "POST") {
      log.logoUploads++;
      if (log.logoUploads === 1) return json({ message: "Image storage is temporarily unavailable." }, 503);
      return json({ ...draft, id: "c-new", code: "NEW-LOGO", has_logo: true });
    }
    if (path === `${root}/template` || path === `${root}/export`) { log.downloads.push(url); return route.fulfill({ contentType: "text/csv", body: "code\nKVL-MUM" }); }
    if (path === `${root}/c-1/clone`) {
      const body = req.postDataJSON(); log.posts.push({ path, body });
      if (body.code === "DRAFT-02") return json({ message: "A record with this code already exists." }, 409);
      return json({ ...draft, id: "c-9", code: body.code });
    }
    if (path.endsWith("/audit")) return json({ items: [{ id: "a1", action: "update", created_at: "2026-01-05T05:00:00Z", actor_user_id: "u-fixture-1234", before_value: { trade_name: "KL" }, after_value: { trade_name: "Kaveri Looms" }, changed_fields: ["trade_name", "pan"] }, { id: "a0", action: "create", created_at: "2026-01-04T05:00:00Z", actor_user_id: "u-fixture-1234", before_value: null, after_value: { code: "<img src=x onerror=alert(1)>" } }] });
    if (path.endsWith("/dependencies")) {
      const n = opts.deps ?? 0;
      return json({ total: n, items: n ? [{ module: "employees", count: n, examples: [{ id: "e1", label: "EMP-0041 Ritu Nair" }] }] : [] });
    }
    if (path.endsWith("/deactivate")) { log.posts.push({ path, body: null }); return json({ ...active, status: "inactive" }); }
    if (path === `${root}/import/preview`) {
      const name = decodeURIComponent(req.headers()["x-file-name"] ?? "");
      return name.startsWith("bad")
        ? json({ valid: false, total: 2, rows: [{ row: 2, code: "OK-1", errors: [] }, { row: 3, code: "=BAD", errors: ["PAN format is invalid."] }] })
        : json({ valid: true, total: 1, rows: [{ row: 2, code: "NEW-1", errors: [] }] });
    }
    if (path === `${root}/import/commit`) { log.posts.push({ path, body: null }); return json({ imported: 1 }); }
    return json({ message: `Unexpected test endpoint ${m} ${path}` }, 404);
  });
  return log;
}

const open = (page: Page) => page.goto("/platform/settings/account?view=records");

async function blockBlobImages(page: Page) {
  await page.route("**/platform/settings/account?view=records", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": "img-src 'self' https: data:" },
    });
  });
}

test("list sends server sort direction and filters", async ({ page }, testInfo) => {
  const log = await mock(page);
  await open(page);
  await expect(page.getByRole("cell", { name: "KVL-MUM", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("company-setup.png"), fullPage: true });
  await expect(page.getByText("Legal name not provided")).toBeVisible();
  await page.getByLabel("Order").selectOption("desc");
  await expect.poll(() => log.list.at(-1)?.searchParams.get("direction")).toBe("desc");
  expect(log.list.at(-1)?.searchParams.has("order")).toBe(false);
  await page.getByRole("combobox", { name: "Filter by status" }).selectOption("draft");
  await page.getByLabel("Search organization details").fill("kaveri");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect.poll(() => log.list.at(-1)?.searchParams.get("search")).toBe("kaveri");
  expect(log.list.at(-1)?.searchParams.get("status")).toBe("draft");
  const body = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(body).toBe(true);
});

test("workspace sidebar shows the saved tenant logo when available", async ({ page, isMobile }) => {
  test.skip(isMobile, "The sidebar is hidden on phones.");
  await mock(page, { workspaceLogo: true });
  await blockBlobImages(page);
  await open(page);
  const logo = page.getByRole("img", { name: "Fixture Workspace logo" });
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((element) => (element instanceof HTMLImageElement ? element : element.querySelector("img"))?.naturalWidth ?? 0)).toBeGreaterThan(0);
  await expect.poll(() => logo.evaluate((element) => (element instanceof HTMLImageElement ? element : element.querySelector("img"))?.getAttribute("src") ?? "")).toMatch(/^data:image\/png;base64,/);
});

test("workspace sidebar keeps the ZefoHR logo when no company logo is available", async ({ page, isMobile }) => {
  test.skip(isMobile, "The sidebar is hidden on phones.");
  await mock(page);
  await open(page);
  await expect(page.getByRole("img", { name: "ZefoHR" })).toBeVisible();
});

test("saved company logo decodes in the detail view", async ({ page }) => {
  await mock(page, { savedLogo: true });
  await blockBlobImages(page);
  await open(page);
  await page.getByRole("button", { name: "View KVL-MUM" }).click();
  const logo = page.getByRole("img", { name: "KVL-MUM logo" });
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  expect(await logo.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
});

test("details hide registration values and show audit history", async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole("button", { name: "View KVL-MUM" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("On file (hidden)").first()).toBeVisible();
  await dialog.getByRole("tab", { name: /Audit history/ }).click();
  await expect(dialog.getByText("Changed: Trade name, PAN")).toBeVisible();
  await expect(dialog.getByText("Changed: Company code")).toBeVisible();
  await expect(dialog.locator("img[src=x]")).toHaveCount(0);
});

test("edit keeps blank registrations, removes explicitly with confirmation, hides draft for active", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  await page.getByRole("button", { name: "Edit KVL-MUM" }).click();
  const dialog = page.getByRole("dialog");
  const status = dialog.locator("#mp-companies-status");
  await expect(status.locator("option[value=draft]")).toHaveCount(0);
  await expect(dialog.getByText("Active records cannot return to draft")).toBeVisible();
  await dialog.locator("label", { has: page.locator("#mp-companies-tan") }).getByRole("button", { name: "Remove" }).click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByText("Confirm that you want to remove")).toBeVisible();
  expect(log.patches).toHaveLength(0);
  await dialog.getByText("I confirm removing TAN").click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("KVL-MUM updated.")).toBeVisible();
  const body = log.patches[0] as Record<string, unknown>;
  expect(body.tan).toBeNull();
  expect("pan" in body).toBe(false);
  expect("status" in body).toBe(false);
  expect("logo_object_key" in body).toBe(false);
});

test("create sends only provided fields and discard asks first", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  await page.getByRole("button", { name: "Add company" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#mp-companies-code").fill("new-co");
  page.once("dialog", (d) => void d.dismiss());
  await dialog.getByRole("button", { name: "Discard" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByText("NEW-CO created as draft.")).toBeVisible();
  expect(log.posts[0].body).toEqual({ code: "NEW-CO", legal_details_confirmed: false, status: "draft" });
});

test("company profile uses the active Country master and standard currency/time-zone dropdowns", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  await page.getByRole("button", { name: "Add company" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Company code").fill("setup-co");
  await dialog.getByLabel("Country").selectOption("IN");
  await dialog.getByLabel("Currency").selectOption("INR");
  await dialog.getByLabel("Time zone").selectOption("Asia/Kolkata");
  await dialog.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByText("SETUP-CO created as draft.")).toBeVisible();
  expect(log.posts[0].body).toMatchObject({
    code: "SETUP-CO",
    registered_country_code: "IN",
    currency_code: "INR",
    timezone: "Asia/Kolkata",
  });
});

test("logo selection previews, explains invalid files, and shows upload failures with retry", async ({ page }) => {
  const log = await mock(page);
  await blockBlobImages(page);
  await open(page);
  await page.getByRole("button", { name: "Add company" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Company code").fill("new-logo");
  const picker = dialog.getByLabel("Browse for company logo");
  await picker.setInputFiles({ name: "brand.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(dialog.getByRole("alert")).toContainText("Unsupported image");

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
  await picker.setInputFiles({ name: "brand.png", mimeType: "image/png", buffer: png });
  const preview = dialog.getByRole("img", { name: "Selected logo preview" });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  expect(await preview.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
  await dialog.getByRole("button", { name: "Create company" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Image storage is temporarily unavailable");
  await expect(dialog.getByRole("button", { name: "Save changes" })).toBeVisible();
  expect(log.posts.filter((post) => post.path === "/hrms/masters/companies")).toHaveLength(1);
  expect(log.logoUploads).toBe(1);

  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("NEW-LOGO updated.")).toBeVisible();
  expect(log.posts.filter((post) => post.path === "/hrms/masters/companies")).toHaveLength(1);
  expect(log.logoUploads).toBe(2);
});

test("seed requires explicit confirmation and only shows when empty", async ({ page }) => {
  const log = await mock(page, { empty: true });
  await open(page);
  await page.getByRole("button", { name: "Create placeholder drafts" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Legal name, registrations and address stay blank")).toBeVisible();
  expect(log.posts).toHaveLength(0);
  await dialog.getByRole("button", { name: "Create placeholder drafts" }).click();
  await expect(page.getByText("2 placeholder draft profiles created")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create placeholder drafts" })).toHaveCount(0);
});

test("import shows row errors, downloads safe error CSV, commits only when valid", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  await page.getByRole("button", { name: "Import" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Import file").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("code\n=BAD") });
  await expect(dialog.getByText("PAN format is invalid.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Confirm import" })).toBeDisabled();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download errors" }).click();
  const file = await download;
  const text = await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c).toString());
  expect(text).toContain("3,'=BAD,PAN format is invalid.");
  await dialog.getByLabel("Import file").setInputFiles({ name: "good.csv", mimeType: "text/csv", buffer: Buffer.from("code\nNEW-1") });
  await dialog.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText("1 records imported.")).toBeVisible();
  expect(log.posts.some((p) => p.path.endsWith("/import/commit"))).toBe(true);
});

test("deactivation is blocked by dependencies", async ({ page }) => {
  const log = await mock(page, { deps: 3 });
  await open(page);
  await page.getByRole("button", { name: "Deactivate KVL-MUM" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("EMP-0041 Ritu Nair")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Deactivate" })).toBeDisabled();
  expect(log.posts).toHaveLength(0);
});

test("deactivation proceeds without dependencies", async ({ page }) => {
  const log = await mock(page, { deps: 0 });
  await open(page);
  await page.getByRole("button", { name: "Deactivate KVL-MUM" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("KVL-MUM deactivated.")).toBeVisible();
  expect(log.posts.some((p) => p.path.endsWith("/deactivate"))).toBe(true);
});

test("view-only permissions hide every mutating action", async ({ page }) => {
  await mock(page, { permissions: { create: false, edit: false, deactivate: false, import: false, export: false } });
  await open(page);
  await expect(page.getByRole("cell", { name: "KVL-MUM", exact: true })).toBeVisible();
  for (const name of ["Add company", "Import", "Edit KVL-MUM", "Deactivate KVL-MUM", "Clone KVL-MUM as draft", "CSV", "XLSX"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
});

test("create without edit permission hides logo upload with a hint", async ({ page }) => {
  await mock(page, { permissions: { edit: false } });
  await open(page);
  await page.getByRole("button", { name: "Add company" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Logo upload needs edit permission")).toBeVisible();
  await expect(dialog.getByText("Browse")).toHaveCount(0);
});

test("not-ready master shows migration notice and no records", async ({ page }) => {
  await mock(page, { ready: false });
  await open(page);
  await expect(page.getByText("waiting for approved migrations")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("native dialog closes on Escape and returns focus to its opener", async ({ page }) => {
  await mock(page);
  await open(page);
  const opener = page.getByRole("button", { name: "View KVL-MUM" });
  await opener.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("clone reports code collision and stays open, then succeeds as draft", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  await page.getByRole("button", { name: "Clone KVL-MUM as draft" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("not a complete legal identity", { exact: false })).toBeVisible();
  await dialog.getByLabel("New code").fill("draft-02");
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(dialog.getByRole("alert")).toContainText("already exists");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("New code").fill("kvl-pune");
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("Draft KVL-PUNE created")).toBeVisible();
  expect(log.posts.filter((p) => p.path.endsWith("/clone")).map((p) => p.body)).toEqual([{ code: "DRAFT-02" }, { code: "KVL-PUNE" }]);
});

test("exports carry current filters and templates download", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  await page.getByRole("combobox", { name: "Filter by status" }).selectOption("active");
  await expect.poll(() => log.list.at(-1)?.searchParams.get("status")).toBe("active");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "XLSX", exact: true }).first().click();
  expect((await dl).suggestedFilename()).toBe("companies-export.xlsx");
  const exp = log.downloads.at(-1)!;
  expect(exp.pathname.endsWith("/export")).toBe(true);
  expect(exp.searchParams.get("format")).toBe("xlsx");
  expect(exp.searchParams.get("status")).toBe("active");
  expect(exp.searchParams.get("direction")).toBe("asc");
  expect(exp.searchParams.has("page")).toBe(false);
  const tl = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).last().click();
  expect((await tl).suggestedFilename()).toBe("companies-template.csv");
  expect(log.downloads.at(-1)!.searchParams.get("status")).toBeNull();
});
