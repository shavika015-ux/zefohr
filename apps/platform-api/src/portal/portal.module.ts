import { Module } from "@nestjs/common";
import { PortalController } from "./portal.controller.js";
import { PortalService } from "./portal.service.js";
import { AuthGuard } from "../auth/auth.guard.js";

@Module({
  controllers: [PortalController],
  providers: [PortalService, AuthGuard],
})
export class PortalModule {}
