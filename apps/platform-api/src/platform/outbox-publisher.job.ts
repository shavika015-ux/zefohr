import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PlatformDatabase } from "../database/platform-database.js";
import { PgBossService } from "./pg-boss.service.js";

@Injectable()
export class OutboxPublisherJob {
  private readonly logger = new Logger(OutboxPublisherJob.name);
  private running = false;

  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(PgBossService) private readonly queue: PgBossService,
  ) {}

  @Cron(CronExpression.EVERY_5_SECONDS)
  async publishPending() {
    if (this.running || !this.database.isConfigured) return;
    this.running = true;
    try {
      const events = await this.database.transaction(async (client) => {
        const claimed = await client.query(
          `WITH batch AS (
             SELECT id FROM outbox_events
             WHERE (
               status IN ('pending','failed') OR
               (status='processing' AND available_at<=now())
             ) AND available_at<=now() AND attempts<10
             ORDER BY created_at
             FOR UPDATE SKIP LOCKED
             LIMIT 25
           )
           UPDATE outbox_events e
           SET status='processing',attempts=e.attempts+1,
               available_at=now()+interval '2 minutes'
           FROM batch WHERE e.id=batch.id
           RETURNING e.id,e.event_type,e.payload`,
        );
        return claimed.rows;
      });
      for (const event of events) {
        try {
          await this.queue.publish(event.id, event.event_type, event.payload);
          await this.database.query(
            `UPDATE outbox_events SET status='published',published_at=now()
             WHERE id=$1`,
            [event.id],
          );
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code ?? "QUEUE_PUBLISH_FAILED";
          await this.database.query(
            `UPDATE outbox_events
             SET status='failed',available_at=now()+interval '30 seconds',last_error=$2
             WHERE id=$1`,
            [event.id, code],
          );
          this.logger.error(`Could not publish outbox event ${event.id}: ${code}`);
        }
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "OUTBOX_PUBLISH_FAILED";
      this.logger.error(`Outbox polling failed: ${code}`);
    } finally {
      this.running = false;
    }
  }
}
