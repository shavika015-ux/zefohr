import "reflect-metadata";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { CoreUser } from "../../hrms/core/core.service.js";
import { RecruitmentService } from "../../hrms/recruitment.service.js";
import { candidateCreateSchema, candidateUpdateSchema } from "../../hrms/recruitment.schema.js";
import { localPostgres } from "./local-postgres.js";

const local = await localPostgres();
const tenantA = "10000000-0000-4000-8000-000000000001";
const tenantB = "20000000-0000-4000-8000-000000000002";
const owner: CoreUser = {
  id: "30000000-0000-4000-8000-000000000001",
  tenantId: tenantA,
  role: "owner",
  fullName: "Synthetic owner",
};
const admin: CoreUser = { ...owner, id: "30000000-0000-4000-8000-000000000002", role: "hr_admin" };
const otherTenant: CoreUser = { ...owner, tenantId: tenantB };
const audit: unknown[][] = [];

function service(user: CoreUser) {
  const tenantDb = {
    withTenantTransaction: async <T>(run: (client: PoolClient) => Promise<T>) => {
      const client = await local.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE zefohr_trial_app");
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [user.tenantId]);
        const result = await run(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
  const parentDb = {
    query: async (_sql: string, values: unknown[] = []) => {
      audit.push(values);
      return { rows: [], rowCount: 1 };
    },
  };
  return new RecruitmentService(tenantDb as never, parentDb as never);
}

try {
  const api = service(owner);
  const hr = service(admin);
  const foreign = service(otherTenant);
  const candidate = await api.create(owner, {
    full_name: "Avery Chen",
    email: "avery@example.test",
    position_title: "People Operations Specialist",
    source: "Referral",
    stage: "applied",
  }, "");
  assert.equal(candidate.stage, "applied");
  assert.equal(candidate.full_name, "Avery Chen");
  assert.equal((await hr.list(admin, { limit: 100 })).items.length, 1);

  const moved = await hr.update(admin, candidate.id, { stage: "interview", notes: "Panel scheduled" }, "");
  assert.equal(moved.stage, "interview");
  assert.equal(moved.notes, "Panel scheduled");
  assert.equal((await api.list(owner, { stage: "applied", limit: 100 })).items.length, 0);
  assert.equal((await api.list(owner, { stage: "interview", search: "Avery", limit: 100 })).items.length, 1);
  assert.equal((await foreign.list(otherTenant, { limit: 100 })).items.length, 0);
  await assert.rejects(() => foreign.update(otherTenant, candidate.id, { stage: "offer" }, ""), NotFoundException);
  await assert.rejects(() => service({ ...owner, role: "manager" }).list({ ...owner, role: "manager" }, { limit: 100 }), ForbiddenException);
  await assert.rejects(() => service({ ...owner, role: "employee" }).create({ ...owner, role: "employee" }, {
    full_name: "Forbidden Candidate",
    position_title: "Not visible",
    stage: "applied",
  }, ""), ForbiddenException);

  assert.equal(candidateCreateSchema.safeParse({
    full_name: "Jordan",
    position_title: "Engineer",
    salary_amount: "100000",
  }).success, false);
  assert.equal(candidateUpdateSchema.safeParse({ stage: "not-a-stage" }).success, false);
  assert.equal(audit.length, 2);
  assert.equal(audit[0][2], "hrms.recruitment.candidate.created");
  assert.equal(audit[1][2], "hrms.recruitment.candidate.updated");

  const controls = await local.admin.query(
    `SELECT c.relrowsecurity,c.relforcerowsecurity,
            has_table_privilege('zefohr_trial_app','recruitment_candidates','DELETE') AS can_delete
     FROM pg_class c WHERE c.relname='recruitment_candidates'`,
  );
  assert.equal(controls.rows[0].relrowsecurity, true);
  assert.equal(controls.rows[0].relforcerowsecurity, true);
  assert.equal(controls.rows[0].can_delete, false);
  console.log("Passed recruitment persistence, RLS, least-privilege access, field validation, and audit checks. No shared database was contacted.");
} finally {
  await local.stop();
}
