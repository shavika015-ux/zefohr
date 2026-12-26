import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { TenantUsersController } from "./tenant-users.controller.js";
import { TenantUsersService } from "./tenant-users.service.js";

@Module({
  imports: [AuthModule],
  controllers: [TenantUsersController],
  providers: [TenantUsersService],
  exports:[TenantUsersService],
})
export class TenantUsersModule {}
