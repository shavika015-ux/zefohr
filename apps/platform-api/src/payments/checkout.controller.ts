import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Inject,
  Post,
  UseGuards,
} from "@nestjs/common";
import { WebsiteApiGuard } from "../security/website-api.guard.js";
import { CheckoutService } from "./checkout.service.js";
import {
  choosePlanSchema,
  confirmCheckoutSchema,
  createCheckoutSchema,
} from "./checkout.schema.js";

const bearerToken = (authorization: string | undefined) => {
  const match = authorization?.match(/^Bearer ([A-Za-z0-9_.-]{20,4096})$/);
  if (!match) throw new BadRequestException("A valid signup session is required.");
  return match[1];
};

const validIdempotencyKey = (key: string | undefined) => {
  if (!key || !/^[A-Za-z0-9._:-]{8,200}$/.test(key)) {
    throw new BadRequestException("A valid Idempotency-Key header is required.");
  }
  return key;
};

@Controller("public")
@UseGuards(WebsiteApiGuard)
export class CheckoutController {
  constructor(@Inject(CheckoutService) private readonly checkout: CheckoutService) {}

  @Post("signup/select-plan")
  selectPlan(
    @Body() body: unknown,
    @Headers("authorization") authorization: string | undefined,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    const parsed = choosePlanSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Choose a valid plan and billing period.");
    return this.checkout.choosePlan(
      bearerToken(authorization),
      parsed.data.plan_code,
      parsed.data.billing_period,
      validIdempotencyKey(key),
    );
  }

  @Post("checkout/create")
  create(
    @Body() body: unknown,
    @Headers("authorization") authorization: string | undefined,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    const parsed = createCheckoutSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Choose a valid plan and billing period.");
    return this.checkout.createCheckout(
      bearerToken(authorization),
      parsed.data.plan_code,
      parsed.data.billing_period,
      validIdempotencyKey(key),
      parsed.data.employee_count,
    );
  }

  @Post("checkout/confirm")
  confirm(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    const parsed = confirmCheckoutSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Checkout confirmation details are invalid.");
    }
    return this.checkout.confirmMockCheckout(
      parsed.data,
      validIdempotencyKey(key),
    );
  }

  @Post("provision/retry")
  retryProvisioning(
    @Headers("authorization") authorization: string | undefined,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    return this.checkout.retryProvisioning(
      bearerToken(authorization),
      validIdempotencyKey(key),
    );
  }
}
