import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";

@Injectable()
export class SeatService {
  async assertCanAdd(client: PoolClient, tenantId: string) {
    const subscription = await client.query<{
      plan_code: string;
      user_limit_override: number | null;
      plan_user_limit: number | null;
      status: string;
    }>(
      `SELECT s.plan_code,s.user_limit_override,
              NULLIF(p.limits->>'user_limit','')::integer AS plan_user_limit,
              s.status
       FROM subscriptions s
       JOIN plans p ON p.code=s.plan_code
       WHERE s.tenant_id=$1
       FOR UPDATE OF s`,
      [tenantId],
    );
    const row = subscription.rows[0];
    if (!row) throw new NotFoundException("Subscription not found.");
    if (["read_only", "suspended", "cancelled"].includes(row.status)) {
      throw new ConflictException({
        code: "SUBSCRIPTION_READ_ONLY",
        message: "This subscription does not allow adding users.",
      });
    }
    const limit = row.user_limit_override ?? row.plan_user_limit;
    const count = await client.query<{ used: string }>(
      `SELECT count(*)::text AS used
       FROM users
       WHERE tenant_id=$1 AND status IN ('active','pending')
         AND role <> 'platform_admin'`,
      [tenantId],
    );
    const used = Number(count.rows[0]?.used ?? 0);
    if (limit !== null && used >= limit) {
      throw new ConflictException({
        code: "USER_LIMIT_REACHED",
        message: "The user limit for this subscription has been reached.",
        used,
        limit,
      });
    }
    return {
      used,
      limit,
      warning: limit !== null && limit > 0 && (used + 1) / limit >= 0.8,
    };
  }
}
