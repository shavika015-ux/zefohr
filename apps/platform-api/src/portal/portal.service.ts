import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import PDFDocument from "pdfkit";
import { PlatformDatabase } from "../database/platform-database.js";

type PortalUser = {
  id: string;
  tenantId: string | null;
  role: string;
};

const billingRoles = new Set(["owner", "admin"]);
const requireTenant = (user: PortalUser) => {
  if (!user.tenantId) throw new UnauthorizedException("A tenant session is required.");
  return user.tenantId;
};
const money = (minor: number | string, currency = "INR") =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(minor) / 100);
const localDay = (date: Date, timeZone = "Asia/Kolkata") => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (key: string) => parts.find((item) => item.type === key)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const calendarDaysBetween = (from: string, to: string) => {
  const parse = (value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.max(0, Math.ceil((parse(to) - parse(from)) / 86_400_000));
};

@Injectable()
export class PortalService {
  constructor(@Inject(PlatformDatabase) private readonly database: PlatformDatabase) {}

  async subscription(user: PortalUser) {
    const tenantId = requireTenant(user);
    if (!billingRoles.has(user.role)) {
      throw new ForbiddenException("Billing details are available to your HR administrator.");
    }
    const result = await this.database.query(
      `SELECT s.plan_code,p.name AS plan_name,s.status,s.trial_started_at,s.trial_ends_at,
              s.current_period_start,s.current_period_end,s.grace_ends_at,
              s.cancel_at_period_end,s.auto_renew,s.user_limit_override,p.limits,
              COALESCE(s.user_limit_override,(p.limits->>'user_limit')::integer) AS user_limit,
              (SELECT count(*)::integer FROM users u
               WHERE u.tenant_id=s.tenant_id AND u.status='active') AS active_users,
              COALESCE(array_agg(tm.module_code ORDER BY tm.module_code)
                FILTER (WHERE tm.enabled=true),'{}') AS modules
       FROM subscriptions s JOIN plans p ON p.code=s.plan_code
       LEFT JOIN tenant_modules tm ON tm.tenant_id=s.tenant_id
       WHERE s.tenant_id=$1
       GROUP BY s.id,p.code`,
      [tenantId],
    );
    const subscription = result.rows[0];
    if (!subscription) throw new NotFoundException("Subscription not found.");
    const endsAt = subscription.trial_ends_at ?? subscription.current_period_end;
    const daysRemaining = endsAt
      ? calendarDaysBetween(localDay(new Date()), localDay(new Date(endsAt)))
      : null;
    return {
      plan: { code: subscription.plan_code, name: subscription.plan_name },
      status: subscription.status,
      started_at: subscription.trial_started_at ?? subscription.current_period_start,
      end_date: endsAt,
      days_remaining: daysRemaining,
      grace_ends_at: subscription.grace_ends_at,
      cancel_at_period_end: subscription.cancel_at_period_end,
      auto_renew: subscription.auto_renew,
      user_limit: subscription.user_limit,
      active_users: Number(subscription.active_users),
      over_limit_by:
        subscription.user_limit === null
          ? 0
          : Math.max(0, Number(subscription.active_users) - Number(subscription.user_limit)),
      modules: subscription.modules as string[],
      severity: this.severity(subscription.status, daysRemaining),
    };
  }

  async subscriptionStatus(user: PortalUser) {
    const tenantId = requireTenant(user);
    const result = await this.database.query<{
      status: string;
      plan_code: string;
      plan_name: string;
      trial_ends_at: Date | null;
      current_period_end: Date | null;
      grace_ends_at: Date | null;
    }>(
      `SELECT s.status,s.plan_code,p.name AS plan_name,s.trial_ends_at,
              s.current_period_end,s.grace_ends_at
       FROM subscriptions s JOIN plans p ON p.code=s.plan_code
       WHERE s.tenant_id=$1`,
      [tenantId],
    );
    const subscription = result.rows[0];
    if (!subscription) throw new NotFoundException("Subscription not found.");
    if (!billingRoles.has(user.role)) {
      return {
        status: ["read_only", "suspended", "cancelled"].includes(subscription.status)
          ? "unavailable"
          : "available",
        can_view_billing: false,
        message_code: "CONTACT_HR_ADMIN",
      };
    }
    const endsAt = subscription.trial_ends_at ?? subscription.current_period_end;
    const daysRemaining = endsAt
      ? calendarDaysBetween(localDay(new Date()), localDay(new Date(endsAt)))
      : null;
    return {
      plan: { code: subscription.plan_code, name: subscription.plan_name },
      status: subscription.status,
      end_date: endsAt,
      days_remaining: daysRemaining,
      grace_ends_at: subscription.grace_ends_at,
      severity: this.severity(subscription.status, daysRemaining),
      message_code: this.statusMessage(subscription.status, daysRemaining),
      can_view_billing: true,
    };
  }

  async payments(
    user: PortalUser,
    filters: {
      status?: string;
      from?: string;
      to?: string;
      cursor?: string;
      limit: number;
    },
  ) {
    const tenantId = requireTenant(user);
    if (!billingRoles.has(user.role)) {
      throw new ForbiddenException("Payment history is available to your HR administrator.");
    }
    if (filters.from && filters.to && filters.from > filters.to) {
      throw new BadRequestException("The start date must be before the end date.");
    }
    const cursor = this.decodeCursor(filters.cursor);
    const result = await this.database.query(
      `SELECT p.id,p.payment_id,p.created_at,p.plan_code,pl.name AS plan_name,
              p.billing_period,p.amount_minor,p.tax_minor,p.total_minor,p.currency,
              p.status,p.method,i.invoice_no,(p.provider='mock') AS test_mode
       FROM payments p
       JOIN plans pl ON pl.code=p.plan_code
       LEFT JOIN invoices i ON i.payment_id=p.id
       WHERE p.tenant_id=$1
         AND ($2::text IS NULL OR p.status=$2)
         AND ($3::date IS NULL OR p.created_at >= $3::date)
         AND ($4::date IS NULL OR p.created_at < $4::date + interval '1 day')
         AND ($5::timestamptz IS NULL OR (p.created_at,p.id)<($5::timestamptz,$6::uuid))
       ORDER BY p.created_at DESC,p.id DESC
       LIMIT $7`,
      [
        tenantId,
        filters.status ?? null,
        filters.from ?? null,
        filters.to ?? null,
        cursor?.createdAt ?? null,
        cursor?.id ?? null,
        filters.limit + 1,
      ],
    );
    const hasMore = result.rows.length > filters.limit;
    const rows = result.rows.slice(0, filters.limit);
    const last = rows.at(-1);
    return {
      items: rows.map((row) => this.paymentSummary(row)),
      next_cursor:
        hasMore && last
          ? Buffer.from(`${new Date(last.created_at).toISOString()}|${last.id}`).toString("base64url")
          : null,
    };
  }

  async exportPayments(user: PortalUser, filters: { status?: string; from?: string; to?: string }) {
    const records: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.payments(user, { ...filters, cursor, limit: 50 });
      records.push(...page.items);
      cursor = page.next_cursor ?? undefined;
      if (records.length >= 10_000 && cursor) {
        throw new BadRequestException("This export exceeds 10,000 records. Narrow the date range and try again.");
      }
    } while (cursor);
    // Formula prefixes are neutralized to make text safe to open in spreadsheets.
    const cell = (value: unknown) => {
      const raw = value === null || value === undefined ? "" : String(value);
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const columns = [
      "payment_id", "date", "plan", "billing_period", "amount_minor",
      "tax_minor", "total_minor", "currency", "status", "method", "invoice_no", "test_mode",
    ];
    return "\uFEFF" + [
      columns.map(cell).join(","),
      ...records.map((record) => columns.map((column) => cell(record[column])).join(",")),
    ].join("\r\n");
  }

  async paymentDetail(user: PortalUser, paymentId: string) {
    const tenantId = requireTenant(user);
    if (!billingRoles.has(user.role)) {
      throw new ForbiddenException("Payment details are available to your HR administrator.");
    }
    const result = await this.database.query(
      `SELECT p.payment_id,p.created_at,p.plan_code,pl.name AS plan_name,
              p.billing_period,p.amount_minor,p.tax_minor,p.total_minor,p.currency,
              p.status,p.method,p.provider,p.provider_order_id,p.provider_payment_id,
              p.failure_reason,p.period_start,p.period_end,i.invoice_no,(p.provider='mock') AS test_mode
       FROM payments p JOIN plans pl ON pl.code=p.plan_code
       LEFT JOIN invoices i ON i.payment_id=p.id
       WHERE p.tenant_id=$1 AND p.payment_id=$2`,
      [tenantId,paymentId],
    );
    const payment = result.rows[0];
    if (!payment) throw new NotFoundException("Payment not found.");
    return this.paymentSummary(payment, true);
  }

  async invoicePdf(user: PortalUser, invoiceNo: string) {
    const tenantId = requireTenant(user);
    if (!billingRoles.has(user.role)) {
      throw new ForbiddenException("Invoices are available to your HR administrator.");
    }
    const result = await this.database.query(
      `SELECT i.invoice_no,i.line_items,i.tax_breakup,i.issued_at,
              a.company_name,p.payment_id,p.plan_code,pl.name AS plan_name,
              p.billing_period,p.amount_minor,p.tax_minor,p.total_minor,p.currency,
              p.period_start,p.period_end,p.provider
       FROM invoices i
       JOIN payments p ON p.id=i.payment_id
       JOIN plans pl ON pl.code=p.plan_code
       JOIN tenants t ON t.id=i.tenant_id
       JOIN accounts a ON a.id=t.account_id
       WHERE i.tenant_id=$1 AND i.invoice_no=$2`,
      [tenantId,invoiceNo],
    );
    const invoice = result.rows[0];
    if (!invoice) throw new NotFoundException("Invoice not found.");
    return this.renderInvoice(invoice);
  }

  private paymentSummary(row: Record<string, any>, detail = false) {
    const result: Record<string, unknown> = {
      payment_id: row.payment_id,
      date: row.created_at,
      plan: row.plan_name,
      billing_period: row.billing_period,
      amount_minor: Number(row.amount_minor),
      tax_minor: Number(row.tax_minor),
      total_minor: Number(row.total_minor),
      currency: row.currency,
      status: row.status,
      method: row.method,
      invoice_no: row.invoice_no,
      test_mode: Boolean(row.test_mode),
    };
    if (detail) {
      Object.assign(result, {
        provider: row.provider,
        provider_reference: row.provider_payment_id ?? row.provider_order_id,
        failure_reason: row.failure_reason,
        period_start: row.period_start,
        period_end: row.period_end,
      });
    }
    return result;
  }

  private decodeCursor(value?: string) {
    if (!value) return null;
    try {
      const decoded = Buffer.from(value, "base64url").toString("utf8");
      const [createdAt, id] = decoded.split("|");
      if (!createdAt || !id || !Number.isFinite(Date.parse(createdAt))) {
        throw new Error("Invalid cursor");
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        throw new Error("Invalid cursor");
      }
      return { createdAt, id };
    } catch {
      throw new BadRequestException("Payment cursor is invalid.");
    }
  }

  private severity(status: string, daysRemaining: number | null) {
    if (["past_due", "grace", "read_only", "suspended", "cancelled"].includes(status)) {
      return "critical";
    }
    if (daysRemaining !== null && daysRemaining <= 3) return "critical";
    if (daysRemaining !== null && daysRemaining <= 7) return "warning";
    return "info";
  }

  private statusMessage(status: string, daysRemaining: number | null) {
    if (["past_due", "grace"].includes(status)) return "PAYMENT_REQUIRED";
    if (["read_only", "suspended", "cancelled"].includes(status)) return "SUBSCRIPTION_UNAVAILABLE";
    if (status === "trial" && daysRemaining !== null && daysRemaining <= 7) {
      return "TRIAL_ENDING";
    }
    if (status === "active" && daysRemaining !== null && daysRemaining <= 30) {
      return "RENEWAL_APPROACHING";
    }
    return "SUBSCRIPTION_ACTIVE";
  }

  private renderInvoice(invoice: Record<string, any>) {
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const document = new PDFDocument({ size: "A4", margin: 48, info: { Title: `ZefoHR invoice ${invoice.invoice_no}` } });
      document.on("data", (chunk: Buffer) => chunks.push(chunk));
      document.on("end", () => resolve(Buffer.concat(chunks)));
      document.on("error", reject);
      const accent = "#123b78";
      document.fontSize(22).fillColor(accent).text("ZefoHR", { continued: true });
      document.fontSize(9).fillColor("#5b6472").text("  PEOPLE, PROCESS & PERFORMANCE.", { align: "right" });
      document.moveDown(1.5);
      document.fontSize(19).fillColor("#111827").text("INVOICE");
      if (invoice.provider === "mock") {
        document.moveDown(0.4);
        document.fontSize(10).fillColor("#9a6516").text(
          "TEST MODE — PAYMENT SIMULATION. No funds were collected. Not a tax invoice.",
        );
      }
      document.moveDown(0.4);
      document.fontSize(10).fillColor("#374151");
      document.text(`Invoice: ${invoice.invoice_no}`);
      document.text(`Payment reference: ${invoice.payment_id}`);
      document.text(`Issued: ${new Date(invoice.issued_at).toLocaleDateString("en-IN")}`);
      document.moveDown();
      document.fontSize(11).fillColor("#111827").text("Bill to");
      document.fontSize(10).fillColor("#374151").text(invoice.company_name);
      document.moveDown();
      document.fontSize(11).fillColor("#111827").text("Description", 48, document.y, { continued: true });
      document.text("Amount", { align: "right" });
      document.moveTo(48, document.y + 5).lineTo(547, document.y + 5).strokeColor("#d1d5db").stroke();
      document.moveDown(0.7);
      document.fontSize(10).fillColor("#374151").text(
        `${invoice.plan_name} · ${invoice.billing_period} subscription`,
        48,
        document.y,
        { continued: true },
      );
      document.text(money(invoice.amount_minor, invoice.currency), { align: "right" });
      document.moveDown(0.4);
      if (invoice.period_start && invoice.period_end) {
        document.text(
          `Coverage: ${new Date(invoice.period_start).toLocaleDateString("en-IN")} – ${new Date(invoice.period_end).toLocaleDateString("en-IN")}`,
        );
        document.moveDown(0.4);
      }
      document.text(`Tax: ${money(invoice.tax_minor, invoice.currency)}`, { align: "right" });
      document.fontSize(12).fillColor(accent).text(
        `Total paid: ${money(invoice.total_minor, invoice.currency)}`,
        { align: "right" },
      );
      document.moveDown(2);
      document.fontSize(8).fillColor("#6b7280").text(
        "Generated by ZefoHR. Contact support@zefohr.com for billing questions.",
      );
      document.end();
    });
  }
}
