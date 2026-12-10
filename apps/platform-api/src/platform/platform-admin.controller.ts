import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard.js";
import { CsrfGuard } from "../auth/csrf.guard.js";
import { PlatformAdminService } from "./platform-admin.service.js";

type AdminRequest = FastifyRequest & {
  user: { id: string; tenantId: string | null; role: string };
};

const moduleStateSchema = z.object({ enabled: z.boolean() }).strict();

@Controller("platform-admin/organisations")
@UseGuards(AuthGuard)
export class PlatformAdminController {
  constructor(@Inject(PlatformAdminService) private readonly admin: PlatformAdminService) {}

  @Get()
  organisations(@Req() request: AdminRequest) {
    return this.admin.organisations(request.user);
  }

  @Patch(":tenantId/modules/:moduleCode")
  @UseGuards(CsrfGuard)
  setModule(
    @Req() request: AdminRequest,
    @Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Param("moduleCode") moduleCode: string,
    @Body() body: unknown,
  ) {
    const parsed = moduleStateSchema.safeParse(body);
    if (!parsed.success || !/^[a-z][a-z0-9_]{1,79}$/.test(moduleCode)) {
      throw new BadRequestException("The feature change is invalid.");
    }
    return this.admin.setModule(request.user, tenantId, moduleCode, parsed.data.enabled);
  }
}
