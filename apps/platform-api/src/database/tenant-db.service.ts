import {
  ForbiddenException,
  Inject,
  Injectable,
  Scope,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { REQUEST } from "@nestjs/core";
import { drizzle } from "drizzle-orm/node-postgres";
import type { FastifyRequest } from "fastify";
import { Pool } from "pg";
import { TenantPoolManager } from "./tenant-pool-manager.js";

@Injectable({ scope: Scope.REQUEST })
export class TenantDbService {
  constructor(
    @Inject(REQUEST) private readonly request: FastifyRequest,
    @Inject(TenantPoolManager) private readonly pools: TenantPoolManager,
  ) {}

  async getTenantPool() {
    const tenantId = this.tenantId();
    return this.pools.poolForTenant(tenantId);
  }

  async getTenantDrizzle() {
    const { pool } = await this.getTenantPool();
    return drizzle(pool);
  }

  async withTenantTransaction<T>(
    work: (client: import("pg").PoolClient) => Promise<T>,
  ): Promise<T> {
    const tenantId = this.tenantId();
    const user = (this.request as FastifyRequest & {
      user?: { email?: string; accessLocationIds?: string[] | null };
    }).user;
    const locationIds = user?.accessLocationIds ?? null;
    if (locationIds && !locationIds.length) {
      throw new ForbiddenException("No location is assigned to this account.");
    }
    const { pool } = await this.pools.poolForTenant(tenantId);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Every tenant schema has forced RLS, including dedicated databases.
      // SET LOCAL also clears automatically before pooled clients are reused.
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      if (locationIds) {
        const ready = await client.query<{ ready: boolean }>(
          `SELECT set_config('app.location_ids',$1,true),set_config('app.user_email',$2,true),
                  EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
                    AND tablename='core_employees' AND policyname='location_access') AS ready`,
          [locationIds.join(","), user?.email?.trim() ?? ""],
        );
        // Never show every location to a limited member because the database is behind.
        if (!ready.rows[0]?.ready) {
          throw new ServiceUnavailableException("Location access is waiting for the tenant database migration.");
        }
      }
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (locationIds && (error as { code?: string })?.code === "42501") {
        throw new ForbiddenException("This change is outside the locations you can access.");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private tenantId() {
    const user = (this.request as FastifyRequest & {
      user?: { tenantId?: string };
    }).user;
    if (!user?.tenantId) {
      throw new UnauthorizedException("A verified tenant session is required.");
    }
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(user.tenantId)) {
      throw new ServiceUnavailableException("Tenant context is invalid.");
    }
    return user.tenantId;
  }
}
