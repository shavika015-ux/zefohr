import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthGuard } from "../auth/auth.guard.js";
import { AllowDuringReadOnly, RequireModule, RequireModuleGuard, RequirePermission, RequirePermissionGuard, SubscriptionStateGuard } from "../security/authorization.js";
import type { CoreUser } from "./core/core.service.js";
import { MastersService } from "./masters.service.js";
type MasterRequest=FastifyRequest&{user:CoreUser};
const header=(request:MasterRequest,key:string)=>typeof request.headers[key]==="string"?request.headers[key] as string:undefined;

@Controller("hrms/masters")
@RequireModule("hrms_core")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class MastersController {
  constructor(@Inject(MastersService) private readonly service:MastersService){}
  @Get(":master/meta")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  meta(@Req() request:MasterRequest,@Param("master") master:string){return this.service.meta(request.user,master);}

  @Get(":master")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  list(@Req() request:MasterRequest,@Param("master") master:string,@Query() query:unknown){return this.service.list(request.user,master,query);}

  @Post(":master")
  @RequirePermission("hrms.masters.create")
  create(@Req() request:MasterRequest,@Param("master") master:string,@Body() body:unknown){return this.service.create(request.user,master,body);}

  @Post(":master/seed-drafts")
  @RequirePermission("hrms.masters.create")
  seed(@Req() request:MasterRequest,@Param("master") master:string){return this.service.seedDrafts(request.user,master);}

  @Post(":master/seed-catalogue")
  @RequirePermission("hrms.masters.create")
  seedCatalogue(@Req() request:MasterRequest,@Param("master") master:string,@Body() body:unknown){
    return this.service.seedCatalogue(request.user,master,body);
  }
  @Post(":master/import/preview")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  preview(@Req() request:MasterRequest,@Param("master") master:string,@Body() body:unknown,@Query("company_id") companyId?:string){
    return this.service.importFile(request.user,master,body,header(request,"x-file-name"),false,companyId);
  }
  @Post(":master/import/commit")
  @RequirePermission("hrms.masters.import")
  commit(@Req() request:MasterRequest,@Param("master") master:string,@Body() body:unknown,@Query("company_id") companyId?:string){
    return this.service.importFile(request.user,master,body,header(request,"x-file-name"),true,companyId);
  }
  @Get(":master/template")
  @RequirePermission("hrms.masters.import")
  @AllowDuringReadOnly()
  template(@Req() request:MasterRequest,@Param("master") master:string,@Query() query:Record<string,unknown>,@Res() reply:FastifyReply){
    return this.download(request,master,"template",query,reply);
  }
  @Get(":master/export")
  @RequirePermission("hrms.masters.export")
  @AllowDuringReadOnly()
  export(@Req() request:MasterRequest,@Param("master") master:string,@Query() query:Record<string,unknown>,@Res() reply:FastifyReply){
    return this.download(request,master,"export",query,reply);
  }
  private async download(request:MasterRequest,master:string,kind:"template"|"export",query:Record<string,unknown>,reply:FastifyReply){
    const {format="csv",...filters}=query;
    if(format!=="csv"&&format!=="xlsx")throw new BadRequestException("Choose CSV or XLSX.");
    const file=await this.service.file(request.user,master,kind,format,filters);
    return reply.type(format==="csv"?"text/csv; charset=utf-8":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition",`attachment; filename="${file.name}"`).header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff").send(file.bytes);
  }
  @Get(":master/:id")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  get(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string){return this.service.get(request.user,master,id);}

  @Patch(":master/:id")
  @RequirePermission("hrms.masters.edit")
  update(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){return this.service.update(request.user,master,id,body);}

  @Post(":master/:id/clone")
  @RequirePermission("hrms.masters.create")
  clone(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){return this.service.clone(request.user,master,id,body);}

  @Get(":master/:id/dependencies")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  dependencies(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string){return this.service.dependencies(request.user,master,id);}

  @Post(":master/:id/deactivate")
  @RequirePermission("hrms.masters.deactivate")
  deactivate(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string){return this.service.deactivate(request.user,master,id);}

  @Get(":master/:id/audit")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  audit(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string){return this.service.auditHistory(request.user,master,id);}

  @Post(":master/:id/logo")
  @RequirePermission("hrms.masters.edit")
  upload(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string,@Body() body:unknown){
    return this.service.uploadLogo(request.user,master,id,body,header(request,"x-file-name"),header(request,"x-file-media-type"));
  }
  @Get(":master/:id/logo")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  async logo(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string,@Res() reply:FastifyReply){
    const bytes=await this.service.logo(request.user,master,id);
    return reply.type("image/png").header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff")
      .header("Content-Security-Policy","default-src 'none'; sandbox").send(bytes);
  }
  @Get("workspace-logo")
  @AllowDuringReadOnly()
  async workspaceLogo(@Req() request:MasterRequest,@Res() reply:FastifyReply){
    const bytes=await this.service.workspaceLogo(request.user);
    if(!bytes)return reply.code(404).header("Cache-Control","private, no-store").send();
    return reply.type("image/png").header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff")
      .header("Content-Security-Policy","default-src 'none'; sandbox").send(bytes);
  }
  @Delete(":master/:id/logo")
  @RequirePermission("hrms.masters.edit")
  removeLogo(@Req() request:MasterRequest,@Param("master") master:string,@Param("id",ParseUUIDPipe) id:string){return this.service.removeLogo(request.user,master,id);}
}
