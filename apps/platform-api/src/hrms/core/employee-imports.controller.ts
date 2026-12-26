import { BadRequestException, Body, Controller, Get, Inject, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "./core.service.js";
import { EmployeeImportsService } from "./employee-imports.service.js";

type ImportRequest=FastifyRequest&{user:CoreUser};
const spreadsheetType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

@Controller("hrms/core/imports/employees")
@RequireModule("hrms_core")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class EmployeeImportsController{
  constructor(@Inject(EmployeeImportsService) private readonly imports:EmployeeImportsService){}

  @Get("fields")
  @RequirePermission("hrms.employees.create")
  @AllowDuringReadOnly()
  fields(@Req() request:ImportRequest){
    return this.imports.metadata(request.user);
  }

  @Get("template")
  @RequirePermission("hrms.employees.create")
  @AllowDuringReadOnly()
  async template(
    @Req() request:ImportRequest,
    @Query("format") format:string="xlsx",
    @Res() reply:FastifyReply,
  ){
    if(format!=="xlsx")throw new BadRequestException("Download the complete employee import as an Excel .xlsx workbook.");
    const file=await this.imports.template(request.user);
    return reply.type(spreadsheetType)
      .header("Content-Disposition",`attachment; filename="${file.name}"`)
      .header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .send(file.bytes);
  }

  @Post("preview")
  @RequirePermission("hrms.employees.create")
  @AllowDuringReadOnly()
  preview(@Req() request:ImportRequest,@Body() body:unknown){
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:"";
    return this.imports.preview(body,fileName,request.user);
  }

  @Post("commit")
  @RequirePermission("hrms.employees.create")
  commit(@Req() request:ImportRequest,@Body() body:unknown){
    const fileName=typeof request.headers["x-file-name"]==="string"?request.headers["x-file-name"]:"";
    const digest=typeof request.headers["x-import-digest"]==="string"?request.headers["x-import-digest"]:undefined;
    return this.imports.commit(body,fileName,digest,request.user,request.ip);
  }
}
