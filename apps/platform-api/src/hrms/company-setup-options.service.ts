import { hasAnyExplicitPermission } from "../security/user-permissions.js";
import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Optional,
  NotFoundException, ServiceUnavailableException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";
import { TenantDbService } from "../database/tenant-db.service.js";
import type { CoreUser } from "./core/core.service.js";
import { setupSteps } from "./company-setup.schema.js";
import { companySetupOptionSchema } from "./company-setup-options.schema.js";

const adminRoles = new Set(["owner", "admin", "hr_admin"]);
const keyPattern = /^[a-z][a-z0-9-]{1,39}$/;
const fieldPattern = /^[a-z][a-z0-9_-]{0,79}$/;
const masterKey = (step: string, field: string) => `company-setup:${step}:${field}`;

@Injectable()
export class CompanySetupOptionsService {
  constructor(
    @Inject(TenantDbService) private readonly db: TenantDbService,
    @Optional() @Inject(PlatformDatabase) private readonly platform?: PlatformDatabase,
  ) {}

  async options(user: CoreUser) {
    const tenant = this.tenant(user, false);
    return this.db.withTenantTransaction(async (client) => {
      await this.ready(client);
      const result = await client.query(
        `SELECT id,master_key,code,name,description,sort_order,is_active,is_system
         FROM core_company_setup_option_masters
         WHERE (tenant_id IS NULL OR tenant_id=$1) AND is_active=true
         ORDER BY master_key,sort_order,name,id`,
        [tenant],
      );
      const system = await this.platformOptions();
      return {
        items: [...this.withPlatformOverrides(result.rows, system.items), ...this.generatedMonths()],
        systemSettingsReady: system.ready,
      };
    });
  }

  async list(user: CoreUser, step: string, field: string) {
    const tenant = this.tenant(user, false);
    if (!(setupSteps as readonly string[]).includes(step) || !fieldPattern.test(field))
      throw new BadRequestException("Choose a valid Company Setup option list.");
    const key = masterKey(step, field);
    return this.db.withTenantTransaction(async (client) => {
      await this.ready(client);
      const result = await client.query(
        `SELECT id,master_key,code,name,description,sort_order,is_active,is_system
         FROM core_company_setup_option_masters
         WHERE master_key=$1 AND (tenant_id IS NULL OR tenant_id=$2) AND is_active=true
         ORDER BY sort_order,name,id`,
        [key, tenant],
      );
      const system = await this.platformOptions(key);
      return { items: this.withPlatformOverrides(result.rows, system.items), systemSettingsReady: system.ready };
    });
  }

  async validateSelections(client: PoolClient, tenant: string, step: string, data: Record<string, unknown>) {
    await this.ready(client);
    const catalog = await client.query(
      `SELECT master_key,id FROM core_company_setup_option_masters
       WHERE tenant_id IS NULL OR tenant_id=$1`,
      [tenant],
    );
    const idsByKey = new Map<string, Set<string>>();
    for (const row of catalog.rows) {
      const values = idsByKey.get(String(row.master_key)) ?? new Set<string>();
      values.add(String(row.id));
      idsByKey.set(String(row.master_key), values);
    }
    const shared = await this.platformOptions();
    for (const row of shared.items) {
      const values = idsByKey.get(String(row.master_key)) ?? new Set<string>();
      values.add(String(row.id));
      idsByKey.set(String(row.master_key), values);
    }
    const visit = (value: unknown) => {
      if (Array.isArray(value)) { for (const item of value) visit(item); return; }
      if (!value || typeof value !== "object") return;
      for (const [field, child] of Object.entries(value)) {
        if (fieldPattern.test(field) && typeof child === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(child)) {
          const ids = idsByKey.get(masterKey(step, field));
          if (ids && !ids.has(child)) throw new BadRequestException(`Select a valid option for ${field}.`);
        }
        visit(child);
      }
    };
    visit(data);
  }

  async selectedName(client: PoolClient, tenant: string, step: string, field: string, value: unknown) {
    if (typeof value !== "string") return value == null ? "" : String(value);
    const result = await client.query(
      `SELECT name FROM core_company_setup_option_masters
       WHERE id::text=$1 AND master_key=$2 AND (tenant_id IS NULL OR tenant_id=$3)`,
      [value, masterKey(step, field), tenant],
    );
    if (result.rows[0]?.name) return String(result.rows[0].name);
    const shared = await this.platformOptions(masterKey(step, field));
    return String(shared.items.find((item) => String(item.id) === value)?.name ?? value);
  }

  private async platformOptions(masterKey?: string) {
    if (!this.platform?.isConfigured) return { items: [] as Array<Record<string, unknown>>, ready: false };
    const ready = await this.platform.query<{ ready: boolean }>(
      "SELECT to_regclass('public.platform_company_setup_options') IS NOT NULL AS ready",
    );
    if (!ready.rows[0]?.ready) return { items: [] as Array<Record<string, unknown>>, ready: false };
    const result = await this.platform.query(
      `SELECT id,master_key,code,name,description,sort_order,is_active,true AS is_system
       FROM platform_company_setup_options
       WHERE ($1::text IS NULL OR master_key=$1)
       ORDER BY master_key,sort_order,name,id`,
      [masterKey ?? null],
    );
    return { items: result.rows as Array<Record<string, unknown>>, ready: true };
  }

  private withPlatformOverrides(
    local: Array<Record<string, unknown>>,
    shared: Array<Record<string, unknown>>,
  ) {
    const sharedKeys = new Set(shared.map((row) => `${row.master_key}:${row.code}`));
    const visibleLocal = local.filter((row) =>
      row.is_system !== true || !sharedKeys.has(`${row.master_key}:${row.code}`),
    );
    return [
      ...visibleLocal,
      ...shared.filter((row) => row.is_active === true),
    ];
  }

  async create(user: CoreUser, step: string, field: string, body: unknown) {
    const tenant = this.tenant(user, true);
    const key = this.assertKey(step, field);
    const input = companySetupOptionSchema.parse(body);
    return this.db.withTenantTransaction(async (client) => {
      await this.ready(client);
      const result = await client.query(
        `INSERT INTO core_company_setup_option_masters
          (tenant_id,master_key,code,name,description,sort_order,is_active,is_system,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,false,$8,$8) RETURNING *`,
        [tenant, key, input.code, input.name, input.description ?? null, input.sort_order, input.is_active, user.id],
      );
      const row = result.rows[0]!;
      await this.audit(client, user, tenant, row.id, "created", null, row);
      return row;
    }).catch((error) => this.map(error));
  }

  async update(user: CoreUser, id: string, body: unknown) {
    const tenant = this.tenant(user, true);
    const input = companySetupOptionSchema.parse(body);
    return this.db.withTenantTransaction(async (client) => {
      await this.ready(client);
      const before = await this.ownedOption(client, tenant, id);
      const result = await client.query(
        `UPDATE core_company_setup_option_masters
         SET code=$3,name=$4,description=$5,sort_order=$6,is_active=$7,updated_by=$8,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND is_system=false RETURNING *`,
        [tenant, id, input.code, input.name, input.description ?? null, input.sort_order, input.is_active, user.id],
      );
      const after = result.rows[0]!;
      if (before.is_active && !after.is_active) await this.assertUnused(client, tenant, id);
      await this.audit(client, user, tenant, id, "updated", before, after);
      return after;
    }).catch((error) => this.map(error));
  }

  async deactivate(user: CoreUser, id: string) {
    const tenant = this.tenant(user, true);
    return this.db.withTenantTransaction(async (client) => {
      await this.ready(client);
      const before = await this.ownedOption(client, tenant, id);
      await this.assertUnused(client, tenant, id);
      if (!before.is_active) return before;
      const after = (await client.query(
        `UPDATE core_company_setup_option_masters SET is_active=false,updated_by=$3,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND is_system=false RETURNING *`,
        [tenant, id, user.id],
      )).rows[0]!;
      await this.audit(client, user, tenant, id, "deactivated", before, after);
      return after;
    }).catch((error) => this.map(error));
  }

  private tenant(user: CoreUser, write: boolean) {
    if (!user.tenantId) throw new ForbiddenException("Choose a company workspace first.");
    if (write && !adminRoles.has(user.role) &&
      !hasAnyExplicitPermission(user, ["hrms.masters.create", "hrms.masters.edit", "hrms.masters.deactivate"]))
      throw new ForbiddenException("Only company administrators can change Company Setup options.");
    if (!write && !adminRoles.has(user.role) &&
      !user.permissionCodes?.some((permission) => permission.startsWith("hrms.masters.")))
      throw new ForbiddenException("You do not have access to Company Setup options.");
    return user.tenantId;
  }

  private assertKey(step: string, field: string) {
    if (!(setupSteps as readonly string[]).includes(step) || !fieldPattern.test(field))
      throw new BadRequestException("Choose a valid Company Setup option list.");
    return masterKey(step, field);
  }

  private generatedMonths() {
    const items: Array<Record<string, unknown>> = [];
    const now = new Date();
    const ranges: Array<[string, number, number]> = [
      ["details", -9, 6],
      ["pay-cycle", -2, 8],
      // Reaches back to April of the tax year for any month offered as the last month paid.
      ["ytd-import", -20, 6],
    ];
    for (const [step, from, to] of ranges) {
      const fields = step === "details" ? ["last_month_paid", "first_pay_run"]
        : step === "ytd-import" ? ["covered_from"] : ["first_pay_run"];
      for (const field of fields) {
        for (let offset = from; offset <= to; offset++) {
          const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
          const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
          items.push({
            id: `generated-${value}`, master_key: masterKey(step, field), code: value,
            name: date.toLocaleDateString("en-IN", { month: "long", year: "numeric" }),
            description: null, sort_order: offset - from, is_active: true, is_system: true,
          });
        }
      }
    }
    return items;
  }

  private async ready(client: PoolClient) {
    const result = await client.query(
      "SELECT to_regclass('public.core_company_setup_option_masters') IS NOT NULL AS ready",
    );
    if (!result.rows[0]?.ready)
      throw new ServiceUnavailableException("Company Setup option masters need the approved workspace database update.");
  }

  private async ownedOption(client: PoolClient, tenant: string, id: string) {
    const result = await client.query(
      "SELECT * FROM core_company_setup_option_masters WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
      [tenant, id],
    );
    if (!result.rowCount) throw new NotFoundException("Company Setup option not found.");
    if (result.rows[0]!.is_system) throw new ForbiddenException("System Company Setup options are read-only.");
    return result.rows[0]!;
  }

  private async assertUnused(client: PoolClient, tenant: string, id: string) {
    const used = await client.query(
      `SELECT 1 FROM core_company_setup_settings
       WHERE tenant_id=$1 AND data::text LIKE $2 LIMIT 1`,
      [tenant, `%${id}%`],
    );
    if (used.rowCount) throw new ConflictException("This option is selected in saved Company Setup settings.");
  }

  private async audit(client: PoolClient, user: CoreUser, tenant: string, id: string,
    action: string, before: unknown, after: unknown) {
    await client.query(
      `INSERT INTO core_master_audit
        (tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
       VALUES($1,'company-setup-options',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenant, id, user.id, action, ["code", "name", "description", "sort_order", "is_active"],
        JSON.stringify(before ?? null), JSON.stringify(after)],
    );
  }

  private map(error: unknown): never {
    const code = (error as { code?: string })?.code;
    if (code === "23505") throw new ConflictException("An option with this code already exists in this list.");
    if (code === "42P01" || code === "42703") throw new ServiceUnavailableException("Company Setup option masters are not ready.");
    if (code === "23514" || code === "42501") throw new BadRequestException("The Company Setup option did not pass workspace validation.");
    throw error;
  }
}
