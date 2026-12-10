import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
} from "@nestjs/common";
import { PlatformDatabase } from "../database/platform-database.js";

@Controller()
export class HealthController {
  constructor(@Inject(PlatformDatabase) private readonly database: PlatformDatabase) {}

  @Get("/healthz")
  liveness() {
    return { status: "ok", service: "platform-api" };
  }

  @Get("/readyz")
  async readiness() {
    const ready = await this.database.checkReady();
    if (!ready) {
      throw new HttpException(
        {
          status: "not_ready",
          reason: this.database.isConfigured
            ? "database_unavailable"
            : "platform_database_not_configured",
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { status: "ready", database: "connected" };
  }
}
