import { Module } from "@nestjs/common";
import { PayrollController } from "./payroll.controller.js";
import { PayrollService } from "./payroll.service.js";
import { PayrollSetupController } from "./payroll-setup.controller.js";
import { PayrollSetupService } from "./payroll-setup.service.js";
import { PayrollConfigurationController } from "./payroll-configuration.controller.js";
import { PayrollConfigurationService } from "./payroll-configuration.service.js";
import { SalaryStructuresService } from "./salary-structures.service.js";
import { StatutoryContributionsService } from "./statutory-contributions.service.js";
import { ReferenceMastersService } from "../reference-masters.service.js";
import { CoreModule } from "../core/core.module.js";
import { TaxDeclarationsService } from "./tax-declarations.service.js";

@Module({
  imports: [CoreModule],
  controllers: [PayrollController,PayrollSetupController,PayrollConfigurationController],
  providers: [PayrollService,PayrollSetupService,PayrollConfigurationService,SalaryStructuresService,StatutoryContributionsService,ReferenceMastersService,TaxDeclarationsService],
  exports:[SalaryStructuresService],
})
export class PayrollModule {}
