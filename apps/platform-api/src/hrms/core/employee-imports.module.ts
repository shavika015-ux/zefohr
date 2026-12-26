import { Module } from "@nestjs/common";
import { AttendanceModule } from "../attendance/attendance.module.js";
import { LeaveModule } from "../leave/leave.module.js";
import { PayrollModule } from "../payroll/payroll.module.js";
import { TenantUsersModule } from "../tenant-users.module.js";
import { CoreModule } from "./core.module.js";
import { EmployeeImportsController } from "./employee-imports.controller.js";
import { EmployeeImportsService } from "./employee-imports.service.js";

@Module({
  imports:[CoreModule,AttendanceModule,LeaveModule,PayrollModule,TenantUsersModule],
  controllers:[EmployeeImportsController],
  providers:[EmployeeImportsService],
})
export class EmployeeImportsModule{}
