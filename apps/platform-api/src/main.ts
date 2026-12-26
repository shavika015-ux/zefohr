import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { AppModule } from "./platform/app.module.js";
import { PlatformLogger } from "./platform/platform-logger.js";
import { OwnerAdminTelemetryService } from "./platform/owner-admin-telemetry.service.js";
import helmet from "@fastify/helmet";

const port = Number(process.env.PLATFORM_API_PORT ?? process.env.PORT ?? 8000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PLATFORM_API_PORT must be a valid TCP port");
}

const app = await NestFactory.create<NestFastifyApplication>(
  AppModule,
  new FastifyAdapter({ bodyLimit: 1_000_000, trustProxy: false }),
  { bufferLogs: true },
);
const fastify = app.getHttpAdapter().getInstance();
const telemetry = app.get(OwnerAdminTelemetryService);
const requestStartedAt = new WeakMap<object, bigint>();
fastify.addHook("onRequest", (request, _reply, done) => {
  requestStartedAt.set(request, process.hrtime.bigint());
  done();
});
fastify.addHook("onResponse", (request, reply, done) => {
  const startedAt = requestStartedAt.get(request);
  if (startedAt !== undefined) {
    telemetry.recordResponse(reply.statusCode, Number(process.hrtime.bigint() - startedAt) / 1_000_000);
    requestStartedAt.delete(request);
  }
  done();
});
const binaryUploadParser = { parseAs: "buffer" as const, bodyLimit: 10 * 1024 * 1024 };
const parseBinaryUpload = (_request: unknown, body: Buffer, done: (error: Error | null, value?: Buffer) => void) =>
  done(null, body);
for (const contentType of [
  "application/octet-stream",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]) {
  fastify.addContentTypeParser(contentType, binaryUploadParser, parseBinaryUpload);
}
await fastify.register(helmet, {
  hsts: process.env.ALLOW_HTTP === "true" ? false : undefined,
});
app.useLogger(app.get(PlatformLogger));
const routePrefix = process.env.PLATFORM_API_ROUTE_PREFIX?.trim().replace(/^\/+|\/+$/g, "");
if (routePrefix && !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(routePrefix)) {
  throw new Error("PLATFORM_API_ROUTE_PREFIX must be a valid URL path prefix.");
}
app.setGlobalPrefix([routePrefix, "api/v1"].filter(Boolean).join("/"));
const defaultOrigins =
  process.env.NODE_ENV === "production"
    ? []
    : ["http://localhost:5000", "http://localhost:5173"];
const allowedOrigins = new Set(
  (process.env.PLATFORM_WEB_ORIGINS ?? defaultOrigins.join(","))
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);
app.enableCors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error("CORS origin is not allowed."), false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "X-Active-Role", "Idempotency-Key", "X-File-Name", "X-File-Media-Type"],
});
app.enableShutdownHooks();
await app.listen(port, "0.0.0.0");
app.get(PlatformLogger).log(`Platform API listening on port ${port}`);
