import { Module } from "@nestjs/common";
import { CoreController } from "./core.controller.js";
import { CoreService } from "./core.service.js";
import { EmployeeDocumentStorage } from "./employee-document-storage.js";
import { DepartmentExtensionsService } from "./department-extensions.service.js";
import { DesignationExtensionsService } from "./designation-extensions.service.js";
import { LocationExtensionsService } from "./location-extensions.service.js";
import { ReportingRelationshipsService } from "./reporting-relationships.service.js";
import { EmployeeDetailSectionsService } from "./employee-detail-sections.service.js";
import { EmployeeLoginProvisioningService } from "./employee-login-provisioning.service.js";
import { SeatService } from "../../security/seat.service.js";
import { NotificationsController } from "./notifications.controller.js";
import { NotificationsService } from "./notifications.service.js";
import { CoreImportsService } from "./core-imports.service.js";
import { CompanySetupImportService } from "./company-setup-import.service.js";
import { MastersModule } from "../masters.module.js";

import { AdminDashboardService } from "./admin-dashboard.service.js";

@Module({
  imports:[MastersModule],
  controllers:[CoreController,NotificationsController],
  providers:[CoreService,EmployeeDocumentStorage,DepartmentExtensionsService,DesignationExtensionsService,LocationExtensionsService,ReportingRelationshipsService,EmployeeDetailSectionsService,EmployeeLoginProvisioningService,SeatService,NotificationsService,CoreImportsService,CompanySetupImportService,AdminDashboardService],
  exports:[CoreService,EmployeeDetailSectionsService,EmployeeDocumentStorage],
})
export class CoreModule {}
