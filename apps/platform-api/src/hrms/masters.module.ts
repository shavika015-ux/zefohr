import { Module } from "@nestjs/common";
import { MastersController } from "./masters.controller.js";
import { MastersService } from "./masters.service.js";
import { EmployeeDocumentStorage } from "./core/employee-document-storage.js";
import { ApprovalWorkflowMasterController, ReferenceMastersController } from "./reference-masters.controller.js";
import { ApprovalWorkflowMasterService, ReferenceMastersService } from "./reference-masters.service.js";

@Module({
  controllers:[MastersController,ReferenceMastersController,ApprovalWorkflowMasterController],
  providers:[MastersService,EmployeeDocumentStorage,ReferenceMastersService,ApprovalWorkflowMasterService],
  exports:[MastersService],
})
export class MastersModule {}
