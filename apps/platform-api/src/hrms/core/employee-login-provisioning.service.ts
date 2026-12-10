import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../../database/platform-database.js";
import { SeatService } from "../../security/seat.service.js";
import { assignTenantUserRole } from "../../security/tenant-role-provisioning.js";

export type EmployeeLoginActor = { id: string; tenantId: string | null };
type EmployeeLoginIdentity = {
  employee_code: string;
  full_name: string;
  work_email: string | null;
};

@Injectable()
export class EmployeeLoginProvisioningService {
  constructor(
    @Inject(PlatformDatabase) private readonly database: PlatformDatabase,
    @Inject(SeatService) private readonly seats: SeatService,
  ) {}

  async createPendingEmployeeLogin(
    actor: EmployeeLoginActor,
    employee: { employee_code: string; full_name: string; work_email: string },
    ip: string,
  ) {
    const tenantId = actor.tenantId;
    if (!tenantId) throw new NotFoundException("Workspace not found.");
    const email = employee.work_email.trim();
    const emailNormalized = email.toLowerCase();

    return this.database.transaction(async (client: PoolClient) => {
      const tenantResult = await client.query<{ account_id: string; name: string }>(
        "SELECT account_id,name FROM tenants WHERE id=$1 AND status='active' FOR SHARE",
        [tenantId],
      );
      const tenant = tenantResult.rows[0];
      if (!tenant) throw new NotFoundException("Workspace not found.");

      const existing = await client.query(
        "SELECT 1 FROM users WHERE email_normalized=$1 FOR UPDATE",
        [emailNormalized],
      );
      if (existing.rowCount) {
        throw new ConflictException("This work email already has a login account. Use a unique work email.");
      }

      await this.seats.assertCanAdd(client, tenantId);
      const aliasSchema = await client.query<{ ready: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='users' AND column_name='employee_code'
         ) AS ready`,
      );
      const hasEmployeeCodeColumn = aliasSchema.rows[0]?.ready === true;
      if (hasEmployeeCodeColumn) {
        const existingCode = await client.query(
          `SELECT 1 FROM users
           WHERE tenant_id=$1 AND upper(employee_code)=upper($2)
           LIMIT 1 FOR UPDATE`,
          [tenantId, employee.employee_code.trim()],
        );
        if (existingCode.rowCount) {
          throw new ConflictException("An employee login already uses this employee ID.");
        }
      }
      const created = hasEmployeeCodeColumn
        ? await client.query<{ id: string }>(
            `INSERT INTO users(account_id,tenant_id,full_name,email,email_normalized,role,status,employee_code)
             VALUES($1,$2,$3,$4,$5,'employee','pending',$6)
             RETURNING id`,
            [tenant.account_id, tenantId, employee.full_name.trim(), email, emailNormalized, employee.employee_code.trim()],
          )
        : await client.query<{ id: string }>(
            `INSERT INTO users(account_id,tenant_id,full_name,email,email_normalized,role,status)
             VALUES($1,$2,$3,$4,$5,'employee','pending')
             RETURNING id`,
            [tenant.account_id, tenantId, employee.full_name.trim(), email, emailNormalized],
          );
      const userId = created.rows[0]?.id;
      if (!userId) throw new ConflictException("The employee login account could not be created.");

      await assignTenantUserRole(client, tenantId, userId, "employee");
      await client.query(
        `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
         VALUES($1,$2,'hrms.employee.login_created','user',$3,$4::jsonb,NULLIF($5,'')::inet)`,
        [
          actor.id,
          tenantId,
          userId,
          JSON.stringify({ role: "employee", status: "pending", setup_invitation_sent: false }),
          ip,
        ],
      );

      return {
        email,
        role: "employee" as const,
        status: "pending" as const,
        has_password: false,
        setup_invitation_sent: false as const,
      };
    });
  }

  async assertWorkEmailAvailable(
    actor: EmployeeLoginActor,
    currentEmail: string | null,
    nextEmail: string | null,
    employeeCode: string,
  ) {
    const tenantId = actor.tenantId;
    if (!tenantId) return;
    const currentNormalized = currentEmail?.trim().toLowerCase() ?? "";
    const nextNormalized = nextEmail?.trim().toLowerCase() ?? "";
    if (currentNormalized === nextNormalized) return;

    const aliasSchema = await this.database.query<{ ready: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='users' AND column_name='employee_code'
       ) AS ready`,
    );
    const hasEmployeeCodeColumn = aliasSchema.rows[0]?.ready === true;
    const currentAccount = currentNormalized
      ? hasEmployeeCodeColumn
        ? await this.database.query<{ id: string }>(
            `SELECT id FROM users
             WHERE tenant_id=$1 AND (email_normalized=$2 OR upper(employee_code)=upper($3))
             ORDER BY CASE WHEN email_normalized=$2 THEN 0 ELSE 1 END
             LIMIT 2`,
            [tenantId, currentNormalized, employeeCode.trim()],
          )
        : await this.database.query<{ id: string }>(
            "SELECT id FROM users WHERE tenant_id=$1 AND email_normalized=$2 LIMIT 2",
            [tenantId, currentNormalized],
          )
      : { rows: [] as { id: string }[] };
    if (currentAccount.rows.length > 1) {
      throw new ConflictException("The employee login could not be matched safely. Contact your workspace administrator.");
    }
    const linkedUserId = currentAccount.rows[0]?.id;
    if (!nextNormalized) {
      if (linkedUserId) {
        throw new ConflictException("A work email cannot be removed while it is linked to an employee login.");
      }
      return;
    }
    const conflictingAccount = await this.database.query(
      `SELECT 1 FROM users
       WHERE email_normalized=$1 AND ($2::uuid IS NULL OR id<>$2)
       LIMIT 1`,
      [nextNormalized, linkedUserId ?? null],
    );
    if (conflictingAccount.rowCount) {
      throw new ConflictException("This work email already belongs to another login account.");
    }
  }

  async syncEmployeeLoginIdentity(
    actor: EmployeeLoginActor,
    previous: EmployeeLoginIdentity,
    employee: EmployeeLoginIdentity,
  ) {
    const tenantId = actor.tenantId;
    const previousEmail = previous.work_email?.trim() ?? "";
    const email = employee.work_email?.trim() ?? "";
    if (!tenantId || !previousEmail) return;
    const previousEmailNormalized = previousEmail.toLowerCase();

    await this.database.transaction(async (client: PoolClient) => {
      const aliasSchema = await client.query<{ ready: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='users' AND column_name='employee_code'
         ) AS ready`,
      );
      const hasEmployeeCodeColumn = aliasSchema.rows[0]?.ready === true;
      const linkedUser = hasEmployeeCodeColumn
        ? await client.query<{
            id: string;
            status: string;
            email: string;
            email_normalized: string;
            full_name: string;
            employee_code: string | null;
          }>(
            `SELECT id,status,email,email_normalized,full_name,employee_code FROM users
             WHERE tenant_id=$1 AND (
               email_normalized=$2 OR ($3<>'' AND upper(employee_code)=upper($3))
             )
             ORDER BY CASE WHEN email_normalized=$2 THEN 0 ELSE 1 END
             LIMIT 2 FOR UPDATE`,
            [tenantId, previousEmailNormalized, previous.employee_code.trim()],
          )
        : await client.query<{
            id: string;
            status: string;
            email: string;
            email_normalized: string;
            full_name: string;
            employee_code?: string | null;
          }>(
            `SELECT id,status,email,email_normalized,full_name FROM users
             WHERE tenant_id=$1 AND email_normalized=$2
             FOR UPDATE`,
            [tenantId, previousEmailNormalized],
          );
      if (linkedUser.rows.length > 1) {
        throw new ConflictException("The employee login could not be matched safely. Contact your workspace administrator.");
      }
      const user = linkedUser.rows[0];
      if (!user) return;
      if (!email) {
        throw new ConflictException("A work email cannot be removed while it is linked to an employee login.");
      }
      const emailNormalized = email.toLowerCase();

      if (emailNormalized !== user.email_normalized) {
        const conflictingAccount = await client.query(
          `SELECT 1 FROM users WHERE email_normalized=$1 AND id<>$2 LIMIT 1 FOR UPDATE`,
          [emailNormalized, user.id],
        );
        if (conflictingAccount.rowCount) {
          throw new ConflictException("This work email already belongs to another login account.");
        }
      }

      const normalizedCode = employee.employee_code.trim().toUpperCase();
      let syncEmployeeCode = hasEmployeeCodeColumn &&
        String(user.employee_code ?? "").toUpperCase() !== normalizedCode;
      if (syncEmployeeCode) {
        const conflictingCode = await client.query(
          `SELECT 1 FROM users
           WHERE tenant_id=$1 AND upper(employee_code)=upper($2) AND id<>$3
           LIMIT 1 FOR UPDATE`,
          [tenantId, employee.employee_code.trim(), user.id],
        );
        syncEmployeeCode = !conflictingCode.rowCount;
      }
      const emailChanged = user.email_normalized !== emailNormalized;
      const nameChanged = user.full_name !== employee.full_name.trim();
      const codeChanged = syncEmployeeCode;
      if (!emailChanged && user.email === email && !nameChanged && !codeChanged) return;

      const update = hasEmployeeCodeColumn
        ? await client.query(
            `UPDATE users SET
               full_name=$2,email=$3,email_normalized=$4,
               employee_code=CASE WHEN $5::boolean THEN $6 ELSE employee_code END,
               updated_at=now()
             WHERE id=$1 AND tenant_id=$7`,
            [
              user.id,
              employee.full_name.trim(),
              email,
              emailNormalized,
              syncEmployeeCode,
              employee.employee_code.trim(),
              tenantId,
            ],
          )
        : await client.query(
            `UPDATE users SET full_name=$2,email=$3,email_normalized=$4,updated_at=now()
             WHERE id=$1 AND tenant_id=$5`,
            [user.id, employee.full_name.trim(), email, emailNormalized, tenantId],
          );
      if (!update.rowCount) throw new NotFoundException("The linked employee login could not be updated.");

      if (emailChanged && user.status === "pending") {
        await client.query(
          `UPDATE otp_codes SET consumed_at=now()
           WHERE user_id=$1 AND purpose='password_setup' AND consumed_at IS NULL`,
          [user.id],
        );
      }
      await client.query(
        `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value)
         VALUES($1,$2,'hrms.employee.login_updated','user',$3,$4::jsonb)`,
        [
          actor.id,
          tenantId,
          user.id,
          JSON.stringify({
            fields: [
              ...(emailChanged || user.email !== email ? ["email"] : []),
              ...(nameChanged ? ["full_name"] : []),
              ...(codeChanged ? ["employee_code"] : []),
            ],
          }),
        ],
      );
    });
  }
}
