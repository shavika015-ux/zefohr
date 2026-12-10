import { Inject, Injectable } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PlatformDatabase } from "../database/platform-database.js";

@Injectable()
export class SignupMaintenanceJob {
  constructor(@Inject(PlatformDatabase) private readonly database: PlatformDatabase) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async expireRequestsAndRateLimitData() {
    if (!this.database.isConfigured) return;
    const client = await this.database.transaction(async (connection) => {
      await connection.query(
        `UPDATE signup_requests
         SET status='expired',updated_at=now()
         WHERE expires_at <= now()
           AND status NOT IN ('activated','locked','expired')`,
      );
      await connection.query(
        `DELETE FROM otp_codes
         WHERE expires_at < now() - interval '7 days'
            OR (consumed_at IS NOT NULL AND consumed_at < now() - interval '7 days')`,
      );
      await connection.query(
        "DELETE FROM rate_limit_buckets WHERE window_start < now() - interval '2 days'",
      );
      await connection.query(
        "DELETE FROM idempotency_records WHERE expires_at < now()",
      );
      return true;
    });
    return client;
  }
}
