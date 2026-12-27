import {
  BadRequestException, Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put,
  Query, Req, UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  RequireModule, RequireModuleGuard, RequirePermission, RequirePermissionGuard, SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "../core/core.service.js";
import {
  payrollConfigurationMasterSchema, payrollConfigurationTypeSchema, payrollPeriodSchema,
} from "./payroll-configuration.schema.js";
import { PayrollConfigurationService } from "./payroll-configuration.service.js";
import { ReferenceMastersService } from "../reference-masters.service.js";

type Request = FastifyRequest & { user: CoreUser };
/** Rules written for people are shown as they are; technical format errors get one general message. */
const invalidMaster = (error?: { issues: Array<{ code: string; message: string }> }) =>
  new BadRequestException(error?.issues.find((issue) => issue.code === "custom")?.message ?? "Review the Payroll master type and configuration details.");

@Controller("hrms/payroll/setup")
@RequireModule("payroll")
@RequirePermission("hrms.payroll.setup")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class PayrollConfigurationController {
  constructor(
    @Inject(PayrollConfigurationService) private readonly service: PayrollConfigurationService,
    @Inject(ReferenceMastersService) private readonly referenceMasters: ReferenceMastersService,
  ) {}

  @Get("banks")
  banks(@Req() request: Request, @Query() query: unknown) {
    return this.referenceMasters.list(request.user,"banks",query);
  }

  @Post("banks")
  createBank(@Req() request: Request, @Body() body: unknown) {
    return this.referenceMasters.create(request.user,"banks",body);
  }

  @Patch("banks/:id")
  updateBank(@Req() request: Request, @Param("id",ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.referenceMasters.update(request.user,"banks",id,body);
  }

  @Post("banks/:id/deactivate")
  deactivateBank(@Req() request: Request, @Param("id",ParseUUIDPipe) id: string) {
    return this.referenceMasters.deactivate(request.user,"banks",id);
  }

  @Get("periods")
  periods(@Req() request: Request) {
    return this.service.periods(request.user);
  }

  @Post("periods")
  createPeriod(@Req() request: Request, @Body() body: unknown) {
    const parsed = payrollPeriodSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the pay group, period dates, and cut-off date.");
    return this.service.createPeriod(request.user,parsed.data);
  }

  @Put("periods/:id")
  updatePeriod(@Req() request: Request, @Param("id",ParseUUIDPipe) id: string, @Body() body: unknown) {
    const parsed = payrollPeriodSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the pay group, period dates, and cut-off date.");
    return this.service.updatePeriod(request.user,id,parsed.data);
  }

  @Get("periods/:id/audit")
  auditPeriod(@Req() request: Request, @Param("id",ParseUUIDPipe) id: string) {
    return this.service.auditPeriod(request.user,id);
  }

  @Get("masters/:type")
  masters(@Req() request: Request, @Param("type") type: string) {
    const parsed = payrollConfigurationTypeSchema.safeParse(type);
    if (!parsed.success) throw new BadRequestException("Choose a valid Payroll master type.");
    return this.service.listMasters(request.user,parsed.data);
  }

  @Post("masters/:type")
  createMaster(@Req() request: Request, @Param("type") type: string, @Body() body: unknown) {
    const typeResult = payrollConfigurationTypeSchema.safeParse(type);
    const parsed = payrollConfigurationMasterSchema.safeParse(body);
    if (!typeResult.success || !parsed.success || parsed.data.master_type !== typeResult.data) {
      throw invalidMaster(parsed.error);
    }
    return this.service.createMaster(request.user,parsed.data);
  }

  @Put("masters/:type/:id")
  updateMaster(
    @Req() request: Request, @Param("type") type: string, @Param("id",ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const typeResult = payrollConfigurationTypeSchema.safeParse(type);
    const parsed = payrollConfigurationMasterSchema.safeParse(body);
    if (!typeResult.success || !parsed.success || parsed.data.master_type !== typeResult.data) {
      throw invalidMaster(parsed.error);
    }
    return this.service.updateMaster(request.user,typeResult.data,id,parsed.data);
  }

  @Get("masters/:type/:id/audit")
  auditMaster(
    @Req() request: Request, @Param("type") type: string, @Param("id",ParseUUIDPipe) id: string,
  ) {
    if (!payrollConfigurationTypeSchema.safeParse(type).success) {
      throw new BadRequestException("Choose a valid Payroll master type.");
    }
    return this.service.auditMaster(request.user,id);
  }
}
