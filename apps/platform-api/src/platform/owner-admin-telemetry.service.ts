import { Inject, Injectable, OnApplicationShutdown } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PlatformDatabase } from "../database/platform-database.js";

type MinuteMetric = {
  requestCount: number;
  serverErrors: number;
  latencyBuckets: number[];
};

const latencyLimits = [10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000] as const;

@Injectable()
export class OwnerAdminTelemetryService implements OnApplicationShutdown {
  private readonly minutes = new Map<number, MinuteMetric>();
  private flushPromise?: Promise<void>;

  constructor(@Inject(PlatformDatabase) private readonly database: PlatformDatabase) {}

  recordResponse(statusCode: number, elapsedMs: number) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return;
    const minute = Math.floor(Date.now() / 60_000) * 60_000;
    let metric = this.minutes.get(minute);
    if (!metric) {
      metric = { requestCount: 0, serverErrors: 0, latencyBuckets: Array(11).fill(0) as number[] };
      this.minutes.set(minute, metric);
    }
    metric.requestCount += 1;
    if (statusCode >= 500) metric.serverErrors += 1;
    const bucket = latencyLimits.findIndex((limit) => elapsedMs <= limit);
    metric.latencyBuckets[bucket < 0 ? 10 : bucket]! += 1;
  }

  @Cron("* * * * *")
  async persistCompletedMinutes() {
    await this.flush(false);
  }

  @Cron("0 3 * * *")
  async trimHistory() {
    await this.database.query(
      `DELETE FROM platform_api_minute_metrics WHERE minute_start < now()-interval '90 days'`,
    );
    await this.database.query(
      `DELETE FROM platform_service_checks WHERE sampled_at < now()-interval '90 days'`,
    );
    await this.database.query(
      `DELETE FROM platform_service_incidents
       WHERE resolved_at IS NOT NULL AND resolved_at < now()-interval '365 days'`,
    );
  }

  async onApplicationShutdown() {
    await this.flush(true);
  }

  private async flush(includeCurrent: boolean) {
    if (this.flushPromise) return this.flushPromise;
    const currentMinute = Math.floor(Date.now() / 60_000) * 60_000;
    const ready = [...this.minutes.entries()].filter(([minute]) => includeCurrent || minute < currentMinute);
    if (!ready.length) return;

    this.flushPromise = this.database.transaction(async (client) => {
      for (const [minute, metric] of ready) {
        await client.query(
          `INSERT INTO platform_api_minute_metrics
             (minute_start,request_count,server_error_count,latency_buckets)
           VALUES($1,$2,$3,$4::integer[])
           ON CONFLICT(minute_start) DO UPDATE SET
             request_count=platform_api_minute_metrics.request_count+EXCLUDED.request_count,
             server_error_count=platform_api_minute_metrics.server_error_count+EXCLUDED.server_error_count,
             latency_buckets=ARRAY(
               SELECT platform_api_minute_metrics.latency_buckets[index]
                      + EXCLUDED.latency_buckets[index]
               FROM generate_series(1,11) AS bucket(index)
               ORDER BY index
             )`,
          [new Date(minute), metric.requestCount, metric.serverErrors, metric.latencyBuckets],
        );
      }
    }).then(() => {
      for (const [minute] of ready) this.minutes.delete(minute);
    }).finally(() => { this.flushPromise = undefined; });
    return this.flushPromise;
  }
}
