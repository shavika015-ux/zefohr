import {
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";

const hashBody = (body: unknown) =>
  createHash("sha256").update(JSON.stringify(body ?? {})).digest();

@Injectable()
export class IdempotencyService {
  async run<T>(
    client: PoolClient,
    scope: string,
    key: string,
    body: unknown,
    operation: () => Promise<T>,
  ): Promise<T> {
    const hash = hashBody(body);
    const reserved = await client.query(
      `INSERT INTO idempotency_records(scope,idempotency_key,request_hash)
       VALUES($1,$2,$3)
       ON CONFLICT(scope,idempotency_key) DO NOTHING
       RETURNING idempotency_key`,
      [scope, key, hash],
    );
    if (!reserved.rowCount) {
      const existing = await client.query(
        `SELECT request_hash,response_body
         FROM idempotency_records
         WHERE scope=$1 AND idempotency_key=$2
         FOR UPDATE`,
        [scope, key],
      );
      const row = existing.rows[0];
      const savedHash = row ? Buffer.from(row.request_hash) : Buffer.alloc(0);
      if (
        !row ||
        savedHash.length !== hash.length ||
        !timingSafeEqual(savedHash, hash)
      ) {
        throw new ConflictException("This request key was already used for different details.");
      }
      if (row.response_body === null) {
        throw new ConflictException("This request is still being processed.");
      }
      return row.response_body as T;
    }

    const result = await operation();
    await client.query(
      `UPDATE idempotency_records
       SET response_status=200,response_body=$3
       WHERE scope=$1 AND idempotency_key=$2`,
      [scope, key, JSON.stringify(result)],
    );
    return result;
  }
}
