import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { AuthGuard } from "./auth.guard.js";
import { CsrfGuard } from "./csrf.guard.js";
import { ConfiguredEmailProvider } from "../signup/email-provider.js";
import { ProfileController } from "./profile.controller.js";
import { ProfileService } from "./profile.service.js";
import { EmployeeDocumentStorage } from "../hrms/core/employee-document-storage.js";

@Module({
  controllers: [AuthController,ProfileController],
  providers: [AuthService, AuthGuard, CsrfGuard, ConfiguredEmailProvider,ProfileService,EmployeeDocumentStorage],
  exports: [AuthService, AuthGuard, CsrfGuard],
})
export class AuthModule {}
