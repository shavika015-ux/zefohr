import { test, expect } from "@playwright/test";

test("company subdomain resolution labels the HRMS sign-in page", async ({ page }) => {
  await page.route("**/platform/api/v1/readyz", (route) =>
    route.fulfill({ json: { status: "ready" } }),
  );
  await page.route("**/platform/api/v1/auth/me", (route) =>
    route.fulfill({ status: 401, json: { message: "Sign in required." } }),
  );
  await page.route("**/platform/api/v1/auth/csrf", (route) =>
    route.fulfill({ status: 401, json: { message: "No existing session." } }),
  );
  await page.route("**/api/v1/platform/tenant/resolve", (route) =>
    route.fulfill({ json: { found: true, workspace_name: "Northwind Works" } }),
  );

  await page.goto("/platform/login");
  await expect(page.getByRole("heading", { name: "Welcome to Northwind Works" })).toBeVisible();
  await expect(page.getByText("Company workspace: Northwind Works.")).toBeVisible();
});

test("signed-in owners see the workspace name and initial draft company guidance", async ({ page }) => {
  const user = {
    id: "owner-1",
    tenantId: "tenant-1",
    workspaceName: "Northwind Works",
    fullName: "Owner Example",
    email: "owner@example.test",
    role: "owner",
    permissionCodes: ["hrms.masters.view"],
  };
  await page.route("**/platform/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/platform/api/v1", "");
    if (path === "/readyz") return route.fulfill({ json: { status: "ready" } });
    if (path === "/auth/me") return route.fulfill({ json: { user } });
    if (path === "/portal/subscription") {
      return route.fulfill({ json: {
        plan: { code: "trial", name: "Trial" }, status: "trial", started_at: null,
        end_date: null, days_remaining: 14, grace_ends_at: null,
        cancel_at_period_end: false, auto_renew: false, user_limit: null,
        active_users: 1, over_limit_by: 0, modules: ["hrms_core"], severity: "info",
      } });
    }
    if (path.startsWith("/portal/payments")) {
      return route.fulfill({ json: { items: [], next_cursor: null } });
    }
    return route.fulfill({ status: 404, json: { message: `Unexpected route: ${path}` } });
  });

  await page.goto("/platform/");
  await expect(page.getByRole("heading", { name: "Northwind Works", exact: true })).toBeVisible();
  await expect(page.getByText("The company record starts as a draft using the signup name only.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Review initial company record" })).toHaveAttribute("href", "/platform/masters/companies");
});
