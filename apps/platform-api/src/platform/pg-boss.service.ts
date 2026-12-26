import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import PgBoss from "pg-boss";
import { getPlatformDatabaseUrl } from "../database/runtime-connections.js";

@Injectable()
export class PgBossService implements OnModuleInit, OnApplicationShutdown {
  private boss?: PgBoss;

  async onModuleInit() {
    const connectionString = getPlatformDatabaseUrl();
    if (!connectionString) return;
    this.boss = new PgBoss({
      connectionString,
      application_name: "zefohr-platform-api",
      max: 4,
      migrate: false,
    });
    this.boss.on("error", (error) => {
      console.error(JSON.stringify({
        time: new Date().toISOString(),
        level: "error",
        service: "platform-api",
        message: "Queue service error",
        code: (error as NodeJS.ErrnoException).code ?? "QUEUE_ERROR",
      }));
    });
    await this.boss.start();
    await this.boss.createQueue("platform_events");
  }

  async publish(eventId: string, eventType: string, payload: object) {
    if (!this.boss) {
      throw new ServiceUnavailableException("The platform job queue is not configured.");
    }
    return this.boss.send(
      "platform_events",
      { eventId, eventType, payload },
      { singletonKey: eventId, retryLimit: 5, retryDelay: 30, retryBackoff: true },
    );
  }

  async onApplicationShutdown() {
    await this.boss?.stop({ graceful: true, timeout: 10_000 });
  }
}
