import type { PoolClient } from "pg";

export type HrmsNotificationCategory =
  | "leave"
  | "attendance"
  | "payroll"
  | "tax_declaration"
  | "letter"
  | "profile";

export type EmployeeNotificationInput = {
  tenantId: string;
  employeeId: string;
  eventKey: string;
  category: HrmsNotificationCategory;
  title: string;
  message: string;
  href: string;
};

export async function createEmployeeNotification(
  client: Pick<PoolClient, "query">,
  input: EmployeeNotificationInput,
  schemaReady = false,
) {
  if (!schemaReady) {
    const schema = await client.query(
      "SELECT to_regclass('public.core_hrms_notifications') IS NOT NULL AS ready",
    );
    if (!schema.rows[0]?.ready) return;
  }
  await client.query(
    `INSERT INTO core_hrms_notifications
       (tenant_id,recipient_employee_id,event_key,category,title,message,href)
     VALUES($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT(tenant_id,recipient_employee_id,event_key) DO NOTHING`,
    [
      input.tenantId,
      input.employeeId,
      input.eventKey,
      input.category,
      input.title,
      input.message,
      input.href,
    ],
  );
}
