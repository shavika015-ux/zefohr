import { Module } from "@nestjs/common";
import { EmployeeWorkspaceController } from "./employee-workspace.controller.js";
import { EmployeeWorkspaceService } from "./employee-workspace.service.js";
import { ProfileChangesController } from "./profile-changes.controller.js";
import { ProfileChangesService } from "./profile-changes.service.js";

@Module({
  controllers: [EmployeeWorkspaceController, ProfileChangesController],
  providers: [EmployeeWorkspaceService, ProfileChangesService],
})
export class EmployeeWorkspaceModule {}
