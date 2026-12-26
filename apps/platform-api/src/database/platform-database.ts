import {
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { platformSchema } from "./schema.js";
import { getPlatformDatabaseUrl } from "./runtime-connections.js";

@Injectable()
export class PlatformDatabase implements OnApplicationShutdown {
  private readonly pool?: Pool;
  readonly orm?: NodePgDatabase<typeof platformSchema>;

  constructor() {
    const connectionString = getPlatformDatabaseUrl();
    if (connectionString) {
      this.pool = new Pool({
        connectionString,
        max: Number(process.env.PLATFORM_DB_POOL_SIZE ?? 10),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        application_name: "zefohr-platform-api",
      });
      this.pool.on("error", (error) => {
        const code = (error as NodeJS.ErrnoException).code;
        console.error(JSON.stringify({
          time: new Date().toISOString(),
          level: "error",
          service: "platform-api",
          message: "Unexpected idle database client error",
          ...(code ? { code } : {}),
        }));
      });
      this.orm = drizzle(this.pool, { schema: platformSchema });
    }
  }

  get isConfigured(): boolean {
    return Boolean(this.pool);
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    if (!this.pool) {
      throw new ServiceUnavailableException(
        "Platform database is not configured.",
        "PLATFORM_DATABASE_NOT_CONFIGURED",
      );
    }
    return this.pool.query<T>(text, [...values]);
  }

  getDrizzle(): NodePgDatabase<typeof platformSchema> {
    if (!this.orm) {
      throw new ServiceUnavailableException(
        "Platform database is not configured.",
        "PLATFORM_DATABASE_NOT_CONFIGURED",
      );
    }
    return this.orm;
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!this.pool) {
      throw new ServiceUnavailableException(
        "Platform database is not configured.",
        "PLATFORM_DATABASE_NOT_CONFIGURED",
      );
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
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

  async checkReady(): Promise<boolean> {
    if (!this.pool) return false;
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool?.end();
  }
}
