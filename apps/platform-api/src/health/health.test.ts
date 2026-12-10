import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { ContextIdFactory, NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { AppModule } from "../platform/app.module.js";
import { CoreModule } from "../hrms/core/core.module.js";
import { DepartmentExtensionsService } from "../hrms/core/department-extensions.service.js";
import { DesignationExtensionsService } from "../hrms/core/designation-extensions.service.js";
import { LocationExtensionsService } from "../hrms/core/location-extensions.service.js";
import { ReportingRelationshipsService } from "../hrms/core/reporting-relationships.service.js";

test("Nest runtime resolves dependencies and fails closed before platform configuration", async () => {
  process.env.PARENT_DATABASE_URL = "";
  process.env.NODE_ENV = "test";
  process.env.ALLOW_UNSIGNED_LOCAL_BFF = "false";
  process.env.WEBSITE_API_KEY = "";
  process.env.WEBSITE_API_HMAC_SECRET = "";
  process.env.WEBSITE_API_KEY_PREVIOUS = "";
  process.env.WEBSITE_API_HMAC_SECRET_PREVIOUS = "";
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule, new FastifyAdapter(), { logger: false },
  );
  app.setGlobalPrefix("api/v1");
  try {
    await app.init();
    const contextId = ContextIdFactory.create();
    const coreModule = app.select(CoreModule);
    coreModule.registerRequestByContextId({ user: { tenantId: "00000000-0000-4000-8000-000000000000" } }, contextId);
    for (const Service of [
      DepartmentExtensionsService,
      DesignationExtensionsService,
      LocationExtensionsService,
      ReportingRelationshipsService,
    ]) {
      const service = await coreModule.resolve(Service, contextId);
      assert.equal(
        typeof (service as unknown as { db?: { withTenantTransaction?: unknown } }).db?.withTenantTransaction,
        "function",
        `${Service.name} should receive the request-scoped tenant database`,
      );
    }
    const locationService = await coreModule.resolve(LocationExtensionsService, contextId);
    assert.equal(
      typeof (locationService as unknown as { parentDb?: { query?: unknown } }).parentDb?.query,
      "function",
      "LocationExtensionsService should receive the platform database",
    );
    const server = app.getHttpAdapter().getInstance();
    await server.ready();
    const live = await server.inject({ method: "GET", url: "/api/v1/healthz" });
    assert.equal(live.statusCode, 200);
    const ready = await server.inject({ method: "GET", url: "/api/v1/readyz" });
    assert.equal(ready.statusCode, 503);
    assert.equal(ready.json().reason, "platform_database_not_configured");
    const portal = await server.inject({ method: "GET", url: "/api/v1/portal/payments" });
    assert.equal(portal.statusCode, 401);
    const plans = await server.inject({ method: "GET", url: "/api/v1/public/plans" });
    assert.equal(plans.statusCode, 401);
    const refresh = await server.inject({ method: "POST", url: "/api/v1/auth/refresh" });
    assert.equal(refresh.statusCode, 403);
    const csrf = await server.inject({ method: "GET", url: "/api/v1/auth/csrf" });
    assert.equal(csrf.statusCode, 401);
  } finally {
    await app.close();
  }
});
