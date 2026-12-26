import test from "node:test";
import assert from "node:assert/strict";
import type { PlatformDatabase } from "../database/platform-database.js";
import { OwnerAdminTelemetryService } from "./owner-admin-telemetry.service.js";

test("Owner Admin telemetry stores bounded latency histograms without request details", async () => {
  const writes: { sql: string; values: unknown[] }[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      writes.push({ sql, values });
      return { rowCount: 1, rows: [] };
    },
  };
  const database = {
    transaction: async <T>(work: (tx: typeof client) => Promise<T>) => work(client),
    query: async () => ({ rowCount: 0, rows: [] }),
  } as unknown as PlatformDatabase;
  const telemetry = new OwnerAdminTelemetryService(database);

  telemetry.recordResponse(200, 5);
  telemetry.recordResponse(503, 15);
  telemetry.recordResponse(404, 250);
  await telemetry.onApplicationShutdown();

  assert.equal(writes.length, 1);
  assert.match(writes[0]!.sql, /INSERT INTO platform_api_minute_metrics/);
  assert.equal(writes[0]!.values[1], 3);
  assert.equal(writes[0]!.values[2], 1);
  assert.deepEqual(writes[0]!.values[3], [1,1,0,0,1,0,0,0,0,0,0]);
  assert.doesNotMatch(writes[0]!.sql, /request\.url|request_id|ip_address/);
});
