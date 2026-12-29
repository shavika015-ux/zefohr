import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException } from "@nestjs/common";
import type { CoreUser } from "./core.service.js";
import { LocationExtensionsService } from "./location-extensions.service.js";

const user = { id: "user-1", tenantId: "tenant-1", role: "owner" } as CoreUser;

function setup() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const service = new LocationExtensionsService({} as never, {
    query: async (sql: string, values: unknown[]) => { calls.push({ sql, values }); return { rows: [{ code: "X" }] }; },
  } as never);
  return { service, calls };
}

for (const [kind, table, country, state, values] of [
  ["countries", "platform_geo_countries", undefined, undefined, []],
  ["time_zones", "platform_time_zones", undefined, undefined, []],
  ["states", "platform_geo_states", " in ", undefined, ["IN"]],
  ["cities", "platform_geo_cities", "in", " Goa ", ["IN", "Goa"]],
  ["zones", "platform_minimum_wage_zones", "in", " Goa ", ["IN", "Goa"]],
] as const) {
  test(`shared ${kind} load with only the values they need`, async () => {
    const { service, calls } = setup();
    assert.deepEqual(await service.globalGeography(user, kind, country, state), { items: [{ code: "X" }] });
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.sql, new RegExp(`FROM ${table} `));
    assert.deepEqual(calls[0]!.values, values);
  });
}

test("shared geography asks for a missing country or state", async () => {
  const { service, calls } = setup();
  await assert.rejects(service.globalGeography(user, "states"), BadRequestException);
  await assert.rejects(service.globalGeography(user, "cities", "IN"), BadRequestException);
  await assert.rejects(service.globalGeography(user, "towns"), BadRequestException);
  assert.equal(calls.length, 0);
});
