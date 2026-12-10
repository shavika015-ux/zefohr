import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { SignupService } from "./signup.service.js";

@Controller("public/plans")
@UseGuards(WebsiteApiGuard)
export class PlansController {
  constructor(@Inject(SignupService) private readonly signup: SignupService) {}

  @Get()
  list() {
    return this.signup.activePlans();
  }
}
