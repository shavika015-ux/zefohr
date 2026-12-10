import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Inject,
  Post,
  UseGuards,
} from "@nestjs/common";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { CaptchaVerifier } from "./captcha-verifier.js";
import { SignupService } from "./signup.service.js";
import {
  resendOtpSchema,
  signupStartSchema,
  verifyOtpSchema,
} from "./signup.schema.js";

@Controller("public/signup")
@UseGuards(WebsiteApiGuard)
export class SignupController {
  constructor(
    @Inject(SignupService) private readonly signup: SignupService,
    @Inject(CaptchaVerifier) private readonly captcha: CaptchaVerifier,
  ) {}

  @Post("start")
  async start(
    @Body() body: unknown,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-website-client-ip") ip: string | undefined,
  ) {
    const parsed = signupStartSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
      );
    }
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw new BadRequestException("A valid Idempotency-Key header is required.");
    }
    const visitorIp = ip ?? "unknown";
    const verified = await this.captcha.verify(parsed.data.captcha_token, visitorIp);
    if (!verified) throw new BadRequestException("Signup verification failed.");
    const { body: response } = await this.signup.start(
      parsed.data,
      idempotencyKey,
      visitorIp,
    );
    return response;
  }

  @Post("verify-otp")
  verifyOtp(
    @Body() body: unknown,
    @Headers("x-website-client-ip") ip: string | undefined,
  ) {
    const parsed = verifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Enter the signup request ID and six-digit code.");
    }
    return this.signup.verifyOtp(
      parsed.data.signup_request_id,
      parsed.data.code,
      ip ?? "unknown",
    );
  }

  @Post("resend-otp")
  resendOtp(
    @Body() body: unknown,
    @Headers("x-website-client-ip") ip: string | undefined,
  ) {
    const parsed = resendOtpSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Enter a valid signup request ID.");
    }
    return this.signup.resendOtp(parsed.data.signup_request_id, ip ?? "unknown");
  }

  @Post("status")
  status(
    @Headers("authorization") authorization: string | undefined,
  ) {
    const match = authorization?.match(/^Bearer ([A-Za-z0-9_.-]{20,4096})$/);
    if (!match) throw new BadRequestException("A valid signup session is required.");
    return this.signup.status(match[1]);
  }

  @Post("tenant/resolve")
  resolveTenant(@Body() body: unknown) {
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      typeof (body as Record<string, unknown>).host !== "string"
    ) {
      throw new BadRequestException("A valid workspace host is required.");
    }
    return this.signup.resolveTenantHost((body as { host: string }).host);
  }
}
