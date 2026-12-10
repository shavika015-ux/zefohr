import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { MastersService } from "./masters.service.js";

test("workspace logo is available to any signed-in tenant role when one company logo is unambiguous", async () => {
  const statements: { sql: string; values?: unknown[] }[] = [];
  let logos = [
    { id: "company-active", status: "active", logo_object_key: "tenants/tenant-one/masters/companies/company-active/logo.png" },
    { id: "company-draft", status: "draft", logo_object_key: "tenants/tenant-one/masters/companies/company-draft/logo.png" },
  ];
  const db = {
    withTenantTransaction: async (work: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }) => Promise<unknown>) =>
      work({ query: async (sql, values) => {
        statements.push({ sql, values });
        if (sql.includes("AS ready")) return { rows: [{ ready: true }] };
        return { rows: logos };
      } }),
  } as never;
  const downloads: string[] = [];
  const storage = { download: async (key: string) => { downloads.push(key); return Buffer.from("private-logo"); } } as never;
  const service = new MastersService(db, storage);
  const employee = { id: "employee-one", tenantId: "tenant-one", role: "employee" } as never;

  assert.deepEqual(await service.workspaceLogo(employee), Buffer.from("private-logo"));
  assert.deepEqual(downloads, [logos[0]!.logo_object_key]);
  assert.deepEqual(statements[1]?.values, ["tenant-one"]);

  logos = [
    { id: "company-one", status: "active", logo_object_key: "tenants/tenant-one/masters/companies/company-one/logo.png" },
    { id: "company-two", status: "active", logo_object_key: "tenants/tenant-one/masters/companies/company-two/logo.png" },
  ];
  assert.equal(await service.workspaceLogo(employee), null);
  assert.equal(downloads.length, 1);
});

test("workspace logo rejects users without a tenant", async () => {
  const service = new MastersService({} as never, {} as never);
  await assert.rejects(() => service.workspaceLogo({ id: "user", tenantId: null, role: "employee" } as never), ForbiddenException);
});
