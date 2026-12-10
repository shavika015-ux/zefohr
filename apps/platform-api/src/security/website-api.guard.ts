import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";

@Injectable()
export class WebsiteApiGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const credentials = [
      [process.env.WEBSITE_API_KEY, process.env.WEBSITE_API_HMAC_SECRET],
      [process.env.WEBSITE_API_KEY_PREVIOUS, process.env.WEBSITE_API_HMAC_SECRET_PREVIOUS],
    ].filter((pair): pair is [string, string] => Boolean(pair[0] && pair[1]));

    if (
      process.env.NODE_ENV !== "production" &&
      process.env.ALLOW_UNSIGNED_LOCAL_BFF === "true"
    ) {
      return true;
    }
    if (!credentials.length) {
      throw new UnauthorizedException("Website service authentication is not configured.");
    }

    const suppliedKey = request.headers["x-website-api-key"];
    const timestamp = request.headers["x-website-timestamp"];
    const clientIp = request.headers["x-website-client-ip"];
    const idempotencyKey = request.headers["idempotency-key"];
    const authorization = request.headers.authorization;
    const signature = request.headers["x-website-signature"];
    if (
      typeof suppliedKey !== "string" ||
      typeof timestamp !== "string" ||
      typeof clientIp !== "string" ||
      typeof signature !== "string" ||
      !/^\d{10,13}$/.test(timestamp)
    ) {
      throw new UnauthorizedException("Invalid website service authentication.");
    }
    const allowedIps = (process.env.WEBSITE_API_ALLOWED_IPS ?? "")
      .split(",")
      .map((ip) => ip.trim())
      .filter(Boolean);
    if (allowedIps.length && !allowedIps.includes(request.ip)) {
      throw new UnauthorizedException("Website service network is not allowed.");
    }

    const timestampMs = timestamp.length === 10 ? Number(timestamp) * 1000 : Number(timestamp);
    if (Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000) {
      throw new UnauthorizedException("Website service request has expired.");
    }

    const providedSignature = Buffer.from(signature, "hex");
    const valid = credentials.some(([apiKey, hmacSecret]) => {
      const keyHash = createHmac("sha256", hmacSecret).update(suppliedKey).digest();
      const expectedKeyHash = createHmac("sha256", hmacSecret).update(apiKey).digest();
      const actualSignature = createHmac("sha256", hmacSecret)
        .update(timestamp)
        .update(".")
        .update(request.method)
        .update(".")
        .update(request.url)
        .update(".")
        .update(clientIp)
        .update(".")
        .update(typeof idempotencyKey === "string" ? idempotencyKey : "")
        .update(".")
        .update(typeof authorization === "string" ? authorization : "")
        .update(".")
        .update(JSON.stringify(request.body ?? {}))
        .digest();
      return (
        timingSafeEqual(keyHash, expectedKeyHash) &&
        providedSignature.length === actualSignature.length &&
        timingSafeEqual(providedSignature, actualSignature)
      );
    });
    if (!valid) {
      throw new UnauthorizedException("Invalid website service authentication.");
    }
    return true;
  }
}
