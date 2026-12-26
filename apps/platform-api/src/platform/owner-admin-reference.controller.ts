import {
  BadRequestException, Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post,
  Query, Req, UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard.js";
import { CsrfGuard } from "../auth/csrf.guard.js";
import {
  OwnerAdminReferenceService, type GeoKind,
} from "./owner-admin-reference.service.js";

type AdminRequest = FastifyRequest & {
  user: { id: string; tenantId: string | null; role: string };
};
const geoKinds = ["countries","states","cities","zones","time_zones"] as const;
const geoInputSchema = z.object({
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  status: z.enum(["active","inactive"]),
  country_id: z.string().uuid().optional(),
  state_id: z.string().uuid().optional(),
}).strict();
const geoUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  status: z.enum(["active","inactive"]),
}).strict();
const holidayTemplateSchema = z.object({
  state_id: z.string().uuid().nullable(),
  calendar_year: z.number().int().min(2000).max(2200),
  name: z.string().trim().min(1).max(160),
  optional_holiday_limit: z.number().int().min(0).max(30),
  change_note: z.string().max(500),
  holidays: z.array(z.object({
    holiday_date: z.string().date(),
    name: z.string().trim().min(1).max(160),
    kind: z.enum(["public","optional"]),
    source_reference: z.string().max(500).nullable(),
  }).strict()).max(100),
}).strict();

@Controller("platform-admin/owner-admin")
@UseGuards(AuthGuard)
export class OwnerAdminReferenceController {
  constructor(@Inject(OwnerAdminReferenceService) private readonly references: OwnerAdminReferenceService) {}

  @Get("geography/:kind")
  listGeography(
    @Req() request: AdminRequest,
    @Param("kind") kind: string,
    @Query("parent_id") parentId?: string,
  ) {
    if (!(geoKinds as readonly string[]).includes(kind)) throw new BadRequestException("Choose a valid geography list.");
    return this.references.listGeography(request.user,kind as GeoKind,parentId);
  }

  @Post("geography/:kind")
  @UseGuards(CsrfGuard)
  createGeography(@Req() request: AdminRequest,@Param("kind") kind: string,@Body() body: unknown) {
    if (!(geoKinds as readonly string[]).includes(kind)) throw new BadRequestException("Choose a valid geography list.");
    const parsed=geoInputSchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException("Review the code, name, parent, and status.");
    return this.references.createGeography(request.user,kind as GeoKind,parsed.data);
  }

  @Patch("geography/:kind/:id")
  @UseGuards(CsrfGuard)
  updateGeography(
    @Req() request: AdminRequest,@Param("kind") kind: string,@Param("id",ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    if (!(geoKinds as readonly string[]).includes(kind)) throw new BadRequestException("Choose a valid geography list.");
    const parsed=geoUpdateSchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException("Review the name and status.");
    return this.references.updateGeography(request.user,kind as GeoKind,id,parsed.data);
  }

  @Get("holiday-templates")
  listHolidayTemplates(@Req() request: AdminRequest) {
    return this.references.listHolidayTemplates(request.user);
  }

  @Post("holiday-templates")
  @UseGuards(CsrfGuard)
  createHolidayTemplate(@Req() request: AdminRequest,@Body() body: unknown) {
    const parsed=holidayTemplateSchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException("Review the template year, scope, and holiday rows.");
    return this.references.createHolidayTemplate(request.user,parsed.data);
  }

  @Patch("holiday-templates/:id")
  @UseGuards(CsrfGuard)
  updateHolidayTemplate(
    @Req() request: AdminRequest,@Param("id",ParseUUIDPipe) id: string,@Body() body: unknown,
  ) {
    const parsed=holidayTemplateSchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException("Review the template year, scope, and holiday rows.");
    return this.references.updateHolidayTemplate(request.user,id,parsed.data);
  }

  @Post("holiday-templates/:id/new-version")
  @UseGuards(CsrfGuard)
  createHolidayTemplateVersion(@Req() request: AdminRequest,@Param("id",ParseUUIDPipe) id: string) {
    return this.references.createHolidayTemplateVersion(request.user,id);
  }

  @Post("holiday-templates/:id/publish")
  @UseGuards(CsrfGuard)
  publishHolidayTemplate(@Req() request: AdminRequest,@Param("id",ParseUUIDPipe) id: string) {
    return this.references.publishHolidayTemplate(request.user,id);
  }
}
