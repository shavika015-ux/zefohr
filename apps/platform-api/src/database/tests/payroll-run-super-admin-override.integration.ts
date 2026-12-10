import assert from "node:assert/strict";
import { localPostgres } from "./local-postgres.js";

const local = await localPostgres();
const tenantId = "10000000-0000-4000-8000-000000000001";
const userId = "30000000-0000-4000-8000-000000000003";
const runId = "40000000-0000-4000-8000-000000000004";

try {
  await local.admin.query(
    `INSERT INTO payroll_runs(
      tenant_id,id,period_start,period_end,status,created_by,
      submitted_by,submitted_at,reviewed_by,reviewed_at
    ) VALUES($1,$2,'2026-11-01','2026-11-30','approved',$3,$3,now(),$3,now())`,
    [tenantId, runId, userId],
  );
  console.log("PASS Super Admin can approve a self-submitted run after migration 037");

  await local.admin.query(
    `UPDATE payroll_runs
     SET status='locked',locked_by=$3,locked_at=now()
     WHERE tenant_id=$1 AND id=$2`,
    [tenantId, runId, userId],
  );
  console.log("PASS Super Admin can lock the same run after migration 037");

  await assert.rejects(
    () => local.admin.query(
      "UPDATE payroll_runs SET period_end='2026-10-31' WHERE tenant_id=$1 AND id=$2",
      [tenantId, runId],
    ),
    (error: unknown) => (error as { code?: string }).code === "23514",
  );
  console.log("PASS the valid payroll period constraint remains enforced");
} finally {
  await local.stop();
}
