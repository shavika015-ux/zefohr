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
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard.js";
import { CsrfGuard } from "../auth/csrf.guard.js";
import { PlatformAdminService } from "./platform-admin.service.js";
import { OwnerAdminDashboardService } from "./owner-admin-dashboard.service.js";

type AdminRequest = FastifyRequest & {
  user: { id: string; tenantId: string | null; role: string };
};

const optionSchema = z.object({
  master_key: z.string().min(1).max(120),
  code: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  sort_order: z.number().int().min(0).max(100000),
  is_active: z.boolean(),
}).strict();

const optionUpdateSchema = optionSchema.omit({ master_key: true, code: true });
const statutoryRuleSchema = z.object({
  rule_code: z.enum(["pf","esi","professional_tax","lwf","minimum_wage","bonus","gratuity"]),
  jurisdiction_type: z.enum(["all_india","state","zone"]),
  state_code: z.string().trim().regex(/^(?:[A-Z]{2,3})?$/),
  zone_code: z.string().trim().max(40),
  effective_from: z.string().date(),
  effective_to: z.string().date().nullable(),
  rule_data: z.record(z.string(), z.unknown()).refine((value) => JSON.stringify(value).length <= 60_000),
  source_title: z.string().trim().max(200).nullable(),
  source_reference: z.string().trim().max(200).nullable(),
  source_url: z.string().trim().max(1000).nullable(),
  change_note: z.string().trim().min(8).max(500),
}).strict();
const sourceReviewSchema = z.object({ source_reviewed: z.literal(true) }).strict();

@Controller("platform-admin/owner-admin")
@UseGuards(AuthGuard)
export class OwnerAdminController {
  constructor(
    @Inject(PlatformAdminService) private readonly admin: PlatformAdminService,
    @Inject(OwnerAdminDashboardService) private readonly dashboard: OwnerAdminDashboardService,
  ) {}

  @Get("overview")
  overview(@Req() request: AdminRequest) {
    return this.admin.ownerOverview(request.user);
  }

  @Get("dashboard-metrics")
  dashboardMetrics(@Req() request: AdminRequest) {
    return this.dashboard.metrics(request.user);
  }

  @Get("audit-log")
  auditLog(@Req() request: AdminRequest, @Query("limit") rawLimit?: string) {
    if (rawLimit !== undefined && !/^\d{1,3}$/.test(rawLimit)) {
      throw new BadRequestException("Choose a valid audit history limit.");
    }
    return this.admin.ownerAuditLog(request.user, rawLimit === undefined ? 100 : Number(rawLimit));
  }

  @Get("payments")
  payments(@Req() request: AdminRequest) {
    return this.admin.ownerPayments(request.user);
  }

  @Get("plans")
  plans(@Req() request: AdminRequest) {
    return this.admin.ownerPlans(request.user);
  }

  @Get("statutory-rule-sets")
  statutoryRuleSets(@Req() request: AdminRequest, @Query("rule_code") ruleCode?: string) {
    return this.admin.statutoryRuleSets(request.user, ruleCode);
  }

  @Post("statutory-rule-sets")
  @UseGuards(CsrfGuard)
  createStatutoryRuleDraft(@Req() request: AdminRequest, @Body() body: unknown) {
    const parsed = statutoryRuleSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the rule scope, effective dates, source details, and values.");
    return this.admin.createStatutoryRuleDraft(request.user, parsed.data);
  }

  @Patch("statutory-rule-sets/:id")
  @UseGuards(CsrfGuard)
  updateStatutoryRuleDraft(
    @Req() request: AdminRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const parsed = statutoryRuleSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the rule scope, effective dates, source details, and values.");
    return this.admin.updateStatutoryRuleDraft(request.user, id, parsed.data);
  }

  @Post("statutory-rule-sets/:id/submit")
  @UseGuards(CsrfGuard)
  submitStatutoryRule(@Req() request: AdminRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.admin.submitStatutoryRule(request.user, id);
  }

  @Post("statutory-rule-sets/:id/approve")
  @UseGuards(CsrfGuard)
  approveStatutoryRule(
    @Req() request: AdminRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const parsed = sourceReviewSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Confirm review of the cited official source.");
    return this.admin.approveStatutoryRule(request.user, id, parsed.data.source_reviewed);
  }

  @Post("statutory-rule-sets/:id/publish")
  @UseGuards(CsrfGuard)
  publishStatutoryRule(@Req() request: AdminRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.admin.publishStatutoryRule(request.user, id);
  }

  @Get("system-options")
  systemOptions(@Req() request: AdminRequest, @Query("master_key") masterKey?: string) {
    return this.admin.systemOptions(request.user, masterKey);
  }

  @Post("system-options")
  @UseGuards(CsrfGuard)
  createSystemOption(@Req() request: AdminRequest, @Body() body: unknown) {
    const parsed = optionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the system setting option and try again.");
    return this.admin.createSystemOption(request.user, parsed.data);
  }

  @Patch("system-options/:id")
  @UseGuards(CsrfGuard)
  updateSystemOption(
    @Req() request: AdminRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = optionUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the system setting option and try again.");
    return this.admin.updateSystemOption(request.user, id, parsed.data);
  }
}
