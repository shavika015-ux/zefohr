import { hasAnyExplicitPermission } from "../security/user-permissions.js";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { TenantDbService } from "../database/tenant-db.service.js";
import type { CoreUser } from "./core/core.service.js";
import type { MinimumWageRateInput, MinimumWageRateSetInput } from "./minimum-wage-rates.schema.js";

const admins = new Set(["owner", "admin", "hr_admin"]);
@Injectable()
export class MinimumWageRatesService {
  constructor(@Inject(TenantDbService) private readonly db: TenantDbService) {}

  list(user: CoreUser) {
    const tenant = this.tenant(user, false);
    return this.db.withTenantTransaction(async (client) => {
      const result = await client.query(
        `SELECT r.*,r.effective_from::text AS effective_from_text,r.effective_to::text AS effective_to_text,
                s.code AS state_code,s.name AS state_name,o.code AS skill_code,o.name AS skill_name
         FROM core_minimum_wage_rates r
         JOIN core_hr_states s ON s.tenant_id=r.tenant_id AND s.id=r.state_id
         JOIN core_company_setup_option_masters o ON o.id=r.skill_option_id
         WHERE r.tenant_id=$1 ORDER BY s.name,r.zone_name,o.sort_order,r.effective_from DESC,r.id`,
        [tenant],
      );
      const unset = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM core_employees e WHERE e.tenant_id=$1 AND e.status<>'terminated'
         AND to_jsonb(e)->>'skill_option_id' IS NULL`,[tenant]);
      return { items: result.rows, employees_without_skill: unset.rows[0]?.count ?? 0 };
    });
  }

  effective(user: CoreUser,input:{state_id:string;zone_name:string;skill_option_id:string;date:string}) {
    const tenant = this.tenant(user,false);
    return this.db.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `SELECT r.*,r.effective_from::text AS effective_from_text,r.effective_to::text AS effective_to_text,
                s.code AS state_code,s.name AS state_name,o.code AS skill_code,o.name AS skill_name
         FROM core_minimum_wage_rates r
         JOIN core_hr_states s ON s.tenant_id=r.tenant_id AND s.id=r.state_id
         JOIN core_company_setup_option_masters o ON o.id=r.skill_option_id
         WHERE r.tenant_id=$1 AND r.state_id=$2 AND lower(r.zone_name)=lower($3)
           AND r.skill_option_id=$4 AND r.status='active' AND r.is_verified=true
           AND r.effective_from<=$5::date AND (r.effective_to IS NULL OR r.effective_to>=$5::date)
         ORDER BY r.effective_from DESC,r.id LIMIT 2`,
        [tenant,input.state_id,input.zone_name,input.skill_option_id,input.date],
      );
      if(result.rows.length>1)throw new ConflictException("More than one verified wage rate covers this date.");
      return {item:result.rows[0]??null,date:input.date};
    });
  }

  async create(user: CoreUser, input: MinimumWageRateInput) {
    const tenant = this.tenant(user, true);
    return this.db.withTenantTransaction((client) => this.insert(client, user, tenant, input));
  }

  /** Saves every skill together. Verified rates close the open rates they replace on the day before. */
  async createSet(user: CoreUser, { rates, ...shared }: MinimumWageRateSetInput) {
    const tenant = this.tenant(user, true);
    return this.db.withTenantTransaction(async (client) => {
      const items = [];
      for (const rate of rates) {
        if (shared.is_verified) await this.endCurrent(client, user, tenant, { ...shared, ...rate });
        items.push(await this.insert(client, user, tenant, { ...shared, ...rate, status: shared.is_verified ? "active" : "draft" }));
      }
      return { items };
    });
  }

  private async insert(client: PoolClient, user: CoreUser, tenant: string, input: MinimumWageRateInput) {
    await this.validateReferences(client, tenant, input);
    if (input.status === "active") await this.assertNoOverlap(client, tenant, input);
    const result = await client.query(
      `INSERT INTO core_minimum_wage_rates
        (tenant_id,state_id,zone_name,skill_option_id,basic_rate,vda_rate,effective_from,effective_to,
         status,is_verified,source_reference,created_by,updated_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING id`,
      [tenant,input.state_id,input.zone_name,input.skill_option_id,input.basic_rate,input.vda_rate,
        input.effective_from,input.effective_to,input.status,input.is_verified,input.source_reference??null,user.id],
    );
    const id = String(result.rows[0]!.id);
    const after = await this.load(client, tenant, id);
    await this.audit(client,user,tenant,id,"created",null,after);
    return after;
  }

  private async endCurrent(client: PoolClient, user: CoreUser, tenant: string,
    input: Pick<MinimumWageRateInput, "state_id" | "zone_name" | "skill_option_id" | "effective_from">) {
    const open = await client.query<{ id: string }>(
      `SELECT id FROM core_minimum_wage_rates WHERE tenant_id=$1 AND state_id=$2 AND lower(zone_name)=lower($3)
       AND skill_option_id=$4 AND status='active' AND effective_from<$5::date AND effective_to IS NULL`,
      [tenant,input.state_id,input.zone_name,input.skill_option_id,input.effective_from],
    );
    for (const { id } of open.rows) {
      const before = await this.load(client, tenant, id, true);
      await client.query(
        `UPDATE core_minimum_wage_rates SET effective_to=$3::date-1,updated_by=$4,updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [tenant,id,input.effective_from,user.id],
      );
      await this.audit(client,user,tenant,id,"ended",before,await this.load(client, tenant, id));
    }
  }

  async update(user: CoreUser, id: string, input: MinimumWageRateInput) {
    const tenant = this.tenant(user, true);
    return this.db.withTenantTransaction(async (client) => {
      const before = await this.load(client,tenant,id,true);
      await this.validateReferences(client,tenant,input);
      if (input.status === "active") await this.assertNoOverlap(client,tenant,input,id);
      if (before.status === "active" && (input.status !== "active" || before.state_id !== input.state_id ||
        before.zone_name !== input.zone_name || before.skill_option_id !== input.skill_option_id))
        await this.assertUnused(client,tenant,before);
      await client.query(
        `UPDATE core_minimum_wage_rates SET state_id=$3,zone_name=$4,skill_option_id=$5,basic_rate=$6,
         vda_rate=$7,effective_from=$8,effective_to=$9,status=$10,is_verified=$11,source_reference=$12,
         updated_by=$13,updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [tenant,id,input.state_id,input.zone_name,input.skill_option_id,input.basic_rate,input.vda_rate,
          input.effective_from,input.effective_to,input.status,input.is_verified,input.source_reference??null,user.id],
      );
      const after = await this.load(client,tenant,id);
      await this.audit(client,user,tenant,id,"updated",before,after);
      return after;
    });
  }

  async deactivate(user: CoreUser, id: string) {
    const tenant = this.tenant(user,true);
    return this.db.withTenantTransaction(async (client) => {
      const before = await this.load(client,tenant,id,true);
      if (before.status === "inactive") return before;
      if (before.status === "active") await this.assertUnused(client,tenant,before);
      await client.query(
        "UPDATE core_minimum_wage_rates SET status='inactive',updated_by=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2",
        [tenant,id,user.id],
      );
      const after = await this.load(client,tenant,id);
      await this.audit(client,user,tenant,id,"deactivated",before,after);
      return after;
    });
  }

  private tenant(user: CoreUser, write: boolean) {
    if (!user.tenantId || (write && !admins.has(user.role) &&
      !hasAnyExplicitPermission(user, ["hrms.masters.create", "hrms.masters.edit", "hrms.masters.deactivate"])) ||
      (!write && !admins.has(user.role) && !user.permissionCodes?.some((code) => code.startsWith("hrms.masters."))))
      throw new ForbiddenException("You do not have permission to manage minimum-wage rates.");
    return user.tenantId;
  }

  private async validateReferences(client: PoolClient, tenant: string, input: MinimumWageRateInput) {
    const state = await client.query(
      "SELECT 1 FROM core_hr_states WHERE tenant_id=$1 AND id=$2 AND status='active'",
      [tenant,input.state_id],
    );
    const skill = await client.query(
      `SELECT 1 FROM core_company_setup_option_masters
       WHERE id=$1 AND master_key='company-setup:minimum-wages:skill' AND is_active=true
         AND (tenant_id IS NULL OR tenant_id=$2)`,
      [input.skill_option_id,tenant],
    );
    if (!state.rowCount || !skill.rowCount)
      throw new BadRequestException("Choose an active state and skill from the setup masters.");
  }

  /** The last rate of a zone that has not ended stays while a location in that state is assigned to the zone. */
  private async assertUnused(client: PoolClient,tenant: string,rate: Record<string, unknown>) {
    const used = await client.query<{ name: string }>(
      `SELECT l.name FROM core_locations l
       LEFT JOIN core_company_setup_settings s ON s.tenant_id=l.tenant_id AND s.step_key='locations'
       WHERE l.tenant_id=$1 AND l.archived_at IS NULL AND lower(btrim(l.state))=lower(btrim($2))
         AND lower(btrim(COALESCE(NULLIF(s.data->'by_location'->(l.id::text)->>'zone',''),to_jsonb(l)->>'minimum_wage_zone')))=lower(btrim($3))
         AND NOT EXISTS (SELECT 1 FROM core_minimum_wage_rates r WHERE r.tenant_id=$1 AND r.state_id=$4
           AND lower(r.zone_name)=lower($3) AND r.status='active' AND r.id<>$5
           AND (r.effective_to IS NULL OR r.effective_to>=CURRENT_DATE))
         AND ($6::date IS NULL OR $6::date>=CURRENT_DATE)
       ORDER BY l.name`,
      [tenant,rate.state_name,rate.zone_name,rate.state_id,rate.id,rate.effective_to_text??null],
    );
    if (used.rows.length) throw new ConflictException(
      `This is the last active rate for ${rate.zone_name}, which is used by ${used.rows.map((row) => row.name).join(", ")}. Choose another zone for it in Locations first.`);
  }

  private async assertNoOverlap(client: PoolClient,tenant: string,input: MinimumWageRateInput,excludeId?: string) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      [`${tenant}:${input.state_id}:${input.zone_name.toLowerCase()}:${input.skill_option_id}`]);
    const conflict = await client.query(
      `SELECT id FROM core_minimum_wage_rates WHERE tenant_id=$1 AND state_id=$2
       AND lower(zone_name)=lower($3) AND skill_option_id=$4 AND status='active'
       AND id IS DISTINCT FROM $7::uuid
       AND (effective_to IS NULL OR effective_to >= $5::date)
       AND ($6::date IS NULL OR effective_from <= $6::date) LIMIT 1`,
      [tenant,input.state_id,input.zone_name,input.skill_option_id,input.effective_from,input.effective_to,excludeId??null],
    );
    if (conflict.rowCount) throw new ConflictException("An active minimum-wage rate already overlaps this period.");
  }

  private async load(client: PoolClient,tenant: string,id: string,lock=false) {
    const result = await client.query(
      `SELECT r.*,r.effective_from::text AS effective_from_text,r.effective_to::text AS effective_to_text,
              s.code AS state_code,s.name AS state_name,o.code AS skill_code,o.name AS skill_name
       FROM core_minimum_wage_rates r JOIN core_hr_states s ON s.tenant_id=r.tenant_id AND s.id=r.state_id
       JOIN core_company_setup_option_masters o ON o.id=r.skill_option_id
       WHERE r.tenant_id=$1 AND r.id=$2${lock?" FOR UPDATE OF r":""}`,
      [tenant,id],
    );
    if (!result.rowCount) throw new NotFoundException("Minimum-wage rate not found.");
    return result.rows[0]!;
  }

  private async audit(client: PoolClient,user: CoreUser,tenant: string,id: string,action: string,before: unknown,after: unknown) {
    await client.query(
      `INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
       VALUES($1,'minimum-wage-rates',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenant,id,user.id,action,["state_id","zone_name","skill_option_id","basic_rate","vda_rate","effective_from","effective_to","status","is_verified","source_reference"],
        JSON.stringify(before??null),JSON.stringify(after)],
    );
  }
}
