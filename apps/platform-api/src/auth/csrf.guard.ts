import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { cookieValue } from "./auth.guard.js";

@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const cookie = cookieValue(request.headers.cookie, "ph_csrf");
    const header = request.headers["x-csrf-token"];
    if (typeof header !== "string" || !cookie) {
      throw new ForbiddenException("CSRF validation failed.");
    }
    const a = Buffer.from(cookie);
    const b = Buffer.from(header);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ForbiddenException("CSRF validation failed.");
    }
    return true;
  }
}
