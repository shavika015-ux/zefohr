import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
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
import { AuthService, type AuthSession } from "./auth.service.js";
import { AuthGuard, cookieValue } from "./auth.guard.js";
import { CsrfGuard } from "./csrf.guard.js";
import {
  loginSchema,
  mfaDisableSchema,
  mfaEnrollmentVerifySchema,
  mfaLoginSchema,
  mfaRecoveryCodesSchema,
  passwordChangeSchema,
  passwordSetupResendSchema,
  passwordSetupSchema,
} from "./auth.schema.js";

const secureCookie = process.env.NODE_ENV === "production" && process.env.ALLOW_HTTP !== "true";
const cookie = (
  name: string,
  value: string,
  options: { httpOnly?: boolean; path?: string; maxAge?: number } = {},
) =>
  `${name}=${encodeURIComponent(value)}; Path=${options.path ?? "/api/v1"}; SameSite=Lax; Max-Age=${options.maxAge ?? 900}${options.httpOnly ? "; HttpOnly" : ""}${secureCookie ? "; Secure" : ""}`;

const setSessionCookies = (reply: FastifyReply, session: AuthSession) => {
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
      request.headers["user-agent"],
    );
    if ("mfa_required" in session) {
      reply.header("Cache-Control","no-store");
      return session;
    }
    setSessionCookies(reply, session);
    return { user: session.user, csrf_token: session.csrfToken };
  }

  @Post("login/mfa")
  @HttpCode(200)
  async completeMfaLogin(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = mfaLoginSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Enter a valid authenticator or recovery code.");
    const session = await this.auth.completeMfaLogin(parsed.data.challenge_token,parsed.data.code);
    setSessionCookies(reply,session);
    return { user:session.user,csrf_token:session.csrfToken };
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

  @Post("profile/password")
  @HttpCode(200)
  @UseGuards(AuthGuard, CsrfGuard)
  changePassword(
    @Body() body: unknown,
    @Req() request: FastifyRequest & { user?: { id: string; activeRoleCode?: string | null } },
  ) {
    const parsed = passwordChangeSchema.safeParse(body);
    if (!parsed.success || !request.user?.id) throw new BadRequestException("Review the password details and try again.");
    if (request.user.activeRoleCode !== "super_admin") throw new ForbiddenException("Account security is available only to the Super Admin role.");
    return this.auth.changePassword(request.user.id,parsed.data.current_password,parsed.data.new_password,request.ip);
  }

  @Post("profile/mfa/enroll")
  @HttpCode(200)
  @UseGuards(AuthGuard, CsrfGuard)
  startMfaEnrollment(
    @Body() body: unknown,
    @Req() request: FastifyRequest & { user?: { id: string; activeRoleCode?: string | null } },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = passwordChangeSchema.pick({ current_password: true }).safeParse(body);
    if (!parsed.success || !request.user?.id) throw new BadRequestException("Enter your current password.");
    if (request.user.activeRoleCode !== "super_admin") throw new ForbiddenException("Account security is available only to the Super Admin role.");
    reply.header("Cache-Control","no-store");
    return this.auth.startMfaEnrollment(request.user.id,parsed.data.current_password);
  }

  @Post("profile/mfa/verify")
  @HttpCode(200)
  @UseGuards(AuthGuard, CsrfGuard)
  verifyMfaEnrollment(
    @Body() body: unknown,
    @Req() request: FastifyRequest & { user?: { id: string; activeRoleCode?: string | null } },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = mfaEnrollmentVerifySchema.safeParse(body);
    if (!parsed.success || !request.user?.id) throw new BadRequestException("Enter the six-digit authenticator code.");
    if (request.user.activeRoleCode !== "super_admin") throw new ForbiddenException("Account security is available only to the Super Admin role.");
    reply.header("Cache-Control","no-store");
    return this.auth.verifyMfaEnrollment(request.user.id,parsed.data.code,request.ip);
  }

  @Post("profile/mfa/recovery-codes")
  @HttpCode(200)
  @UseGuards(AuthGuard, CsrfGuard)
  regenerateMfaRecoveryCodes(
    @Body() body: unknown,
    @Req() request: FastifyRequest & { user?: { id: string; activeRoleCode?: string | null } },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const parsed = mfaRecoveryCodesSchema.safeParse(body);
    if (!parsed.success || !request.user?.id) throw new BadRequestException("Review the password and verification code.");
    if (request.user.activeRoleCode !== "super_admin") throw new ForbiddenException("Account security is available only to the Super Admin role.");
    reply.header("Cache-Control","no-store");
    return this.auth.regenerateMfaRecoveryCodes(
      request.user.id,parsed.data.current_password,parsed.data.code,request.ip,
    );
  }

  @Post("profile/mfa/disable")
  @HttpCode(200)
  @UseGuards(AuthGuard, CsrfGuard)
  disableMfa(
    @Body() body: unknown,
    @Req() request: FastifyRequest & { user?: { id: string; activeRoleCode?: string | null } },
  ) {
    const parsed = mfaDisableSchema.safeParse(body);
    if (!parsed.success || !request.user?.id) throw new BadRequestException("Review the authenticator details and try again.");
    if (request.user.activeRoleCode !== "super_admin") throw new ForbiddenException("Account security is available only to the Super Admin role.");
    return this.auth.disableMfa(request.user.id,parsed.data.current_password,parsed.data.code,request.ip);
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
