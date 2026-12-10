import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  UnauthorizedException,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthService } from "./auth.service.js";
import { AuthGuard, cookieValue } from "./auth.guard.js";
import { CsrfGuard } from "./csrf.guard.js";
import {
  loginSchema,
  passwordSetupResendSchema,
  passwordSetupSchema,
} from "./auth.schema.js";

const secureCookie = process.env.NODE_ENV === "production";
const cookie = (
  name: string,
  value: string,
  options: { httpOnly?: boolean; path?: string; maxAge?: number } = {},
) =>
  `${name}=${encodeURIComponent(value)}; Path=${options.path ?? "/api/v1"}; SameSite=Lax; Max-Age=${options.maxAge ?? 900}${options.httpOnly ? "; HttpOnly" : ""}${secureCookie ? "; Secure" : ""}`;

const setSessionCookies = (reply: FastifyReply, session: Awaited<ReturnType<AuthService["login"]>>) => {
  reply.header("Set-Cookie", [
    cookie("ph_access", session.accessToken, { httpOnly: true, path: "/api/v1", maxAge: 900 }),
    cookie("ph_refresh", session.refreshToken, { httpOnly: true, path: "/api/v1/auth", maxAge: 7 * 24 * 60 * 60 }),
    cookie("ph_csrf", session.csrfToken, { path: "/api/v1", maxAge: 7 * 24 * 60 * 60 }),
  ]);
  reply.header("Cache-Control", "no-store");
};

@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post("login")
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Enter an email address or employee ID and password.");
    }
    const session = await this.auth.login(
      parsed.data.identifier ?? parsed.data.email!,
      parsed.data.password,
      request.ip,
    );
    setSessionCookies(reply, session);
    return { user: session.user, csrf_token: session.csrfToken };
  }

  @Post("password/setup")
  @HttpCode(200)
  async passwordSetup(@Body() body: unknown, @Req() request: FastifyRequest) {
    const parsed = passwordSetupSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Password setup details are invalid.");
    }
    return this.auth.completePasswordSetup(
      parsed.data.token,
      parsed.data.password,
      request.ip,
    );
  }

  @Post("password/setup/resend")
  @HttpCode(200)
  async resendPasswordSetup(@Body() body: unknown, @Req() request: FastifyRequest) {
    const parsed = passwordSetupResendSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Enter a valid email address.");
    }
    return this.auth.resendPasswordSetup(parsed.data.email, request.ip);
  }

  @Post("refresh")
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const token = cookieValue(request.headers.cookie, "ph_refresh");
    if (!token) throw new BadRequestException("Session expired. Sign in again.");
    const session = await this.auth.rotateRefreshToken(token);
    setSessionCookies(reply, session);
    return { user: session.user, csrf_token: session.csrfToken };
  }

  @Post("logout")
  @HttpCode(200)
  @UseGuards(AuthGuard, CsrfGuard)
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.auth.logout(cookieValue(request.headers.cookie, "ph_refresh"));
    reply.header("Set-Cookie", [
      cookie("ph_access", "", { httpOnly: true, path: "/api/v1", maxAge: 0 }),
      cookie("ph_refresh", "", { httpOnly: true, path: "/api/v1/auth", maxAge: 0 }),
      cookie("ph_csrf", "", { path: "/api/v1", maxAge: 0 }),
    ]);
    reply.header("Cache-Control", "no-store");
    return { success: true };
  }

  @Get("me")
  @UseGuards(AuthGuard)
  me(
    @Req() request: FastifyRequest & { user?: Record<string, unknown> },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "private, no-store");
    return { user: request.user, csrf_token: cookieValue(request.headers.cookie, "ph_csrf") };
  }

  @Get("csrf")
  csrf(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const value = cookieValue(request.headers.cookie, "ph_csrf");
    if (!value || !cookieValue(request.headers.cookie, "ph_refresh")) {
      throw new UnauthorizedException("Session expired. Sign in again.");
    }
    reply.header("Cache-Control", "private, no-store");
    return { csrf_token: value };
  }
}
