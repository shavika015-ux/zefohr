import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermission,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../security/authorization.js";
import type { CoreUser } from "./core/core.service.js";
import {
  candidateCreateSchema,
  candidateListSchema,
  candidateUpdateSchema,
} from "./recruitment.schema.js";
import { RecruitmentService } from "./recruitment.service.js";

type Request = FastifyRequest & { user: CoreUser };
const invalid = () => new BadRequestException("Review the candidate details and try again.");

@Controller("hrms/recruitment/candidates")
@RequireModule("recruitment")
@UseGuards(AuthGuard,RequireModuleGuard,RequirePermissionGuard,SubscriptionStateGuard)
export class RecruitmentController {
  constructor(@Inject(RecruitmentService) private readonly service: RecruitmentService) {}

  @Get()
  @RequirePermission("hrms.recruitment.view")
  @AllowDuringReadOnly()
  list(@Req() request: Request, @Query() query: unknown) {
    const parsed = candidateListSchema.safeParse(query);
    if (!parsed.success) throw invalid();
    return this.service.list(request.user,parsed.data);
  }

  @Get("summary")
  @RequirePermission("hrms.recruitment.view")
  @AllowDuringReadOnly()
  dashboardSummary(@Req() request: Request) {
    return this.service.dashboardSummary(request.user);
  }

  @Post()
  @RequirePermission("hrms.recruitment.create")
  create(@Req() request: Request,@Body() body: unknown) {
    const parsed = candidateCreateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.create(request.user,parsed.data,request.ip);
  }

  @Patch(":id")
  @RequirePermission("hrms.recruitment.edit")
  update(@Req() request: Request,@Param("id",ParseUUIDPipe) id: string,@Body() body: unknown) {
    const parsed = candidateUpdateSchema.safeParse(body);
    if (!parsed.success) throw invalid();
    return this.service.update(request.user,id,parsed.data,request.ip);
  }
}
