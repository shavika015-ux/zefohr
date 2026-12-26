import {
  Inject,
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createDecipheriv } from "node:crypto";
import { Pool } from "pg";
import { PlatformDatabase } from "./platform-database.js";
import { getTrialDatabaseUrl } from "./runtime-connections.js";

type CachedPool = { pool: Pool; lastUsedAt: number };

@Injectable()
export class TenantPoolManager implements OnApplicationShutdown {
  private trialPool?: Pool;
  private readonly dedicatedPools = new Map<string, CachedPool>();
  private readonly maxDedicatedPools = Math.max(
    1,
    Math.min(100, Number(process.env.TENANT_POOL_CACHE_SIZE ?? 20)),
  );

  constructor(@Inject(PlatformDatabase) private readonly parent: PlatformDatabase) {}

  async poolForTenant(tenantId: string): Promise<{ pool: Pool; mode: "shared" | "dedicated" }> {
    const route = await this.parent.query<{
      db_mode: "shared" | "dedicated";
      status: string;
      database_status: string | null;
      encrypted_connection_string: Buffer | null;
      encryption_nonce: Buffer | null;
      encryption_tag: Buffer | null;
      key_id: string | null;
    }>(
      `SELECT t.db_mode,t.status,d.status AS database_status,d.encrypted_connection_string,
              d.encryption_nonce,d.encryption_tag,d.key_id
       FROM tenants t
       LEFT JOIN tenant_databases d ON d.tenant_id=t.id
       WHERE t.id=$1`,
      [tenantId],
    );
    const row = route.rows[0];
    if (!row || ["cancelled", "suspended"].includes(row.status)) {
      throw new ServiceUnavailableException("Tenant database is not available.");
    }
    if (row.database_status !== "ready") {
      throw new ServiceUnavailableException("Tenant database is not ready.");
    }

    if (row.db_mode === "shared") {
      const connectionString = getTrialDatabaseUrl();
      if (!connectionString) {
        throw new ServiceUnavailableException("Trial database is not configured.");
      }
      this.trialPool ??= this.makePool(connectionString, "zefohr-trial");
      return { pool: this.trialPool, mode: "shared" };
    }

    const cached = this.dedicatedPools.get(tenantId);
    if (cached) {
      cached.lastUsedAt = Date.now();
      this.dedicatedPools.delete(tenantId);
      this.dedicatedPools.set(tenantId, cached);
      return { pool: cached.pool, mode: "dedicated" };
    }
    const connectionString = this.decryptConnectionString(row);
    const pool = this.makePool(connectionString, `zefohr-tenant-${tenantId.slice(0, 8)}`);
    this.dedicatedPools.set(tenantId, { pool, lastUsedAt: Date.now() });
    await this.evictIfNeeded();
    return { pool, mode: "dedicated" };
  }

  async invalidateTenant(tenantId: string) {
    const cached = this.dedicatedPools.get(tenantId);
    if (!cached) return;
    this.dedicatedPools.delete(tenantId);
    await cached.pool.end();
  }

  async onApplicationShutdown() {
    await Promise.all([
      this.trialPool?.end(),
      ...[...this.dedicatedPools.values()].map(({ pool }) => pool.end()),
    ]);
    this.dedicatedPools.clear();
  }

  private makePool(connectionString: string, applicationName: string) {
    return new Pool({
      connectionString,
      max: Number(process.env.TENANT_DB_POOL_SIZE ?? 3),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: applicationName,
    });
  }

  private decryptConnectionString(row: {
    encrypted_connection_string: Buffer | null;
    encryption_nonce: Buffer | null;
    encryption_tag: Buffer | null;
    key_id: string | null;
  }) {
    const { encrypted_connection_string: ciphertext, encryption_nonce: nonce, encryption_tag: tag, key_id: keyId } = row;
    if (!ciphertext || !nonce || !tag || !keyId) {
      throw new ServiceUnavailableException("Tenant database credentials are not ready.");
    }
    const keys = this.readEncryptionKeys();
    const encodedKey = keys[keyId];
    if (!encodedKey) {
      throw new ServiceUnavailableException("Tenant database encryption key is unavailable.");
    }
    const key = Buffer.from(encodedKey, "base64");
    if (key.byteLength !== 32) {
      throw new ServiceUnavailableException("Tenant database encryption key is invalid.");
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, nonce);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
      throw new ServiceUnavailableException("Tenant database credentials could not be decrypted.");
    }
  }

  private readEncryptionKeys(): Record<string, string> {
    const configured = process.env.ENCRYPTION_KEYS;
    if (configured) {
      try {
        const parsed: unknown = JSON.parse(configured);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, string>;
        }
      } catch {
        throw new ServiceUnavailableException("Tenant database key configuration is invalid.");
      }
    }
    const keyId = process.env.ENCRYPTION_KEY_ID;
    const key = process.env.ENCRYPTION_KEY;
    return keyId && key ? { [keyId]: key } : {};
  }

  private async evictIfNeeded() {
    while (this.dedicatedPools.size > this.maxDedicatedPools) {
      const oldest = this.dedicatedPools.keys().next().value as string | undefined;
      if (!oldest) return;
      const entry = this.dedicatedPools.get(oldest);
      this.dedicatedPools.delete(oldest);
      await entry?.pool.end();
    }
  }
}
