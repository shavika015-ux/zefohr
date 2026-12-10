import { Module } from "@nestjs/common";
import { CheckoutController } from "./checkout.controller.js";
import { CheckoutService } from "./checkout.service.js";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { ConfiguredEmailProvider } from "../signup/email-provider.js";

@Module({
  controllers: [CheckoutController],
  providers: [CheckoutService, WebsiteApiGuard, ConfiguredEmailProvider],
})
export class CheckoutModule {}
