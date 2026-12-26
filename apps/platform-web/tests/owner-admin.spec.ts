import { test, expect } from "@playwright/test";

const platformAdmin = {
  id: "platform-admin-1",
  tenantId: null,
  fullName: "Platform Operator",
  email: "operator@example.test",
  role: "platform_admin",
};
async function openOwnerNav(page: import("@playwright/test").Page, label: string) {
  const mobileMenu = page.getByRole("button", { name: "Open navigation" });
  if (await mobileMenu.isVisible()) await mobileMenu.click();
  await page.getByRole("navigation", { name: "Owner Admin navigation" }).getByRole("link", { name: label }).click();
}

test("tenantless platform administrators can review live summaries and edit shared pay-cycle labels", async ({ page }, testInfo) => {
  const options = [{
    id: "40000000-0000-4000-8000-000000000004",
    master_key: "company-setup:pay-cycle:pay_period",
    code: "monthly",
    name: "Monthly pay period",
    description: null,
    sort_order: 10,
    is_active: true,
    metadata: {},
  }];
  let updatedName = "";
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/readyz") return route.fulfill({ json: { status: "ready" } });
    if (path === "/auth/me") return route.fulfill({ json: { user: platformAdmin, csrf_token: "csrf-test" } });
    if (path === "/platform-admin/owner-admin/overview") return route.fulfill({ json: {
      companies: 4, provisioning: 1, suspended: 0, active_trials: 2, past_due: 0,
      payments_pending: 0, failed_provisioning_jobs: 0, jobs_in_progress: 1,
      failed_outbox_events: 0, payroll_metrics: null, uptime: null,
    } });
    if (path === "/platform-admin/owner-admin/dashboard-metrics") return route.fulfill({ json: {
      generated_at: "2026-12-02T10:00:00.000Z",
      revenue: {
        recurring_by_currency: [{ currency: "INR", mrr_minor: 286500, annual_run_rate_minor: 3438000, active_paid_companies: 3, active_companies: 4 }],
        overdue_subscriptions: 1,
      },
      trials: { active: 2, ending_in_7_days: 1, new_companies_this_month: 2, conversion_90d: { eligible_trials: 5, converted_trials: 2, rate_basis_points: 4000 } },
      employees: { active: 263, tracked_companies: 3, ready_databases: 3, checked_databases: 4, failed_databases: 1 },
      payroll: {
        eligible_companies: 3, tracked_companies: 3, runs_this_month: 4, completed_this_month: 3,
        companies_with_run: 2, not_yet_run: 1,
        months: [{ month: "2026-11", total: 5, completed: 4, companies_with_run: 3 }],
        checked_databases: 4, failed_databases: 0,
      },
      setup: {
        stages: [{ key: "ready", label: "Ready for payroll", count: 2 }, { key: "setup", label: "In setup", count: 1 }],
        tracked_companies: 3, ready_databases: 3, checked_databases: 4, failed_databases: 0,
      },
      trial_tenants: [{
        id: "trial-1", name: "Riverbend Analytics", plan_name: "Growth", trial_ends_at: "2026-12-06T00:00:00.000Z",
        days_remaining: 4, employee_count: 31, validated_steps: 5, setup_step_count: 7,
      }],
      health: {
        telemetry_status: "ready",
        uptime_percent: null, uptime_tracked_days: 2, api_p95_ms: null, failed_jobs_today: 1, queue_depth: 6,
        services: [{
          service: "Platform API", status: "healthy", uptime_percent: 99.95, response_ms: 184,
          last_incident: { started_at: "2026-12-01T10:00:00.000Z", resolved_at: "2026-12-01T10:06:00.000Z" },
        }],
        incidents: [{ service_code: "api", started_at: "2026-12-01T10:00:00.000Z", resolved_at: null, error_code: "elevated_latency" }],
      },
    } });
    if (path === "/platform-admin/owner-admin/audit-log") return route.fulfill({ json: { items: [{
      id: "audit-1", created_at: "2026-12-01T10:00:00.000Z",
      action: "platform.system_setting.updated", entity: "system_option",
      entity_id: options[0]!.id, actor_name: "Platform Operator", company_name: null,
    }] } });
    if (path === "/platform-admin/owner-admin/payments") return route.fulfill({ json: { items: [], months: [], collected_this_month_minor: "0" } });
    if (path === "/platform-admin/owner-admin/plans") return route.fulfill({ json: { items: [{
      code: "growth", name: "Growth", description: "Growing teams", recommended: true,
      trial_days: 14, monthly_amount_minor: "199900", annual_amount_minor: "1999000",
      tax_basis_points: 1800, currency: "INR", limits: { users: 50 }, is_active: true,
      updated_at: "2026-11-01T00:00:00.000Z", modules: ["HRMS Core"], subscribed_companies: 3,
      trials: 1, past_due: 0,
    }] } });
    if (path === "/platform-admin/owner-admin/statutory-rule-sets" && route.request().method() === "GET") {
      return route.fulfill({ json: { items: [] } });
    }
    if (path === "/platform-admin/organisations") return route.fulfill({ json: { items: [{
      id: "tenant-1", name: "Northwind Works", slug: "northwind",
      status: "active", created_at: "2026-11-01T00:00:00.000Z",
      plan_code: "growth", plan_name: "Growth", subscription_status: "active",
      modules: [{ code: "hrms_core", name: "HRMS Core", enabled: true, depends_on: [] }],
    }] } });
    if (path === "/platform-admin/owner-admin/system-options" && route.request().method() === "GET") {
      return route.fulfill({ json: { items: options } });
    }
    if (path.endsWith(`/system-options/${options[0]!.id}`) && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { name: string };
      updatedName = body.name;
      options[0]!.name = body.name;
      return route.fulfill({ json: options[0] });
    }
    return route.fulfill({ status: 404, json: { message: `Unexpected route: ${path}` } });
  });

  await page.goto("/platform/owner-admin");
  if (testInfo.project.name === "mobile") {
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Owner Admin areas" })).toBeHidden();
  }
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("1 in setup · 0 suspended")).toBeVisible();
  await expect(page.getByText("Employees on platform")).toBeVisible();
  await expect(page.getByText("263", { exact: true })).toBeVisible();
  await expect(page.getByText("₹2,865", { exact: true })).toBeVisible();
  await expect(page.getByText("Payroll runs completed")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Company status" })).toBeVisible();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  await expect(page.getByText("No rule sets are pending approval.")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Revenue and billing" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Trials and tenants" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "System health" })).toBeVisible();
  await expect(page.getByText("14,820")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("owner-admin-overview.png"), fullPage: true });
  await page.getByRole("tab", { name: "System health" }).click();
  await expect(page.getByText(/observed window currently covers 2 tracked days/i)).toBeVisible();
  await expect(page.locator(".oa-stat").filter({ hasText: "Observed uptime" }).getByText("Collecting", { exact: true })).toBeVisible();
  const platformApiRow = page.getByRole("row").filter({ hasText: "Platform API" });
  await expect(platformApiRow).toContainText("99.95%");
  await expect(platformApiRow).toContainText("01 Dec");
  await page.screenshot({ path: testInfo.outputPath("owner-admin-health.png"), fullPage: true });
  await page.getByRole("tab", { name: "Revenue and billing" }).click();
  await expect(page.getByText("Past-due subscriptions")).toBeVisible();
  await expect(page.locator(".oa-stat").filter({ hasText: "Monthly recurring revenue" }).getByText("₹2,865", { exact: true })).toBeVisible();
  await expect(page.getByText("No payments recorded yet.")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("owner-admin-revenue.png"), fullPage: true });
  await page.getByRole("tab", { name: "Trials and tenants" }).click();
  await expect(page.getByText("Riverbend Analytics")).toBeVisible();
  await expect(page.getByText("40%", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("owner-admin-trials.png"), fullPage: true });
  await page.getByRole("tab", { name: "System health" }).click();
  await expect(page.getByText("Waiting for first probe")).toBeVisible();
  await expect(page.getByText(/Elevated latency/i)).toBeVisible();
  await openOwnerNav(page, "Tenants");
  await expect(page.getByRole("button", { name: "Northwind Works" })).toBeVisible();
  await openOwnerNav(page, "Pay cycle masters");
  await page.getByRole("button", { name: "Edit Monthly pay period" }).click();
  await page.getByLabel("Label shown to company").fill("Monthly payroll period");
  await page.getByRole("button", { name: "Save option" }).click();
  await expect(page.getByRole("cell", { name: "Monthly payroll period", exact: true })).toBeVisible();
  expect(updatedName).toBe("Monthly payroll period");
  await openOwnerNav(page, "Statutory rule sets");
  await expect(page.getByRole("heading", { name: "Statutory rule sets" })).toBeVisible();
  await openOwnerNav(page, "Audit log");
  await expect(page.getByRole("cell", { name: "Platform Operator" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Platform-wide" })).toBeVisible();
  await openOwnerNav(page, "Plans and billing");
  await expect(page.getByRole("button", { name: "Growth" })).toBeVisible();
  await expect(page.getByText("Pricing is read-only here.")).toBeVisible();
  await openOwnerNav(page, "Support access");
  await expect(page.getByRole("button", { name: "+ Request access" })).toBeDisabled();
  await openOwnerNav(page, "Release and versions");
  await expect(page.getByRole("button", { name: "+ New release" })).toBeDisabled();
  await openOwnerNav(page, "Theme and layout");
  await page.getByRole("button", { name: "Forest" }).click();
  await page.getByRole("button", { name: "Save appearance" }).click();
  await expect(page.getByText("Appearance saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Forest" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("tenant-scoped HRMS owners cannot open the Owner Admin console", async ({ page }) => {
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/readyz") return route.fulfill({ json: { status: "ready" } });
    if (path === "/auth/me") return route.fulfill({ json: { user: {
      ...platformAdmin, id: "tenant-owner", tenantId: "tenant-1", role: "owner",
      permissionCodes: ["hrms.masters.view"],
    }, csrf_token: "csrf-test" } });
    return route.fulfill({ status: 404, json: { message: `Unexpected route: ${path}` } });
  });
  await page.goto("/platform/owner-admin");
  await expect(page.getByRole("heading", { name: "This page isn’t available for your role." })).toBeVisible();
});

test("Owner Admin saves a statutory draft with no preset rates and submits it for separate review", async ({ page }) => {
  let draft: Record<string, unknown> | null = null;
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/readyz") return route.fulfill({ json: { status: "ready" } });
    if (path === "/auth/me") return route.fulfill({ json: { user: platformAdmin, csrf_token: "csrf-test" } });
    if (path === "/platform-admin/owner-admin/statutory-rule-sets" && route.request().method() === "GET") {
      return route.fulfill({ json: { items: draft ? [draft] : [] } });
    }
    if (path === "/platform-admin/owner-admin/statutory-rule-sets" && route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      draft = {
        id: "80000000-0000-4000-8000-000000000008", ...body, version: 1, status: "draft",
        created_by: platformAdmin.id, submitted_by: null, approved_by: null, approved_at: null,
        published_by: null, published_at: null, created_at: "2026-12-01T10:00:00Z",
      };
      return route.fulfill({ json: draft });
    }
    if (path.endsWith("/80000000-0000-4000-8000-000000000008/submit")) {
      draft = { ...draft!, status: "pending_approval", submitted_by: platformAdmin.id };
      return route.fulfill({ json: draft });
    }
    return route.fulfill({ status: 404, json: { message: `Unexpected route: ${path}` } });
  });

  await page.goto("/platform/owner-admin/statutory-rules");
  await page.getByRole("button", { name: "+ New version" }).click();
  await page.getByLabel("Effective from").fill("2026-04-01");
  await page.getByLabel("Source title").fill("Official source");
  await page.getByLabel("Source reference").fill("Notification citation");
  await page.getByLabel("Official source URL").fill("https://example.gov.in/notice");
  await page.getByLabel("Employee rate (%)").fill("0");
  await page.getByLabel("Employer rate (%)").fill("0");
  await page.getByLabel("Change note").fill("Draft values for second review");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByText("Saved Provident Fund v1 as a draft.")).toBeVisible();
  await page.getByRole("button", { name: "Submit for approval" }).click();
  await expect(page.getByText("Waiting for another administrator")).toBeVisible();
  expect((draft?.rule_data as Record<string, unknown>).employee_rate).toBe(0);
});

test("a second platform administrator can approve and publish a cited statutory version", async ({ page }) => {
  const reviewer = { ...platformAdmin, id: "platform-admin-2", fullName: "Second Operator" };
  let rule: Record<string, unknown> = {
    id: "90000000-0000-4000-8000-000000000009", rule_code: "pf", jurisdiction_type: "all_india",
    state_code: "", zone_code: "", version: 1, effective_from: "2026-04-01", effective_to: null,
    status: "pending_approval", rule_data: { employee_rate: 0, employer_rate: 0, wage_ceiling: null },
    source_title: "Official notification", source_reference: "Reviewed citation",
    source_url: "https://example.gov.in/notification", change_note: "Verified statutory update",
    created_by: platformAdmin.id, submitted_by: platformAdmin.id, approved_by: null, approved_at: null,
    published_by: null, published_at: null,
  };
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/readyz") return route.fulfill({ json: { status: "ready" } });
    if (path === "/auth/me") return route.fulfill({ json: { user: reviewer, csrf_token: "csrf-test" } });
    if (path === "/platform-admin/owner-admin/statutory-rule-sets" && route.request().method() === "GET") {
      return route.fulfill({ json: { items: [rule] } });
    }
    if (path.endsWith("/90000000-0000-4000-8000-000000000009/approve")) {
      rule = { ...rule, status: "approved", approved_by: reviewer.id };
      return route.fulfill({ json: rule });
    }
    if (path.endsWith("/90000000-0000-4000-8000-000000000009/publish")) {
      rule = { ...rule, status: "published", published_by: reviewer.id };
      return route.fulfill({ json: rule });
    }
    return route.fulfill({ status: 404, json: { message: `Unexpected route: ${path}` } });
  });

  await page.goto("/platform/owner-admin/statutory-rules");
  await page.getByRole("button", { name: "I reviewed the source · Approve" }).click();
  await expect(page.locator(".oa-badge", { hasText: "Approved" })).toHaveCount(2);
  await page.getByRole("button", { name: "Publish version" }).click();
  await expect(page.locator(".oa-badge", { hasText: "Published" })).toHaveCount(2);
  await expect(page.getByRole("cell", { name: "Read-only" })).toBeVisible();
});

test("Owner Admin can maintain state and minimum wage zone references",async({page})=>{
  const country={id:"a0000000-0000-4000-8000-000000000001",code:"IN",name:"India",status:"active"};
  const stateId="b0000000-0000-4000-8000-000000000002";
  let state:Record<string,unknown>|null=null;
  let zone:Record<string,unknown>|null=null;
  await page.route("**/platform/api/v1/**",async route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.replace("/platform/api/v1","");
    if(path==="/readyz")return route.fulfill({json:{status:"ready"}});
    if(path==="/auth/me")return route.fulfill({json:{user:platformAdmin,csrf_token:"csrf-test"}});
    if(path==="/platform-admin/owner-admin/geography/countries")return route.fulfill({json:{items:[country]}});
    if(path==="/platform-admin/owner-admin/geography/states"&&route.request().method()==="GET")
      return route.fulfill({json:{items:state?[state]:[]}});
    if(path==="/platform-admin/owner-admin/geography/states"&&route.request().method()==="POST"){
      const body=route.request().postDataJSON() as Record<string,unknown>;
      state={id:stateId,...body,country_name:"India",country_code:"IN",cities_count:0,zones_count:0};
      return route.fulfill({json:state});
    }
    if(path==="/platform-admin/owner-admin/geography/zones"&&route.request().method()==="POST"){
      const body=route.request().postDataJSON() as Record<string,unknown>;
      zone={id:"c0000000-0000-4000-8000-000000000003",...body,state_name:"Delhi",state_code:"DL",country_name:"India",country_code:"IN"};
      return route.fulfill({json:zone});
    }
    if(path==="/platform-admin/owner-admin/geography/zones")
      return route.fulfill({json:{items:zone?[zone]:[]}});
    return route.fulfill({status:404,json:{message:`Unexpected route: ${path}`}});
  });
  await page.goto("/platform/owner-admin/geography");
  await expect(page.getByRole("heading",{name:"States and zones"})).toBeVisible();
  await page.getByRole("button",{name:"+ Add state"}).click();
  await page.getByLabel("Code").fill("DL");
  await page.getByLabel("Name").fill("Delhi");
  await page.getByRole("button",{name:"Save state"}).click();
  await expect(page.getByRole("cell",{name:"Delhi",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Minimum wage zones"}).click();
  await page.getByRole("button",{name:"+ Add zone"}).click();
  await page.getByLabel("Code").fill("ZONE-A");
  await page.getByLabel("Name").fill("Zone A");
  await page.getByRole("button",{name:"Save zone"}).click();
  await expect(page.getByRole("cell",{name:"Zone A",exact:true})).toBeVisible();
  expect((zone as Record<string,unknown>|null)?.state_id).toBe(stateId);
});

test("Owner Admin publishes only cited holiday-template dates",async({page})=>{
  const country={id:"d0000000-0000-4000-8000-000000000004",code:"IN",name:"India",status:"active"};
  const state={id:"e0000000-0000-4000-8000-000000000005",code:"DL",name:"Delhi",status:"active",country_name:"India"};
  let template:Record<string,any>|null=null;
  await page.route("**/platform/api/v1/**",async route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.replace("/platform/api/v1","");
    if(path==="/readyz")return route.fulfill({json:{status:"ready"}});
    if(path==="/auth/me")return route.fulfill({json:{user:platformAdmin,csrf_token:"csrf-test"}});
    if(path==="/platform-admin/owner-admin/holiday-templates"&&route.request().method()==="GET")
      return route.fulfill({json:{items:template?[template]:[]}});
    if(path==="/platform-admin/owner-admin/geography/countries")return route.fulfill({json:{items:[country]}});
    if(path==="/platform-admin/owner-admin/geography/states")
      return route.fulfill({json:{items:[state]}});
    if(path==="/platform-admin/owner-admin/holiday-templates"&&route.request().method()==="POST"){
      const body=route.request().postDataJSON() as Record<string,any>;
      template={id:"f0000000-0000-4000-8000-000000000006",...body,state_name:"Delhi",state_code:"DL",
        version:1,status:"draft",created_by:platformAdmin.id,published_by:null,published_at:null,
        holidays:body.holidays.map((holiday:Record<string,unknown>,index:number)=>({id:`holiday-${index+1}`,...holiday}))};
      return route.fulfill({json:template});
    }
    if(path.endsWith("/f0000000-0000-4000-8000-000000000006/publish")){
      template={...template,status:"published",published_by:platformAdmin.id,published_at:"2026-12-26T00:00:00Z"};
      return route.fulfill({json:template});
    }
    return route.fulfill({status:404,json:{message:`Unexpected route: ${path}`}});
  });
  await page.goto("/platform/owner-admin/calendars");
  await expect(page.getByRole("heading",{name:"Calendars"})).toBeVisible();
  await page.getByRole("button",{name:"+ New template"}).click();
  await page.getByLabel("State").selectOption(state.id);
  await page.getByLabel("Year").fill("2027");
  await page.getByLabel("Template name").fill("Delhi official holidays 2027");
  await page.getByRole("button",{name:"+ Add holiday"}).click();
  await page.getByLabel("Holiday name").fill("Republic Day");
  await page.getByLabel("Date").fill("2027-01-26");
  await page.getByLabel("Official source").fill("Delhi government holiday notification");
  await page.getByRole("button",{name:"Save as draft"}).click();
  await expect(page.getByText("Saved Delhi official holidays 2027 v1 as a draft.")).toBeVisible();
  await page.getByRole("button",{name:"Publish",exact:true}).click();
  await expect(page.getByRole("cell",{name:"Live",exact:true})).toBeVisible();
  expect(template?.holidays[0]?.source_reference).toBe("Delhi government holiday notification");
});
