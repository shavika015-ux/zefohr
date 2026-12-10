import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { AuthGuard } from "./auth.guard.js";
import { CsrfGuard } from "./csrf.guard.js";
import { ConfiguredEmailProvider } from "../signup/email-provider.js";

@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, CsrfGuard, ConfiguredEmailProvider],
  exports: [AuthService, AuthGuard, CsrfGuard],
})
export class AuthModule {}
