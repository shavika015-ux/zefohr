import assert from "node:assert/strict";
import test from "node:test";
import { CompanySetupController } from "./company-setup.controller.js";

test("pay cycle saves additional periods and a third-of-next-month payday", async () => {
  const optionNames: Record<string, string> = {
    "period-biweekly": "Bi-weekly",
    "cutoff-23": "23rd",
    "payday-3": "3rd of next month",
    MON: "Monday",
    TUE: "Tuesday",
    WED: "Wednesday",
    THU: "Thursday",
    FRI: "Friday",
  };
  const db = {
    withTenantTransaction: async (callback: (client: { query: () => Promise<{ rowCount: number; rows: [] }> }) => unknown) =>
      callback({ query: async () => ({ rowCount: 1, rows: [] }) }),
  };
  const options = {
    validateSelections: async () => undefined,
    selectedName: async (_client: unknown, _tenant: string, _step: string, _field: string, value: unknown) =>
      optionNames[String(value)] ?? String(value),
  };
  const controller = new CompanySetupController(
    db as never,
    options as never,
    {} as never,
  );

  const result = await controller.save({
    user: { tenantId: "tenant-1", id: "user-1" },
  } as never, "pay-cycle", {
    data: {
      work_days: ["MON", "TUE", "WED", "THU", "FRI"],
      inputs_lock: "cutoff-23",
      pay_day: "payday-3",
      pay_period: "period-biweekly",
      first_pay_run: "2026-01",
    },
  });

  assert.equal(result.step, "pay-cycle");
});

test("YTD import checks months, figures and the mismatch rule only for companies already paying salaries", async () => {
  const rows = [
    { id: "source-1", master_key: "company-setup:ytd-import:source" },
    { id: "gross", master_key: "company-setup:ytd-import:figures" },
    { id: "tds", master_key: "company-setup:ytd-import:figures" },
    { id: "block", master_key: "company-setup:ytd-import:mismatch_rule" },
  ];
  const save = (details: Record<string, unknown>, data: Record<string, unknown>) => {
    const query = async (sql: string) => ({ rowCount: 1, rows: sql.includes("step_key='details'") ? [{ data: details }] : sql.includes("option_masters") ? rows : [] });
    const controller = new CompanySetupController(
      { withTenantTransaction: async (work: (client: unknown) => unknown) => work({ query }) } as never,
      { validateSelections: async () => undefined, selectedName: async (...args: unknown[]) => String(args[4] ?? "") } as never,
      {} as never,
    );
    return controller.save({ user: { tenantId: "tenant-1", id: "user-1" } } as never, "ytd-import", { data });
  };
  const paid = { payroll_history: "Already paid salaries this year", last_month_paid: "generated-2026-11" };
  const good = { covered_from: "generated-2026-04", source: "source-1", figures: ["gross", "tds"], mismatch_rule: "block" };

  assert.equal((await save(paid, good)).step, "ytd-import");
  assert.equal((await save({ ...paid, last_month_paid: "November 2026" }, good)).step, "ytd-import");
  assert.equal((await save({ ...paid, last_month_paid: "generated-2027-03" }, good)).step, "ytd-import");
  assert.equal((await save({ payroll_history: "First payroll will be on ZefoHR" }, {})).step, "ytd-import");

  await assert.rejects(() => save({}, good), /last month paid elsewhere/);
  await assert.rejects(() => save(paid, { ...good, covered_from: "" }), /first month covered/);
  for (const month of ["generated-2026-03", "generated-2026-12"])
    await assert.rejects(() => save(paid, { ...good, covered_from: month }), /same tax year/);
  await assert.rejects(() => save({ ...paid, last_month_paid: "generated-2027-04" }, good), /same tax year/);
  await assert.rejects(() => save(paid, { ...good, source: "gross" }), /come from/);
  for (const figures of [[], ["gross", "unknown"], "gross"])
    await assert.rejects(() => save(paid, { ...good, figures }), /at least one/);
  await assert.rejects(() => save(paid, { ...good, mismatch_rule: "" }), /totals do not match/);
});
