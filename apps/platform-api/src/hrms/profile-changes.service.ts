import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantDbService } from "../database/tenant-db.service.js";
import { hasExplicitPermission } from "../security/user-permissions.js";
import type { CoreUser } from "./core/core.service.js";
import { decryptEmployeeSection, encryptEmployeeSection } from "./core/employee-detail-sections.crypto.js";
import { decryptEmployeeIdentifiers, encryptEmployeeIdentifiers } from "./core/employee-sensitive-crypto.js";
import { createEmployeeNotification } from "./notifications/notification-events.js";
import { loadPortalRules } from "./payroll/portal-rules.js";

const text = (max: number) => z.string().trim().min(1).max(max);
const bank = z.object({
  account_holder: text(160), bank_name: text(120), branch: z.string().trim().max(120).transform((value) => value || null).nullable().optional(),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter the 11-character IFSC, such as HDFC0001234."),
  account_number: z.string().trim().regex(/^[0-9]{6,18}$/, "Enter the account number, 6 to 18 digits."),
}).strict();
const pan = z.object({ pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Enter the 10-character PAN, such as ABCDE1234F.") }).strict();
const address = z.object({
  applies_to: z.enum(["current", "permanent", "both"]),
  address: text(500), city: text(120), state: text(120), postal_code: text(20),
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Enter the two-letter country code, such as IN."),
}).strict();
export const profileChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("bank"), values: bank }).strict(),
  z.object({ kind: z.literal("pan"), values: pan }).strict(),
  z.object({ kind: z.literal("address"), values: address }).strict(),
]);
export const profileChangeListSchema = z.object({ status: z.enum(["pending", "approved", "rejected"]).default("pending") }).strict();
export const profileChangeDecisionSchema = z.object({
  status: z.enum(["approved", "rejected"]), comment: z.string().trim().max(1000).nullable().optional().transform((value) => value || null),
}).strict();
export type ProfileChange = z.infer<typeof profileChangeSchema>;
type Kind = ProfileChange["kind"];
type Secret = { encrypted_data: string; encryption_nonce: Buffer; encryption_tag: Buffer; encryption_key_id: string };

const hrRoles = new Set(["owner", "admin", "hr_admin"]);
const kindName: Record<Kind, string> = { bank: "bank account", pan: "PAN", address: "address" };
const addressName = { current: "Current address", permanent: "Permanent address", both: "Current and permanent address" };
const last4 = (value: string) => `•••• ${value.slice(-4)}`;
/** What stays readable after the values are removed. */
const summaryOf = (change: ProfileChange) => (change.kind === "bank" ? `${change.values.bank_name} ${last4(change.values.account_number)}`
  : change.kind === "pan" ? `PAN ${last4(change.values.pan)}` : `${addressName[change.values.applies_to]}, ${change.values.city}`).slice(0, 200);

@Injectable()
export class ProfileChangesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  my(user: CoreUser) {
    return this.inTenant(user, async (client, tenantId) => {
      const me = await this.linked(client, tenantId, user);
      const rules = await loadPortalRules(client, tenantId);
      const items = await client.query(
        `SELECT id,kind,status,summary,comment,created_at,decided_at FROM core_profile_change_requests
         WHERE tenant_id=$1 AND employee_id=$2 ORDER BY created_at DESC,id LIMIT 20`, [tenantId, me.id]);
      const account = await this.savedBank(client, tenantId, me.id);
      const identifiers = await this.savedIdentifiers(client, tenantId, me.id);
      // Only the last digits, so a shared screen never shows the full numbers.
      return {
        open: rules.portal_enabled && rules.profile_changes,
        saved: {
          bank: typeof account.account_number === "string" && account.account_number
            ? [account.bank_name, last4(account.account_number)].filter(Boolean).join(" ") : null,
          pan: identifiers.pan ? last4(identifiers.pan) : null,
        },
        items: items.rows,
      };
    });
  }

  async create(user: CoreUser, change: ProfileChange, ip: string) {
    const id = randomUUID();
    await this.inTenant(user, async (client, tenantId) => {
      const me = await this.linked(client, tenantId, user);
      const rules = await loadPortalRules(client, tenantId);
      if (!rules.portal_enabled || !rules.profile_changes) throw new ForbiddenException("Your company does not take these changes here. Contact HR.");
      const secret = encryptEmployeeSection(tenantId, me.id, `change:${id}`, change.values);
      await client.query(
        `INSERT INTO core_profile_change_requests
           (tenant_id,id,employee_id,kind,summary,encrypted_data,encryption_nonce,encryption_tag,encryption_key_id,requested_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [tenantId, id, me.id, change.kind, summaryOf(change), secret.ciphertext, secret.nonce, secret.tag, secret.key_id, user.id],
      ).catch((error) => {
        if ((error as { code?: string }).code === "23505") throw new ConflictException(`A ${kindName[change.kind]} change is already waiting for HR. Withdraw it first to send another.`);
        throw error;
      });
    });
    await this.audit(user, "hrms.employee.change_requested", id, { kind: change.kind }, ip);
    return { id };
  }

  async withdraw(user: CoreUser, id: string, ip: string) {
    await this.inTenant(user, async (client, tenantId) => {
      const me = await this.linked(client, tenantId, user);
      const result = await client.query(
        `UPDATE core_profile_change_requests SET status='withdrawn',decided_by=$4,decided_at=now(),
           encrypted_data=NULL,encryption_nonce=NULL,encryption_tag=NULL,encryption_key_id=NULL
         WHERE tenant_id=$1 AND id=$2 AND employee_id=$3 AND status='pending'`, [tenantId, id, me.id, user.id]);
      if (!result.rowCount) throw new NotFoundException("This request is no longer waiting.");
    });
    await this.audit(user, "hrms.employee.change_withdrawn", id, {}, ip);
    return { withdrawn: true };
  }

  list(user: CoreUser, status: "pending" | "approved" | "rejected") {
    this.requireHr(user);
    return this.inTenant(user, async (client, tenantId) => {
      const result = await client.query(
        `SELECT r.*,e.full_name,e.employee_code,e.work_email FROM core_profile_change_requests r
         JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
         WHERE r.tenant_id=$1 AND r.status=$2 ORDER BY r.created_at DESC,r.id LIMIT 100`, [tenantId, status]);
      return { items: result.rows.map((row) => ({
        id: row.id, kind: row.kind as Kind, status: row.status, summary: row.summary, comment: row.comment,
        full_name: row.full_name, employee_code: row.employee_code, created_at: row.created_at, decided_at: row.decided_at,
        is_own: this.isOwn(user, row),
        // HR compares these with the cheque or card before approving.
        values: row.status === "pending" ? this.open(tenantId, row) : null,
      })) };
    });
  }

  async decide(user: CoreUser, id: string, input: z.infer<typeof profileChangeDecisionSchema>, ip: string) {
    this.requireHr(user);
    const decided = await this.inTenant(user, async (client, tenantId) => {
      const found = await client.query(
        `SELECT r.*,e.work_email,e.status AS employee_status FROM core_profile_change_requests r
         JOIN core_employees e ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
         WHERE r.tenant_id=$1 AND r.id=$2 FOR UPDATE OF r,e`, [tenantId, id]);
      const row = found.rows[0];
      if (!row) throw new NotFoundException("Request not found.");
      if (row.status !== "pending") throw new ConflictException("This request has already been decided or withdrawn.");
      if (this.isOwn(user, row)) throw new ForbiddenException("Another HR administrator must decide your own request.");
      const employeeId = String(row.employee_id), kind = row.kind as Kind;
      if (input.status === "approved") await this.apply(client, tenantId, employeeId, user.id, { kind, values: this.open(tenantId, row) } as ProfileChange);
      await client.query(
        `UPDATE core_profile_change_requests SET status=$3,comment=$4,decided_by=$5,decided_at=now(),
           encrypted_data=NULL,encryption_nonce=NULL,encryption_tag=NULL,encryption_key_id=NULL
         WHERE tenant_id=$1 AND id=$2`, [tenantId, id, input.status, input.comment, user.id]);
      await createEmployeeNotification(client, {
        tenantId, employeeId, eventKey: `profile-change:${id}`, category: "profile",
        title: `Your ${kindName[kind]} change was ${input.status}`,
        message: input.status === "approved" ? "HR approved the change and updated your record." : "HR did not approve the change. Open your profile to see the reason.",
        href: "/profile?tab=profile",
      });
      return { kind, employeeId };
    });
    await this.audit(user, `hrms.employee.change_${input.status}`, id, { kind: decided.kind, employee_id: decided.employeeId }, ip);
    return { id, status: input.status };
  }

  /** Runs in the same transaction as the decision, so a request is never approved without the change. */
  private async apply(client: PoolClient, tenantId: string, employeeId: string, userId: string, change: ProfileChange) {
    if (change.kind === "pan") {
      const saved = await this.savedIdentifiers(client, tenantId, employeeId);
      const secret = encryptEmployeeIdentifiers(tenantId, employeeId, { ...saved, pan: change.values.pan });
      await client.query(
        `UPDATE core_employees SET government_id_encrypted=$3,government_id_nonce=$4,government_id_tag=$5,government_id_key_id=$6,updated_at=now()
         WHERE tenant_id=$1 AND id=$2`, [tenantId, employeeId, secret.ciphertext, secret.nonce, secret.tag, secret.key_id]);
    } else if (change.kind === "bank") {
      const saved = await this.savedBank(client, tenantId, employeeId);
      const secret = encryptEmployeeSection(tenantId, employeeId, "bank_details", { ...saved, ...change.values, branch: change.values.branch ?? null });
      await client.query(
        `INSERT INTO core_employee_detail_sections
           (tenant_id,employee_id,section_key,data,encrypted_data,encryption_nonce,encryption_tag,encryption_key_id,created_by,updated_by)
         VALUES($1,$2,'bank_details','{}'::jsonb,$3,$4,$5,$6,$7,$7)
         ON CONFLICT(tenant_id,employee_id,section_key) DO UPDATE SET data=EXCLUDED.data,encrypted_data=EXCLUDED.encrypted_data,
           encryption_nonce=EXCLUDED.encryption_nonce,encryption_tag=EXCLUDED.encryption_tag,encryption_key_id=EXCLUDED.encryption_key_id,
           updated_by=EXCLUDED.updated_by,updated_at=now()`,
        [tenantId, employeeId, secret.ciphertext, secret.nonce, secret.tag, secret.key_id, userId]);
    } else {
      const { applies_to: applies, ...value } = change.values;
      const sets = (["current", "permanent"] as const).filter((part) => applies === "both" || applies === part)
        .map((part) => `${part}_address=$4,${part}_city=$5,${part}_state=$6,${part}_postal_code=$7,${part}_country_code=$8`);
      await client.query(
        `UPDATE core_employees SET ${sets.join(",")},permanent_same_as_current=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [tenantId, employeeId, applies === "both", value.address, value.city, value.state, value.postal_code, value.country_code]);
    }
  }

  private open(tenantId: string, row: Record<string, unknown>) {
    return decryptEmployeeSection(tenantId, String(row.employee_id), `change:${row.id}`, row as unknown as Secret);
  }

  private async savedBank(client: PoolClient, tenantId: string, employeeId: string): Promise<Record<string, unknown>> {
    const row = (await client.query(
      `SELECT encrypted_data,encryption_nonce,encryption_tag,encryption_key_id FROM core_employee_detail_sections
       WHERE tenant_id=$1 AND employee_id=$2 AND section_key='bank_details'`, [tenantId, employeeId])).rows[0];
    return row?.encrypted_data ? decryptEmployeeSection(tenantId, employeeId, "bank_details", row) : {};
  }

  private async savedIdentifiers(client: PoolClient, tenantId: string, employeeId: string) {
    const row = (await client.query(
      `SELECT government_id_encrypted AS ciphertext,government_id_nonce AS nonce,government_id_tag AS tag,government_id_key_id AS key_id
       FROM core_employees WHERE tenant_id=$1 AND id=$2`, [tenantId, employeeId])).rows[0];
    return row?.ciphertext ? decryptEmployeeIdentifiers(tenantId, employeeId, row) : { pan: null, aadhaar: null };
  }

  private isOwn(user: CoreUser, row: Record<string, unknown>) {
    return row.requested_by === user.id || String(row.work_email ?? "").toLowerCase() === user.email?.trim().toLowerCase();
  }

  private requireHr(user: CoreUser) {
    if (!hrRoles.has(user.role) && !hasExplicitPermission(user, "hrms.employees.edit")) throw new ForbiddenException("Only HR administrators can review these changes.");
  }

  private inTenant<T>(user: CoreUser, work: (client: PoolClient, tenantId: string) => Promise<T>) {
    const tenantId = user.tenantId;
    if (!tenantId) throw new ForbiddenException("A workspace account is required.");
    return this.tenantDb.withTenantTransaction(async (client) => {
      const ready = await client.query("SELECT to_regclass('public.core_profile_change_requests') IS NOT NULL AS ready");
      if (!ready.rows[0]?.ready) throw new ServiceUnavailableException("Profile change requests are waiting for the workspace database update.");
      return work(client, tenantId);
    });
  }

  /** The employee is always resolved from the login, never taken from the request. */
  private async linked(client: PoolClient, tenantId: string, user: CoreUser) {
    const result = user.email ? await client.query<{ id: string }>(
      "SELECT id FROM core_employees WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated' ORDER BY id LIMIT 2",
      [tenantId, user.email.trim()]) : { rows: [] };
    if (result.rows.length !== 1) throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    return result.rows[0]!;
  }

  private async audit(user: CoreUser, action: string, id: string, value: unknown, ip: string) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,'profile_change_request',$4,$5::jsonb,NULLIF($6,'')::inet)`,
      [user.id, user.tenantId, action, id, JSON.stringify(value), ip]);
  }
}
