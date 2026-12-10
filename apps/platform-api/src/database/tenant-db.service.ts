import {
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
    const { pool } = await this.pools.poolForTenant(tenantId);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Every tenant schema has forced RLS, including dedicated databases.
      // SET LOCAL also clears automatically before pooled clients are reused.
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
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
