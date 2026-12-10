import {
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
import { AuthGuard } from "../../auth/auth.guard.js";
import {
  AllowDuringReadOnly,
  RequireModule,
  RequireModuleGuard,
  RequirePermissionGuard,
  SubscriptionStateGuard,
} from "../../security/authorization.js";
import type { CoreUser } from "./core.service.js";
import { NotificationsService } from "./notifications.service.js";

type Request = FastifyRequest & { user: CoreUser };

@Controller("hrms/notifications")
@RequireModule("hrms_core")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly service: NotificationsService,
  ) {}

  @Get()
  @AllowDuringReadOnly()
  list(@Req() request: Request) {
    return this.service.list(request.user);
  }

  @Patch("read-all")
  markAllRead(@Req() request: Request) {
    return this.service.markAllRead(request.user);
  }

  @Patch(":id/read")
  markRead(
    @Req() request: Request,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.service.markRead(request.user, id);
  }
}
