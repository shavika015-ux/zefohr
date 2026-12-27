import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";

@Injectable()
export class NotificationsService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async list(user: CoreUser) {
    const tenantId = this.requireAccess(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employeeId = await this.employeeId(client, tenantId, user);
      const categories = this.allowedCategories(user);
      const result = await client.query(
        `SELECT id,category,title,message,href,created_at,read_at
         FROM core_hrms_notifications
         WHERE tenant_id=$1 AND recipient_employee_id=$2 AND category=ANY($3::text[])
         ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId, employeeId, categories],
      );
      const count = await client.query<{ unread_count: string }>(
        `SELECT count(*)::text AS unread_count
         FROM core_hrms_notifications
         WHERE tenant_id=$1 AND recipient_employee_id=$2 AND read_at IS NULL
           AND category=ANY($3::text[])`,
        [tenantId, employeeId, categories],
      );
      return { items: result.rows, unread_count: Number(count.rows[0]?.unread_count ?? 0) };
    });
  }

  async markRead(user: CoreUser, id: string) {
    const tenantId = this.requireAccess(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employeeId = await this.employeeId(client, tenantId, user);
      const categories = this.allowedCategories(user);
      const result = await client.query(
        `UPDATE core_hrms_notifications SET read_at=COALESCE(read_at,now())
         WHERE tenant_id=$1 AND recipient_employee_id=$2 AND id=$3
           AND category=ANY($4::text[])
         RETURNING id,read_at`,
        [tenantId, employeeId, id, categories],
      );
      if (!result.rowCount) throw new NotFoundException("Notification not found.");
      return result.rows[0];
    });
  }

  async markAllRead(user: CoreUser) {
    const tenantId = this.requireAccess(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      await this.requireSchema(client);
      const employeeId = await this.employeeId(client, tenantId, user);
      const categories = this.allowedCategories(user);
      const result = await client.query(
        `UPDATE core_hrms_notifications SET read_at=now()
         WHERE tenant_id=$1 AND recipient_employee_id=$2 AND read_at IS NULL
           AND category=ANY($3::text[])
         RETURNING id`,
        [tenantId, employeeId, categories],
      );
      return { updated: result.rowCount ?? 0 };
    });
  }

  private requireAccess(user: CoreUser) {
    if (!user.tenantId || !user.email || this.allowedCategories(user).length === 0) {
      throw new ForbiddenException("Notifications are not available for this account.");
    }
    return user.tenantId;
  }

  private allowedCategories(user: CoreUser) {
    const enabled = new Set(user.enabledModules ?? []);
    const permissions = new Set(user.permissionCodes ?? []);
    const categories = new Set<string>();
    if (enabled.has("hrms_core") && permissions.has("hrms.employee_details.view")) {
      categories.add("letter");
      categories.add("profile");
    }
    if (enabled.has("attendance") && permissions.has("hrms.attendance.view")) categories.add("attendance");
    if (enabled.has("leave") && permissions.has("hrms.leave.view")) categories.add("leave");
    if (enabled.has("payroll") && permissions.has("hrms.payroll.self_view")) {
      categories.add("payroll");
      categories.add("tax_declaration");
    }
    return [...categories];
  }

  private async employeeId(
    client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
    tenantId: string,
    user: CoreUser,
  ) {
    const result = await client.query(
      `SELECT id FROM core_employees
       WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
       ORDER BY id LIMIT 2`,
      [tenantId, user.email!.trim()],
    );
    if (result.rows.length !== 1) {
      throw new ForbiddenException("Your employee profile is not linked to this login.");
    }
    return String(result.rows[0].id);
  }

  private async requireSchema(client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  }) {
    const result = await client.query(
      "SELECT to_regclass('public.core_hrms_notifications') IS NOT NULL AS ready",
    );
    if (!result.rows[0]?.ready) {
      throw new ServiceUnavailableException({
        code: "SELF_SERVICE_SCHEMA_PENDING",
        message: "In-app notifications are waiting for the workspace schema update.",
      });
    }
  }
}
