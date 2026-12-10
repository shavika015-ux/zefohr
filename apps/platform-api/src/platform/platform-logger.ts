import { Injectable, LoggerService } from "@nestjs/common";

@Injectable()
export class PlatformLogger implements LoggerService {
  log(message: unknown, context?: string): void {
    this.write("info", message, context);
  }
  error(message: unknown, trace?: string, context?: string): void {
    this.write("error", message, context, trace);
  }
  warn(message: unknown, context?: string): void {
    this.write("warn", message, context);
  }
  debug(message: unknown, context?: string): void {
    if (process.env.NODE_ENV !== "production") this.write("debug", message, context);
  }
  verbose(message: unknown, context?: string): void {
    if (process.env.NODE_ENV !== "production") this.write("debug", message, context);
  }

  private write(
    level: string,
    message: unknown,
    context?: string,
    trace?: string,
  ): void {
    const record = {
      time: new Date().toISOString(),
      level,
      service: "platform-api",
      ...(context ? { context } : {}),
      message: message instanceof Error ? message.message : String(message),
      ...(trace ? { trace } : {}),
    };
    const line = JSON.stringify(record);
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  }
}
