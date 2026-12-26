import { Module } from "@nestjs/common";
import { LeaveController } from "./leave.controller.js";
import { LeaveRequestService } from "./leave-request.service.js";
import { LeavePolicyController } from "./leave-policy.controller.js";
import { LeavePolicyService } from "./leave-policy.service.js";
import { LeaveWorkflowController } from "./leave-workflow.controller.js";
import { LeaveWorkflowService } from "./leave-workflow.service.js";

@Module({
  controllers: [LeaveController, LeavePolicyController, LeaveWorkflowController],
  providers: [LeaveRequestService, LeavePolicyService, LeaveWorkflowService],
  exports:[LeavePolicyService],
})
export class LeaveModule {}
