import { Module } from "@nestjs/common";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { CaptchaVerifier } from "./captcha-verifier.js";
import { ConfiguredEmailProvider } from "./email-provider.js";
import { PlansController } from "./plans.controller.js";
import { SignupController } from "./signup.controller.js";
import { SignupService } from "./signup.service.js";
import { SignupMaintenanceJob } from "./signup-maintenance.job.js";

@Module({
  controllers: [SignupController, PlansController],
  providers: [
    SignupService,
    CaptchaVerifier,
    ConfiguredEmailProvider,
    WebsiteApiGuard,
    SignupMaintenanceJob,
  ],
})
export class SignupModule {}
