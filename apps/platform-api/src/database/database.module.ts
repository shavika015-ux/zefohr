import { Global, Module } from "@nestjs/common";
import { PlatformDatabase } from "./platform-database.js";
import { TenantDbService } from "./tenant-db.service.js";
import { TenantPoolManager } from "./tenant-pool-manager.js";
import {
  RequireModuleGuard,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../security/authorization.js";
import { SeatService } from "../security/seat.service.js";
import { IdempotencyService } from "./idempotency.js";

@Global()
@Module({
  providers: [
    PlatformDatabase,
    TenantPoolManager,
    TenantDbService,
    RequireModuleGuard,
    RequirePermissionGuard,
    SubscriptionStateGuard,
    SeatService,
    IdempotencyService,
  ],
  exports: [
    PlatformDatabase,
    TenantPoolManager,
    TenantDbService,
    RequireModuleGuard,
    RequirePermissionGuard,
    SubscriptionStateGuard,
    SeatService,
    IdempotencyService,
  ],
})
export class DatabaseModule {}
