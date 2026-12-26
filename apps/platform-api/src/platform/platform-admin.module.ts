import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PlatformAdminController } from "./platform-admin.controller.js";
import { PlatformAdminService } from "./platform-admin.service.js";
import { WebsiteAdminController } from "./website-admin.controller.js";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { OwnerAdminController } from "./owner-admin.controller.js";
import { OwnerAdminReferenceController } from "./owner-admin-reference.controller.js";
import { OwnerAdminReferenceService } from "./owner-admin-reference.service.js";
import { OwnerAdminDashboardService } from "./owner-admin-dashboard.service.js";

@Module({
  imports: [AuthModule],
  controllers: [PlatformAdminController, WebsiteAdminController, OwnerAdminController, OwnerAdminReferenceController],
  providers: [PlatformAdminService, OwnerAdminReferenceService, OwnerAdminDashboardService, WebsiteApiGuard],
})
export class PlatformAdminModule {}
