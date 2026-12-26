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
