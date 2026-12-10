import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { PlatformDatabase } from "../database/platform-database.js";
import type { TenantDbService } from "../database/tenant-db.service.js";
import { RecruitmentService } from "./recruitment.service.js";

const owner = {
  id: "owner-one",
  tenantId: "10000000-0000-4000-8000-000000000001",
  role: "owner",
  fullName: "Workspace Owner",
};

test("recruitment dashboard summary returns tenant-scoped stage counts only", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const tenantDb = {
    withTenantTransaction: async (work: (client: unknown) => Promise<unknown>) => work({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        return {
          rows: [
            { stage: "applied", count: 4 },
            { stage: "screening", count: 3 },
            { stage: "interview", count: 2 },
            { stage: "offer", count: 1 },
            { stage: "hired", count: 1 },
            { stage: "rejected", count: 1 },
            { stage: "withdrawn", count: 1 },
          ],
          rowCount: 7,
        };
      },
    }),
  } as unknown as TenantDbService;
  const service = new RecruitmentService(tenantDb, {} as PlatformDatabase);

  const result = await service.dashboardSummary(owner);

  assert.equal(queries.length, 1);
  assert.match(queries[0]!.sql, /FROM recruitment_candidates\s+WHERE tenant_id=\$1/);
  assert.match(queries[0]!.sql, /WHEN 'applied' THEN 1\s+WHEN 'screening' THEN 2/);
  assert.deepEqual(queries[0]!.params, [owner.tenantId]);
  assert.doesNotMatch(queries[0]!.sql, /full_name|email|phone|notes/);
  assert.deepEqual(result, {
    total_candidates: 13,
    active_candidates: 10,
    interviews: 2,
    offers: 1,
    hired: 1,
    by_stage: [
      { stage: "applied", count: 4 },
      { stage: "screening", count: 3 },
      { stage: "interview", count: 2 },
      { stage: "offer", count: 1 },
      { stage: "hired", count: 1 },
      { stage: "rejected", count: 1 },
      { stage: "withdrawn", count: 1 },
    ],
  });
});

test("employee accounts cannot access recruitment dashboard summary", async () => {
  const tenantDb = {
    withTenantTransaction: async () => { throw new Error("Tenant query must not run."); },
  } as unknown as TenantDbService;
  const service = new RecruitmentService(tenantDb, {} as PlatformDatabase);

  await assert.rejects(
    service.dashboardSummary({ ...owner, role: "employee" }),
    ForbiddenException,
  );
});
