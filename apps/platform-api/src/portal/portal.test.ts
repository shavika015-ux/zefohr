import test from "node:test";
import assert from "node:assert/strict";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import { PortalService } from "./portal.service.js";

const user = { id: "fixture-user", tenantId: "fixture-tenant", role: "owner" };

test("billing APIs deny employee access before reading payment records", async () => {
  let queries = 0;
  const db = { query: async () => { queries++; return { rows: [] }; } } as unknown as PlatformDatabase;
  const service = new PortalService(db);
  const employee = { ...user, role: "employee" };
  await assert.rejects(() => service.subscription(employee), ForbiddenException);
  await assert.rejects(() => service.payments(employee, { limit: 20 }), ForbiddenException);
  await assert.rejects(() => service.paymentDetail(employee, "PAY-2026-000001"), ForbiddenException);
  await assert.rejects(() => service.invoicePdf(employee, "INV-2026-000001"), ForbiddenException);
  await assert.rejects(() => service.exportPayments(employee, {}), ForbiddenException);
  assert.equal(queries, 0);
});

test("billing APIs deny HR administrator access before reading payment records", async () => {
  let queries = 0;
  const db = { query: async () => { queries++; return { rows: [] }; } } as unknown as PlatformDatabase;
  const service = new PortalService(db);
  const hrAdmin = { ...user, role: "hr_admin" };
  await assert.rejects(() => service.subscription(hrAdmin), ForbiddenException);
  await assert.rejects(() => service.payments(hrAdmin, { limit: 20 }), ForbiddenException);
  assert.equal(queries, 0);
});

test("payment and invoice lookups always include the authenticated tenant", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      queries.push({ sql, params }); return { rows: [] };
    },
  } as unknown as PlatformDatabase;
  const service = new PortalService(db);
  await service.payments(user, { limit: 20 });
  await assert.rejects(() => service.paymentDetail(user, "PAY-2026-000001"), NotFoundException);
  await assert.rejects(() => service.invoicePdf(user, "INV-2026-000001"), NotFoundException);
  for (const query of queries) {
    assert.match(query.sql, /tenant_id=\$1/);
    assert.equal(query.params[0], user.tenantId);
  }
});

test("CSV export neutralizes spreadsheet formulas and identifies simulated payments", async () => {
  const service = new PortalService({} as PlatformDatabase);
  service.payments = async () => ({
    items: [{
      payment_id: "PAY-2026-000001", date: "2026-11-16",
      plan: "=UNTRUSTED()", billing_period: "monthly",
      amount_minor: 10000, tax_minor: 0, total_minor: 10000, currency: "INR",
      status: "success", method: "test", invoice_no: "INV-2026-000001", test_mode: true,
    }],
    next_cursor: null,
  });
  const csv = await service.exportPayments(user, {});
  assert.match(csv, /"test_mode"/);
  assert.match(csv, /"'=UNTRUSTED\(\)"/);
  assert.match(csv, /"true"/);
});
