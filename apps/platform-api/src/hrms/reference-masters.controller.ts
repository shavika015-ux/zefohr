import { BadRequestException, Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../auth/auth.guard.js";
import { AllowDuringReadOnly, RequireModule, RequireModuleGuard, RequirePermission, RequirePermissionGuard, SubscriptionStateGuard } from "../security/authorization.js";
import type { CoreUser } from "./core/core.service.js";
import { ApprovalWorkflowMasterService, ReferenceMastersService } from "./reference-masters.service.js";
import { approvalWorkflowInputSchema, referenceMasterKinds, referenceMasterRecordSchema } from "./reference-masters.schema.js";

type Request=FastifyRequest&{user:CoreUser};
const invalid=()=>new BadRequestException("Review the master record and try again.");

@Controller("hrms/reference-masters")
@RequireModule("hrms_core")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class ReferenceMastersController {
  constructor(@Inject(ReferenceMastersService) private readonly service:ReferenceMastersService){}

  @Post("location_codes/seed-defaults")
  @RequirePermission("hrms.masters.create")
  seedLocationCodes(@Req() request:Request){
    return this.service.seedLocationCodes(request.user);
  }

  @Post("geography/seed-india-defaults")
  @RequirePermission("hrms.masters.create")
  seedIndiaGeography(@Req() request:Request){
    return this.service.seedIndiaGeography(request.user);
  }

  @Get(":kind")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  list(@Req() request:Request,@Param("kind") kind:string,@Query() query:unknown){
    if(!(referenceMasterKinds as readonly string[]).includes(kind))throw invalid();
    return this.service.list(request.user,kind,query);
  }

  @Post(":kind")
  @RequirePermission("hrms.masters.create")
  create(@Req() request:Request,@Param("kind") kind:string,@Body() body:unknown){
    const parsed=referenceMasterRecordSchema.safeParse({kind,...(body as object)});
    if(!parsed.success)throw invalid();
    return this.service.create(request.user,kind,parsed.data);
  }

  @Patch(":kind/:id")
  @RequirePermission("hrms.masters.edit")
  update(@Req() request:Request,@Param("kind") kind:string,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=referenceMasterRecordSchema.safeParse({kind,...(body as object)});
    if(!parsed.success)throw invalid();
    return this.service.update(request.user,kind,id,parsed.data);
  }

  @Post(":kind/:id/deactivate")
  @RequirePermission("hrms.masters.deactivate")
  deactivate(@Req() request:Request,@Param("kind") kind:string,@Param("id",ParseUUIDPipe) id:string){
    if(!(referenceMasterKinds as readonly string[]).includes(kind))throw invalid();
    return this.service.deactivate(request.user,kind,id);
  }
}

@Controller("hrms/approval-workflows")
@RequireModule("hrms_core")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class ApprovalWorkflowMasterController {
  constructor(@Inject(ApprovalWorkflowMasterService) private readonly service:ApprovalWorkflowMasterService){}

  @Get()
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  list(@Req() request:Request){return this.service.list(request.user);}

  @Post()
  @RequirePermission("hrms.masters.create")
  create(@Req() request:Request,@Body() body:unknown){
    const parsed=approvalWorkflowInputSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.service.create(request.user,parsed.data,request.ip);
  }

  @Patch(":id")
  @RequirePermission("hrms.masters.edit")
  update(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    const parsed=approvalWorkflowInputSchema.safeParse(body);if(!parsed.success)throw invalid();
    return this.service.update(request.user,id,parsed.data);
  }

  @Post(":id/deactivate")
  @RequirePermission("hrms.masters.deactivate")
  deactivate(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){return this.service.deactivate(request.user,id);}

  @Get(":id/audit")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  audit(@Req() request:Request,@Param("id",ParseUUIDPipe) id:string){return this.service.history(request.user,id);}
}
