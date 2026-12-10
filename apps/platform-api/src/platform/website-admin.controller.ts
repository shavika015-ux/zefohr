import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { PlatformAdminService } from "./platform-admin.service.js";

const websiteModuleStateSchema = z.object({
  enabled: z.boolean(),
  actor_email: z.string().email().max(254),
}).strict();
const websitePlanSchema = z.object({
  plan_code: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  actor_email: z.string().email().max(254),
}).strict();
const websiteAccessSchema = z.object({
  enabled: z.boolean(),
  actor_email: z.string().email().max(254),
}).strict();

@Controller("website-admin/organisations")
@UseGuards(WebsiteApiGuard)
export class WebsiteAdminController {
  constructor(@Inject(PlatformAdminService) private readonly admin: PlatformAdminService) {}

  @Get()
  organisations() {
    return this.admin.websiteOrganisations();
  }

  @Get(":tenantId/modules")
  modules(@Param("tenantId", ParseUUIDPipe) tenantId: string) {
    return this.admin.organisationModules(tenantId);
  }

  @Patch(":tenantId/modules/:moduleCode")
  setModule(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("moduleCode") moduleCode: string,
    @Body() body: unknown,
  ) {
    const parsed = websiteModuleStateSchema.safeParse(body);
    if (!parsed.success || !/^[a-z][a-z0-9_]{1,79}$/.test(moduleCode)) {
      throw new BadRequestException("The feature change is invalid.");
    }
    return this.admin.setModuleFromWebsite(
      parsed.data.actor_email,
      tenantId,
      moduleCode,
      parsed.data.enabled,
    );
  }

  @Patch(":tenantId/plan")
  setPlan(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ) {
    const parsed = websitePlanSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("The plan change is invalid.");
    return this.admin.setPlanFromWebsite(
      parsed.data.actor_email,
      tenantId,
      parsed.data.plan_code,
    );
  }

  @Patch(":tenantId/access")
  setAccess(
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ) {
    const parsed = websiteAccessSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("The organisation access change is invalid.");
    return this.admin.setAccessFromWebsite(
      parsed.data.actor_email,
      tenantId,
      parsed.data.enabled,
    );
  }
}
