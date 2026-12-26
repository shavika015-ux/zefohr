import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantDbService } from "../database/tenant-db.service.js";
import { EmployeeDocumentStorage } from "../hrms/core/employee-document-storage.js";
import type { PoolClient } from "pg";

export type ProfileActor = {
  id: string;
  tenantId: string | null;
  email: string;
  fullName: string;
  role: string;
  activeRoleCode?: string | null;
  availableRoles?: Array<{ code: string; name: string }>;
  permissionCodes?: string[];
};

const refreshHash = (value: string) => createHash("sha256").update(value).digest();
const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const validDate = (value?: string) => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value;
};
const deviceName = (agent?: string | null) => {
  if (!agent) return null;
  const browser = agent.includes("Firefox/") ? "Firefox"
    : agent.includes("Edg/") ? "Microsoft Edge"
    : agent.includes("Chrome/") ? "Chrome"
    : agent.includes("Safari/") ? "Safari" : "Browser";
  const platform = agent.includes("Windows") ? "Windows"
    : agent.includes("Macintosh") ? "macOS"
    : agent.includes("Android") ? "Android"
    : agent.includes("iPhone") || agent.includes("iPad") ? "iOS"
    : agent.includes("Linux") ? "Linux" : "";
  return [browser,platform].filter(Boolean).join(" on ") || "Browser session";
};

@Injectable()
export class ProfileService {
  constructor(
    @Inject(PlatformDatabase) private readonly parent: PlatformDatabase,
    @Inject(TenantDbService) private readonly tenant: TenantDbService,
    @Inject(EmployeeDocumentStorage) private readonly storage: EmployeeDocumentStorage,
  ) {}

  async getProfile(actor: ProfileActor) {
    const result = await this.parent.query<{
      id: string; full_name: string; email: string; phone: string | null; role: string;
      workspace_name: string | null; avatar_key: string | null; avatar_type: string | null;
      avatar_updated_at: Date | null; mfa_enabled: boolean;
      plan_name: string | null; subscription_status: string | null; end_date: Date | null;
    }>(
      `SELECT u.id,u.full_name,u.email,
              CASE WHEN u.profile_phone_updated THEN u.phone ELSE COALESCE(u.phone,a.phone) END AS phone,u.role,
              t.name AS workspace_name,u.profile_avatar_key AS avatar_key,u.profile_avatar_type AS avatar_type,
              u.updated_at AS avatar_updated_at,u.mfa_enabled,
              p.name AS plan_name,s.status AS subscription_status,
              COALESCE(s.current_period_end,s.trial_ends_at) AS end_date
       FROM users u
       LEFT JOIN accounts a ON a.id=u.account_id
       LEFT JOIN tenants t ON t.id=u.tenant_id
       LEFT JOIN subscriptions s ON s.tenant_id=u.tenant_id
       LEFT JOIN plans p ON p.code=s.plan_code
       WHERE u.id=$1`,
      [actor.id],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException("Your profile is no longer available.");

    let employee: Record<string, unknown> | null = null;
    let company: { name: string | null; legal_name: string | null; industry: null } | null = null;
    if (actor.tenantId) {
      const employment = await this.tenant.withTenantTransaction(async (client) => {
        const match = await client.query<{
          employee_code: string; job_title: string | null; department_name: string | null;
          location_name: string | null; manager_name: string | null; hire_date: string | null;
          company_name: string | null; legal_name: string | null;
        }>(
          `SELECT e.employee_code,e.job_title,d.name AS department_name,l.name AS location_name,
                  manager.full_name AS manager_name,e.hire_date::text,
                  COALESCE(c.trade_name,c.legal_name) AS company_name,c.legal_name
           FROM core_employees e
           LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           LEFT JOIN core_locations l ON l.tenant_id=e.tenant_id AND l.id=e.location_id
           LEFT JOIN core_employees manager ON manager.tenant_id=e.tenant_id AND manager.id=e.manager_id
           LEFT JOIN core_legal_entities c ON c.tenant_id=e.tenant_id AND c.id=e.company_id
           WHERE e.tenant_id=$1 AND lower(e.work_email)=lower($2)
           ORDER BY e.created_at DESC,e.id DESC LIMIT 1`,
          [actor.tenantId,actor.email],
        );
        return match.rows[0] ?? null;
      });
      if (employment) {
        employee = {
          employee_code: employment.employee_code,
          job_title: employment.job_title,
          department_name: employment.department_name,
          location_name: employment.location_name,
          manager_name: employment.manager_name,
          hire_date: employment.hire_date,
        };
        if (employment.company_name || employment.legal_name) {
          company = { name: employment.company_name, legal_name: employment.legal_name, industry: null };
        }
      }
    }

    return {
      user: {
        id: row.id,
        full_name: row.full_name,
        email: row.email,
        phone: row.phone,
        avatar_url: row.avatar_key ? `/auth/profile/avatar?v=${row.avatar_updated_at?.getTime() ?? 0}` : null,
        workspace_name: row.workspace_name,
        account_role: row.role,
        active_role: actor.role,
        active_role_code: actor.activeRoleCode ?? null,
        roles: actor.availableRoles ?? [],
        permissions: actor.permissionCodes ?? [],
        employee,
        company: actor.activeRoleCode === "super_admin" ? company : null,
        subscription: actor.activeRoleCode === "super_admin" && row.subscription_status ? {
          plan: row.plan_name,
          status: row.subscription_status,
          end_date: row.end_date?.toISOString() ?? null,
        } : null,
        mfa_enabled: row.mfa_enabled,
      },
    };
  }

  async updateProfile(actor: ProfileActor, input: { full_name?: string; phone?: string | null }, ip: string) {
    const fullName = input.full_name?.replace(/\s+/g," ").trim();
    const phone = input.phone?.replace(/\s+/g," ").trim() || null;
    if (fullName !== undefined && (fullName.length < 1 || fullName.length > 160)) {
      throw new BadRequestException("Enter a name between 1 and 160 characters.");
    }
    if (input.phone !== undefined && phone && phone.length > 40) {
      throw new BadRequestException("Enter a contact number of 40 characters or fewer.");
    }
    const result = await this.parent.transaction(async (client) => {
      const current = await client.query<{ full_name: string; phone: string | null; tenant_id: string | null }>(
        `SELECT full_name,phone,tenant_id FROM users WHERE id=$1 FOR UPDATE`,
        [actor.id],
      );
      const before = current.rows[0];
      if (!before) throw new NotFoundException("Your profile is no longer available.");
      const nextName = fullName ?? before.full_name;
      const nextPhone = input.phone === undefined ? before.phone : phone;
      await client.query(
        `UPDATE users SET full_name=$2,phone=$3,
             profile_phone_updated=profile_phone_updated OR $4,updated_at=now() WHERE id=$1`,
        [actor.id,nextName,nextPhone,input.phone !== undefined],
      );
      const changed = [
        ...(nextName !== before.full_name ? ["full_name"] : []),
        ...(nextPhone !== before.phone ? ["phone"] : []),
      ];
      if (changed.length) await this.audit(client,actor,before.tenant_id,"account.profile.updated",changed,ip);
      return true;
    });
    return result ? this.getProfile(actor) : null;
  }

  async uploadAvatar(actor: ProfileActor, bytes: Buffer, mediaType: string, ip: string) {
    const supported = mediaType === "image/png" &&
      bytes.length >= 8 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      ? "image/png"
      : mediaType === "image/jpeg" && bytes.length >= 3 &&
        bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        ? "image/jpeg" : null;
    if (!supported || bytes.length < 1 || bytes.length > 2 * 1024 * 1024) {
      throw new BadRequestException("Choose a PNG or JPEG profile photo up to 2 MB.");
    }
    const prior = await this.parent.query<{ profile_avatar_key: string | null }>(
      `SELECT profile_avatar_key FROM users WHERE id=$1`,
      [actor.id],
    );
    if (!prior.rows[0]) throw new NotFoundException("Your profile is no longer available.");
    const key = await this.storage.upload(`profile/${actor.id}/avatar`,bytes,supported);
    try {
      await this.parent.transaction(async (client) => {
        await client.query(
          `UPDATE users SET profile_avatar_key=$2,profile_avatar_type=$3,updated_at=now() WHERE id=$1`,
          [actor.id,key,supported],
        );
        await this.audit(client,actor,actor.tenantId,"account.profile.avatar_updated",["avatar"],ip);
      });
    } catch (error) {
      await this.storage.remove(key).catch(() => undefined);
      throw error;
    }
    if (prior.rows[0].profile_avatar_key) {
      await this.storage.remove(prior.rows[0].profile_avatar_key).catch(() => undefined);
    }
    return { success: true };
  }

  async avatar(actor: ProfileActor) {
    const result = await this.parent.query<{ key: string | null; media_type: string | null }>(
      `SELECT profile_avatar_key AS key,profile_avatar_type AS media_type FROM users WHERE id=$1`,
      [actor.id],
    );
    const row = result.rows[0];
    if (!row?.key || !row.media_type) throw new NotFoundException("No profile photo has been added.");
    return { bytes: await this.storage.download(row.key), mediaType: row.media_type };
  }

  async sessions(actor: ProfileActor, currentRefreshToken?: string) {
    this.requireSuperAdmin(actor);
    let currentFamily: string | null = null;
    if (currentRefreshToken) {
      const current = await this.parent.query<{ family_id: string }>(
        `SELECT family_id FROM refresh_tokens WHERE user_id=$1 AND token_hash=$2
         AND revoked_at IS NULL AND expires_at>now()`,
        [actor.id,refreshHash(currentRefreshToken)],
      );
      currentFamily = current.rows[0]?.family_id ?? null;
    }
    const result = await this.parent.query<{
      id: string; family_id: string; created_at: Date; last_seen_at: Date;
      ip_address: string | null; user_agent: string | null;
    }>(
      `SELECT DISTINCT ON (family_id) id,family_id,
               MIN(created_at) OVER(PARTITION BY family_id) AS created_at,last_seen_at,
              host(ip_address) AS ip_address,user_agent
       FROM refresh_tokens
       WHERE user_id=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()
       ORDER BY family_id,last_seen_at DESC,created_at DESC`,
      [actor.id],
    );
    return { items: result.rows.map((row) => ({
      id: row.family_id,
      current: row.family_id === currentFamily,
      created_at: row.created_at.toISOString(),
      last_seen_at: row.last_seen_at.toISOString(),
      ip_address: row.ip_address,
      device: deviceName(row.user_agent),
    })) };
  }

  async revokeSession(actor: ProfileActor, sessionId: string, currentRefreshToken: string | undefined, ip: string) {
    this.requireSuperAdmin(actor);
    if (!isUuid(sessionId)) throw new BadRequestException("The session identifier is invalid.");
    const current = currentRefreshToken ? await this.parent.query<{ family_id: string }>(
      `SELECT family_id FROM refresh_tokens WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL`,
      [actor.id,refreshHash(currentRefreshToken)],
    ) : { rows: [] };
    const family = current.rows[0]?.family_id;
    if (family === sessionId) throw new BadRequestException("Use Sign out to end your current session.");
    const revoked = await this.parent.transaction(async (client) => {
      const result = await client.query(
        `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE user_id=$1 AND family_id=$2 AND revoked_at IS NULL`,
        [actor.id,sessionId],
      );
      if (!result.rowCount) throw new NotFoundException("That active session was not found.");
      await this.audit(client,actor,actor.tenantId,"auth.session.revoked",["session"],ip);
      return result.rowCount;
    });
    return { revoked: Boolean(revoked) };
  }

  async revokeOtherSessions(actor: ProfileActor, currentRefreshToken: string | undefined, ip: string) {
    this.requireSuperAdmin(actor);
    if (!currentRefreshToken) throw new BadRequestException("The current session could not be identified.");
    const current = await this.parent.query<{ family_id: string }>(
      `SELECT family_id FROM refresh_tokens WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL`,
      [actor.id,refreshHash(currentRefreshToken)],
    );
    const currentFamily = current.rows[0]?.family_id;
    if (!currentFamily) throw new BadRequestException("The current session could not be identified.");
    const result = await this.parent.transaction(async (client) => {
      const revoked = await client.query(
        `UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,now())
         WHERE user_id=$1 AND family_id<>$2 AND revoked_at IS NULL`,
        [actor.id,currentFamily],
      );
      await this.audit(client,actor,actor.tenantId,"auth.sessions.other_sessions_revoked",
        ["sessions"],ip);
      return revoked.rowCount ?? 0;
    });
    return { revoked: result, current_session_preserved: true };
  }

  async activity(actor: ProfileActor, filter: { from?: string; to?: string; limit?: string; offset?: string }) {
    this.requireSuperAdmin(actor);
    if (!validDate(filter.from) || !validDate(filter.to) ||
        (filter.from && filter.to && filter.from > filter.to)) {
      throw new BadRequestException("Choose a valid activity date range.");
    }
    const limit = Math.min(200,Math.max(1,Number.parseInt(filter.limit ?? "20",10) || 20));
    const offset = Math.min(10_000,Math.max(0,Number.parseInt(filter.offset ?? "0",10) || 0));
    const values: unknown[] = [actor.id];
    const clauses = ["actor_user_id=$1"];
    if (filter.from) { values.push(filter.from); clauses.push(`created_at >= $${values.length}::date`); }
    if (filter.to) { values.push(filter.to); clauses.push(`created_at < ($${values.length}::date + interval '1 day')`); }
    const where = clauses.join(" AND ");
    const count = await this.parent.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM audit_log WHERE ${where}`,values,
    );
    const windowSize = limit + offset;
    const platformRows = await this.parent.query<{
      id: string; action: string; entity: string; created_at: Date; ip_address: string | null;
    }>(
      `SELECT id,action,entity,created_at,host(ip_address) AS ip_address FROM audit_log
       WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT $${values.length+1}`,
      [...values,windowSize],
    );
    const activityItems = platformRows.rows.map((row) => ({
      id:`platform-${row.id}`,action:row.action,entity:row.entity,
      created_at:row.created_at.toISOString(),ip_address:row.ip_address,
    }));
    let tenantTotal = 0;
    if (actor.tenantId) {
      const tenantItems = await this.tenant.withTenantTransaction(async (client) => {
        const available = await client.query<{ ready: boolean }>(
          `SELECT to_regclass('public.core_master_audit') IS NOT NULL AS ready`,
        );
        if (!available.rows[0]?.ready) return { total:0,items:[] as typeof activityItems };
        const tenantValues: unknown[] = [actor.tenantId,actor.id];
        const tenantClauses = ["tenant_id=$1","actor_user_id=$2"];
        if (filter.from) { tenantValues.push(filter.from); tenantClauses.push(`created_at >= $${tenantValues.length}::date`); }
        if (filter.to) { tenantValues.push(filter.to); tenantClauses.push(`created_at < ($${tenantValues.length}::date + interval '1 day')`); }
        const tenantWhere = tenantClauses.join(" AND ");
        const tenantCount = await client.query<{ total: string }>(
          `SELECT count(*)::text AS total FROM core_master_audit WHERE ${tenantWhere}`,
          tenantValues,
        );
        const tenantRows = await client.query<{
          id: string; action: string; master_key: string; created_at: Date;
        }>(
          `SELECT id,action,master_key,created_at FROM core_master_audit
           WHERE ${tenantWhere} ORDER BY created_at DESC,id DESC LIMIT $${tenantValues.length+1}`,
          [...tenantValues,windowSize],
        );
        return {
          total:Number(tenantCount.rows[0]?.total ?? 0),
          items:tenantRows.rows.map((row) => ({
            id:`tenant-${row.id}`,action:row.action,entity:row.master_key,
            created_at:row.created_at.toISOString(),ip_address:null,
          })),
        };
      });
      tenantTotal = tenantItems.total;
      activityItems.push(...tenantItems.items);
    }
    activityItems.sort((left,right) =>
      right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id));
    return {
      items: activityItems.slice(offset,offset+limit),
      total: Number(count.rows[0]?.total ?? 0)+tenantTotal, offset, limit,
    };
  }

  async signins(actor: ProfileActor, limit = 20) {
    this.requireSuperAdmin(actor);
    const result = await this.parent.query<{
      id: string; ip_address: string | null; user_agent: string | null; created_at: Date;
    }>(
      `SELECT id,host(ip_address) AS ip_address,user_agent,created_at
       FROM auth_signin_history WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2`,
      [actor.id,Math.max(1,Math.min(50,limit))],
    );
    return { items: result.rows.map((row) => ({
      id: row.id, ip_address: row.ip_address, device: deviceName(row.user_agent),
      created_at: row.created_at.toISOString(),
    })) };
  }

  private requireSuperAdmin(actor: ProfileActor) {
    if (actor.activeRoleCode !== "super_admin") {
      throw new ForbiddenException("This activity view is available only to the Super Admin role.");
    }
  }

  private async audit(client: PoolClient, actor: ProfileActor, tenantId: string | null, action: string, fields: string[], ip: string) {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,'account',$4,$5::jsonb,NULLIF($6::text,'')::inet)`,
      [actor.id,tenantId,action,actor.id,JSON.stringify({ fields }),ip || ""],
    );
  }
}
