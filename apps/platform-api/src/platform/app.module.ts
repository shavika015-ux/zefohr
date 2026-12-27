import { Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { ScheduleModule } from "@nestjs/schedule";
import { DatabaseModule } from "../database/database.module.js";
import { HealthController } from "../health/health.controller.js";
import { SignupModule } from "../signup/signup.module.js";
import { CheckoutModule } from "../payments/checkout.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { PortalModule } from "../portal/portal.module.js";
import { CoreModule } from "../hrms/core/core.module.js";
import { EmployeeImportsModule } from "../hrms/core/employee-imports.module.js";
import { AttendanceModule } from "../hrms/attendance/attendance.module.js";
import { LeaveModule } from "../hrms/leave/leave.module.js";
import { PayrollModule } from "../hrms/payroll/payroll.module.js";
import { TenantUsersModule } from "../hrms/tenant-users.module.js";
import { MastersModule } from "../hrms/masters.module.js";
import { RecruitmentModule } from "../hrms/recruitment.module.js";
import { EmployeeWorkspaceModule } from "../hrms/employee-workspace.module.js";
import { PgBossService } from "./pg-boss.service.js";
import { OutboxPublisherJob } from "./outbox-publisher.job.js";
import { PlatformLogger } from "./platform-logger.js";
import { PlatformAdminModule } from "./platform-admin.module.js";
import { OwnerAdminTelemetryService } from "./owner-admin-telemetry.service.js";

@Module({
  imports: [
    DatabaseModule,
    EventEmitterModule.forRoot({ wildcard: false, delimiter: "." }),
    ScheduleModule.forRoot(),
    SignupModule,
    CheckoutModule,
    AuthModule,
    PortalModule,
    CoreModule,
    EmployeeImportsModule,
    AttendanceModule,
    LeaveModule,
    PayrollModule,
    TenantUsersModule,
    MastersModule,
    RecruitmentModule,
    EmployeeWorkspaceModule,
    PlatformAdminModule,
  ],
  controllers: [HealthController],
  providers: [PlatformLogger, PgBossService, OutboxPublisherJob, OwnerAdminTelemetryService],
})
export class AppModule {}
