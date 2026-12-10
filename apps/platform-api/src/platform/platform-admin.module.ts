import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PlatformAdminController } from "./platform-admin.controller.js";
import { PlatformAdminService } from "./platform-admin.service.js";
import { WebsiteAdminController } from "./website-admin.controller.js";
import { WebsiteApiGuard } from "../security/website-api.guard.js";

@Module({
  imports: [AuthModule],
  controllers: [PlatformAdminController, WebsiteAdminController],
  providers: [PlatformAdminService, WebsiteApiGuard],
})
export class PlatformAdminModule {}
