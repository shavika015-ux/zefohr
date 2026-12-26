import { Module } from "@nestjs/common";
import { AttendanceController } from "./attendance.controller.js";
import { AttendanceService } from "./attendance.service.js";
import { AttendanceImportService } from "./attendance-import.service.js";
import { WorkScheduleController } from "./work-schedule.controller.js";
import { WorkScheduleService } from "./work-schedule.service.js";
import { AttendanceReviewController } from "./attendance-review.controller.js";
import { AttendanceReviewService } from "./attendance-review.service.js";
import { AttendanceProcessingController } from "./attendance-processing.controller.js";
import { AttendanceProcessingService } from "./attendance-processing.service.js";
import { AttendancePoliciesController } from "./attendance-policies.controller.js";
import { AttendancePoliciesService } from "./attendance-policies.service.js";

@Module({
  controllers: [AttendanceController, WorkScheduleController, AttendanceReviewController, AttendanceProcessingController, AttendancePoliciesController],
  providers: [AttendanceService, AttendanceImportService, WorkScheduleService, AttendanceReviewService, AttendanceProcessingService, AttendancePoliciesService],
  exports:[WorkScheduleService],
})
export class AttendanceModule {}
