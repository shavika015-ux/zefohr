import test from "node:test";
import assert from "node:assert/strict";
import type { QueryResult, QueryResultRow } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";
import { ConfiguredEmailProvider } from "./email-provider.js";
import { SignupService } from "./signup.service.js";
import { createSignupToken } from "./signup-token.js";

function serviceWithQuery(
  query: (sql: string, values: readonly unknown[]) => Record<string, unknown>[],
) {
  const database = {
    query: async <T extends QueryResultRow>(sql: string, values: readonly unknown[] = []) => ({
      rows: query(sql, values) as T[],
      rowCount: 1,
    } as QueryResult<T>),
  };
  return new SignupService(
    database as unknown as PlatformDatabase,
    {} as ConfiguredEmailProvider,
  );
}

test("signup status hides paid subdomains until tenant database provisioning is ready", async () => {
  process.env.JWT_SIGNING_SECRET = "unit-test-signing-secret-0123456789-abcdef";
  process.env.PLATFORM_PRODUCT_DOMAIN = "zefohr.example";
  process.env.PLATFORM_SUBDOMAIN_ROUTING_READY = "true";
  const row: Record<string, unknown> = {
    signup_status: "activated",
    plan_interest: "growth",
    tenant_id: "6c48ba39-1664-4d1b-8c1b-31901a39af21",
    tenant_name: "Acme",
    slug: "acme-abc12345",
    db_mode: "dedicated",
    tenant_status: "provisioning",
    database_status: "pending",
    subscription_status: "read_only",
    payment_id: "TEST-PAY-2026-000001",
    payment_status: "success",
    amount_minor: "10000",
    tax_minor: "1800",
    total_minor: "11800",
    currency: "INR",
    billing_period: "annual",
    payment_metadata: { simulated: true, realFundsCollected: false },
  };
  const service = serviceWithQuery(() => [row]);
  const token = createSignupToken("6c48ba39-1664-4d1b-8c1b-31901a39af21");

  const pending = await service.status(token);
  assert.equal(pending.provisioning_status, "pending");
  assert.equal(pending.workspace_url, null);
  assert.equal(pending.payment?.simulated, true);
  assert.equal(pending.payment?.total_minor, 11800);

  row.tenant_status = "active";
  row.database_status = "ready";
  row.subscription_status = "active";
  const ready = await service.status(token);
  assert.equal(ready.provisioning_status, "ready");
  assert.equal(ready.workspace_url, "https://acme-abc12345.zefohr.example/platform/");
});

test("company host resolution requires the configured domain and a ready tenant", async () => {
  process.env.PLATFORM_PRODUCT_DOMAIN = "zefohr.example";
  process.env.PLATFORM_SUBDOMAIN_ROUTING_READY = "true";
  let querySql = "";
  let queryValues: readonly unknown[] = [];
  const service = serviceWithQuery((sql, values) => {
    querySql = sql;
    queryValues = values;
    return [{ name: "Acme", slug: "acme-abc12345" }];
  });

  const resolved = await service.resolveTenantHost("acme-abc12345.zefohr.example:443");
  assert.deepEqual(resolved, {
    found: true,
    workspace_name: "Acme",
    subdomain: "acme-abc12345.zefohr.example",
  });
  assert.deepEqual(queryValues, ["acme-abc12345"]);
  assert.match(querySql, /t\.status='active' AND d\.status='ready'/);
  assert.deepEqual(await service.resolveTenantHost("other.acme-abc12345.zefohr.example"), { found: false });

  process.env.PLATFORM_SUBDOMAIN_ROUTING_READY = "false";
  assert.deepEqual(await service.resolveTenantHost("acme-abc12345.zefohr.example"), { found: false });
});
