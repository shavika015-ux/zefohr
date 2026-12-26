import { Module } from "@nestjs/common";
import { MastersController } from "./masters.controller.js";
import { MastersService } from "./masters.service.js";
import { EmployeeDocumentStorage } from "./core/employee-document-storage.js";
import { ApprovalWorkflowMasterController, ReferenceMastersController } from "./reference-masters.controller.js";
import { ApprovalWorkflowMasterService, ReferenceMastersService } from "./reference-masters.service.js";
import { CompanySetupController } from "./company-setup.controller.js";
import { CompanySetupOptionsService } from "./company-setup-options.service.js";
import { MinimumWageRatesService } from "./minimum-wage-rates.service.js";

@Module({
  controllers:[CompanySetupController,MastersController,ReferenceMastersController,ApprovalWorkflowMasterController],
  providers:[MastersService,EmployeeDocumentStorage,ReferenceMastersService,ApprovalWorkflowMasterService,CompanySetupOptionsService,MinimumWageRatesService],
  exports:[MastersService],
})
export class MastersModule {}
