import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { createTransport, type Transporter } from "nodemailer";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

@Injectable()
export class ConfiguredEmailProvider implements EmailProvider {
  private transport?: Transporter;

  assertReady() {
    const smtpConfigured = Boolean(
      process.env.SMTP_HOST &&
      process.env.SMTP_PORT &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASSWORD &&
      process.env.SMTP_FROM,
    );
    if (!smtpConfigured && process.env.NODE_ENV === "production") {
      throw new ServiceUnavailableException(
        "Email delivery must be configured before signup can be activated.",
        "EMAIL_PROVIDER_NOT_CONFIGURED",
      );
    }
  }

  async send(message: EmailMessage): Promise<void> {
    const {
      SMTP_HOST,
      SMTP_PORT,
      SMTP_USER,
      SMTP_PASSWORD,
      SMTP_FROM,
    } = process.env;
    if (SMTP_HOST && SMTP_PORT && SMTP_USER && SMTP_PASSWORD && SMTP_FROM) {
      this.transport ??= createTransport({
        host: SMTP_HOST,
        port: Number(SMTP_PORT),
        secure: process.env.SMTP_SECURE === "true",
        auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
      });
      await this.transport.sendMail({
        from: SMTP_FROM,
        to: message.to,
        subject: message.subject,
        text: message.text,
      });
      return;
    }
    if (process.env.NODE_ENV === "production") {
      this.assertReady();
    }
    // Development-only delivery keeps the OTP in server output, never in API responses.
    console.info(JSON.stringify({
      time: new Date().toISOString(),
      level: "info",
      service: "platform-api",
      event: "development_email",
      to: message.to,
      subject: message.subject,
      text: message.text,
    }));
  }
}
