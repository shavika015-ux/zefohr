import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  BadRequestException,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthGuard } from "../auth/auth.guard.js";
import { PortalService } from "./portal.service.js";
import { paymentExportSchema, paymentQuerySchema } from "./portal.schema.js";

type RequestWithUser = FastifyRequest & {
  user: { id: string; tenantId: string | null; role: string };
};

@Controller("portal")
@UseGuards(AuthGuard)
export class PortalController {
  constructor(@Inject(PortalService) private readonly portal: PortalService) {}

  @Get("subscription")
  subscription(@Req() request: RequestWithUser) {
    return this.portal.subscription(request.user);
  }

  @Get("subscription-status")
  subscriptionStatus(@Req() request: RequestWithUser) {
    return this.portal.subscriptionStatus(request.user);
  }

  @Get("payments")
  payments(@Req() request: RequestWithUser, @Query() query: unknown) {
    const parsed = paymentQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException("Payment filters are invalid.");
    }
    return this.portal.payments(request.user, parsed.data);
  }

  @Get("payments/:paymentId")
  paymentDetail(
    @Req() request: RequestWithUser,
    @Param("paymentId") paymentId: string,
  ) {
    return this.portal.paymentDetail(request.user, paymentId);
  }

  @Get("payments-export")
  async paymentExport(
    @Req() request: RequestWithUser,
    @Query() query: unknown,
    @Res() reply: FastifyReply,
  ) {
    const parsed = paymentExportSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException("Payment filters are invalid.");
    const csv = await this.portal.exportPayments(request.user, parsed.data);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="zefohr-payment-history.csv"')
      .header("Cache-Control", "private, no-store")
      .send(csv);
  }

  @Get("invoices/:invoiceNo/pdf")
  async invoicePdf(
    @Req() request: RequestWithUser,
    @Param("invoiceNo") invoiceNo: string,
    @Res() reply: FastifyReply,
  ) {
    const pdf = await this.portal.invoicePdf(request.user, invoiceNo);
    const filename = invoiceNo.replace(/[^A-Za-z0-9_-]/g, "");
    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `attachment; filename="${filename}.pdf"`)
      .header("Cache-Control", "private, no-store")
      .send(pdf);
  }
}
