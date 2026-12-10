import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "../core/core.service.js";
import {
  leaveBalanceAdjustmentSchema,
  leaveBalanceListSchema,
  leaveBalanceSetupSchema,
  leaveTypeCreateSchema,
  leaveTypeUpdateSchema,
  leaveTypesQuerySchema,
} from "./leave.schema.js";
import { LeavePolicyService } from "./leave-policy.service.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the leave policy details and try again.");

function mapPostgresError(error: unknown): never {
  const code = (error as {code?:string})?.code;
  if (code === "23505") throw new ConflictException("A leave type with this code already exists.");
  if (code === "23503" || code === "23514") {
    throw new ConflictException("The leave policy or balance conflicts with an existing record.");
  }
  if (code === "42501") throw new ConflictException("This leave policy change could not pass workspace security checks.");
  throw error;
}

@Controller("hrms/leave")
@RequireModule("leave")
@RequirePermission("hrms.leave.manage")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class LeavePolicyController {
  constructor(@Inject(LeavePolicyService) private readonly service: LeavePolicyService) {}

  @Get("types")
  @AllowDuringReadOnly()
  listTypes(@Req() request: Request,@Query() query:unknown) {
    const parsed=leaveTypesQuerySchema.safeParse(query);
    if(!parsed.success)throw invalid();
    return this.service.listTypes(request.user,parsed.data.employee_id);
  }

  @Get("setup-options")
  @AllowDuringReadOnly()
  setupOptions(@Req() request:Request){
    return this.service.setupOptions(request.user);
  }

  @Post("types")
  createType(@Req() request: Request,@Body() body: unknown) {
    const parsed = leaveTypeCreateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.createType(request.user,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Patch("types/:id")
  updateType(
    @Req() request: Request,
    @Param("id",ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = leaveTypeUpdateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.updateType(request.user,id,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("types/:id/archive")
  archiveType(@Req() request: Request,@Param("id",ParseUUIDPipe) id: string) {
    return this.service.archiveType(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Post("types/:id/restore")
  restoreType(@Req() request: Request,@Param("id",ParseUUIDPipe) id: string) {
    return this.service.restoreType(request.user,id,request.ip).catch(mapPostgresError);
  }

  @Get("balances")
  @AllowDuringReadOnly()
  balances(@Req() request: Request,@Query() query: unknown) {
    const parsed = leaveBalanceListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.balances(request.user,parsed.data);
  }

  @Put("balances/:employeeId/:typeId")
  setBalance(
    @Req() request: Request,
    @Param("employeeId",ParseUUIDPipe) employeeId: string,
    @Param("typeId",ParseUUIDPipe) typeId: string,
    @Body() body: unknown,
  ) {
    const parsed = leaveBalanceSetupSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.setBalance(request.user,employeeId,typeId,parsed.data,request.ip).catch(mapPostgresError);
  }

  @Post("balances/:employeeId/:typeId/adjustments")
  adjustBalance(
    @Req() request: Request,
    @Param("employeeId",ParseUUIDPipe) employeeId: string,
    @Param("typeId",ParseUUIDPipe) typeId: string,
    @Body() body: unknown,
  ) {
    const parsed = leaveBalanceAdjustmentSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.adjustBalance(request.user,employeeId,typeId,parsed.data,request.ip).catch(mapPostgresError);
  }
}
