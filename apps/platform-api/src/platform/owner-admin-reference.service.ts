import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";
type PlatformAdminUser = { id: string; tenantId: string | null; role: string };

export type GeoKind = "countries" | "states" | "cities" | "zones" | "time_zones";
export type GeoInput = {
  code: string;
  name: string;
  status: "active" | "inactive";
  country_id?: string;
  state_id?: string;
};
export type HolidayTemplateInput = {
  state_id: string | null;
  calendar_year: number;
  name: string;
  optional_holiday_limit: number;
  change_note: string;
  holidays: Array<{
    holiday_date: string;
    name: string;
    kind: "public" | "optional";
    source_reference: string | null;
  }>;
};

const geoTables: Record<GeoKind, string> = {
  countries: "platform_geo_countries",
  states: "platform_geo_states",
  cities: "platform_geo_cities",
  zones: "platform_minimum_wage_zones",
  time_zones: "platform_time_zones",
};
const parentField: Partial<Record<GeoKind, "country_id" | "state_id">> = {
  states: "country_id", cities: "state_id", zones: "state_id",
};
const labels: Record<GeoKind, string> = {
  countries: "country", states: "state", cities: "city", zones: "minimum wage zone",
  time_zones: "time zone",
};

function requirePlatformAdmin(user: PlatformAdminUser) {
  if (!user.tenantId) {
    if (user.role !== "platform_admin") throw new ForbiddenException("Only platform administrators can manage these system settings.");
    return;
  }
  throw new ForbiddenException("Choose the tenantless platform administrator account.");
}

@Injectable()
export class OwnerAdminReferenceService {
  constructor(@Inject(PlatformDatabase) private readonly database: PlatformDatabase) {}

  async listGeography(user: PlatformAdminUser, kind: GeoKind, parentId?: string) {
    requirePlatformAdmin(user);
    const parent = parentField[kind];
    if (parent && !parentId) throw new BadRequestException(`Select a ${parent === "country_id" ? "country" : "state"} first.`);
    const table = geoTables[kind];
    let sql: string;
    let values: unknown[] = [];
    if (kind === "countries" || kind === "time_zones") {
      sql = `SELECT g.* FROM ${table} g ORDER BY g.name,g.code`;
    } else if (kind === "states") {
      sql = `SELECT g.*,p.name AS country_name,p.code AS country_code,
               (SELECT count(*)::int FROM platform_geo_cities c WHERE c.state_id=g.id) AS cities_count,
               (SELECT count(*)::int FROM platform_minimum_wage_zones z WHERE z.state_id=g.id) AS zones_count
             FROM ${table} g JOIN platform_geo_countries p ON p.id=g.country_id
             WHERE g.country_id=$1 ORDER BY g.name,g.code`;
      values = [parentId];
    } else {
      sql = `SELECT g.*,p.name AS state_name,p.code AS state_code,
               c.name AS country_name,c.code AS country_code
             FROM ${table} g JOIN platform_geo_states p ON p.id=g.state_id
             JOIN platform_geo_countries c ON c.id=p.country_id
             WHERE g.state_id=$1 ORDER BY g.name,g.code`;
      values = [parentId];
    }
    try {
      const result = await this.database.query(sql, values);
      return { items: result.rows };
    } catch (error) {
      this.mapStorageError(error);
    }
  }

  async createGeography(user: PlatformAdminUser, kind: GeoKind, input: GeoInput) {
    requirePlatformAdmin(user);
    this.validateGeography(kind, input);
    const table = geoTables[kind];
    const parent = parentField[kind];
    return this.database.transaction(async (client) => {
      if (parent) {
        const parentId = input[parent];
        if (!parentId) throw new BadRequestException("Select an active parent record.");
        const parentTable = parent === "country_id" ? "platform_geo_countries" : "platform_geo_states";
        const found = await client.query(`SELECT id FROM ${parentTable} WHERE id=$1 AND status='active' FOR SHARE`, [parentId]);
        if (!found.rowCount) throw new ConflictException("Choose an active parent record.");
      }
      const columns = parent ? `${parent},` : "";
      const values: unknown[] = parent
        ? [input[parent]!,input.code.trim(),input.name.trim(),input.status,user.id]
        : [input.code.trim(),input.name.trim(),input.status,user.id];
      const valueList = parent ? "$1,$2,$3,$4,$5,$5" : "$1,$2,$3,$4,$4";
      const result = await client.query(
        `INSERT INTO ${table}(${columns}code,name,status,created_by,updated_by)
         VALUES(${valueList})
         RETURNING *`,
        values,
      );
      const row = result.rows[0]!;
      await this.audit(client,user.id,`platform.geography.${kind}.created`,kind,String(row.id),null,row);
      return row;
    }).catch((error: unknown) => this.mapStorageError(error));
  }

  async updateGeography(user: PlatformAdminUser, kind: GeoKind, id: string, input: { name: string; status: "active" | "inactive" }) {
    requirePlatformAdmin(user);
    if (!input.name?.trim() || input.name.trim().length > 120 ||
      !["active","inactive"].includes(input.status)) {
      throw new BadRequestException("Review the record name and status.");
    }
    const table = geoTables[kind];
    return this.database.transaction(async (client) => {
      const found = await client.query(`SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
      if (!found.rowCount) throw new NotFoundException(`${labels[kind]} not found.`);
      const before = found.rows[0]!;
      if (before.status === "active" && input.status === "inactive") {
        await this.assertCanDeactivate(client,kind,id);
      }
      const result = await client.query(
        `UPDATE ${table} SET name=$2,status=$3,updated_by=$4,updated_at=now() WHERE id=$1 RETURNING *`,
        [id,input.name.trim(),input.status,user.id],
      );
      const after = result.rows[0]!;
      await this.audit(client,user.id,`platform.geography.${kind}.updated`,kind,id,before,after);
      return after;
    }).catch((error: unknown) => this.mapStorageError(error));
  }

  async listHolidayTemplates(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    try {
      const result = await this.database.query(
        `SELECT t.id,t.state_id,s.name AS state_name,s.code AS state_code,t.calendar_year,
                t.version,t.name,t.optional_holiday_limit,t.status,t.change_note,t.created_by,
                t.published_by,t.published_at,t.created_at,t.updated_at,
                COALESCE(json_agg(json_build_object(
                  'id',h.id,'holiday_date',h.holiday_date,'name',h.name,'kind',h.kind,
                  'source_reference',h.source_reference,'sort_order',h.sort_order
                ) ORDER BY h.holiday_date,h.sort_order,h.id) FILTER (WHERE h.id IS NOT NULL),'[]'::json) AS holidays
         FROM platform_holiday_templates t
         LEFT JOIN platform_geo_states s ON s.id=t.state_id
         LEFT JOIN platform_holiday_template_dates h ON h.template_id=t.id AND h.archived_at IS NULL
         GROUP BY t.id,s.id
         ORDER BY t.calendar_year DESC,s.name NULLS FIRST,t.version DESC,t.name`,
      );
      return { items: result.rows };
    } catch (error) {
      this.mapStorageError(error);
    }
  }

  async createHolidayTemplate(user: PlatformAdminUser, input: HolidayTemplateInput) {
    requirePlatformAdmin(user);
    this.validateHolidayTemplate(input);
    return this.database.transaction(async (client) => {
      const identity = `${input.state_id ?? "all-india"}:${input.calendar_year}`;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [identity]);
      if (input.state_id) await this.assertActiveState(client,input.state_id);
      const versionResult = await client.query(
        `SELECT COALESCE(max(version),0)::int+1 AS version
         FROM platform_holiday_templates
         WHERE state_id IS NOT DISTINCT FROM $1::uuid AND calendar_year=$2`,
        [input.state_id,input.calendar_year],
      );
      const version = Number(versionResult.rows[0]?.version ?? 1);
      const inserted = await client.query(
        `INSERT INTO platform_holiday_templates
         (state_id,calendar_year,version,name,optional_holiday_limit,change_note,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [input.state_id,input.calendar_year,version,input.name.trim(),input.optional_holiday_limit,
          input.change_note.trim(),user.id],
      );
      const template = inserted.rows[0]!;
      await this.replaceTemplateDates(client,String(template.id),input.holidays);
      const after = await this.hydrateTemplate(client,String(template.id));
      await this.audit(client,user.id,"platform.holiday_template.created","holiday_template",String(template.id),null,after);
      return after;
    }).catch((error: unknown) => this.mapStorageError(error));
  }

  async updateHolidayTemplate(user: PlatformAdminUser, id: string, input: HolidayTemplateInput) {
    requirePlatformAdmin(user);
    this.validateHolidayTemplate(input);
    return this.database.transaction(async (client) => {
      const found = await client.query("SELECT * FROM platform_holiday_templates WHERE id=$1 FOR UPDATE", [id]);
      if (!found.rowCount) throw new NotFoundException("Holiday template not found.");
      const before = found.rows[0]!;
      if (before.status !== "draft") throw new ConflictException("Published templates are read-only. Create a new version to change one.");
      if (String(before.state_id ?? "") !== String(input.state_id ?? "") ||
        Number(before.calendar_year) !== input.calendar_year) {
        throw new ConflictException("A draft template cannot be moved to another state or year.");
      }
      const updated = await client.query(
        `UPDATE platform_holiday_templates
         SET name=$2,optional_holiday_limit=$3,change_note=$4,updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id,input.name.trim(),input.optional_holiday_limit,input.change_note.trim()],
      );
      await this.replaceTemplateDates(client,id,input.holidays);
      const after = await this.hydrateTemplate(client,id);
      await this.audit(client,user.id,"platform.holiday_template.updated","holiday_template",id,before,after);
      return after;
    }).catch((error: unknown) => this.mapStorageError(error));
  }

  async createHolidayTemplateVersion(user: PlatformAdminUser, id: string) {
    requirePlatformAdmin(user);
    return this.database.transaction(async (client) => {
      const source = await this.hydrateTemplate(client,id,true);
      const identity = `${source.state_id ?? "all-india"}:${source.calendar_year}`;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [identity]);
      const versionResult = await client.query(
        `SELECT COALESCE(max(version),0)::int+1 AS version
         FROM platform_holiday_templates
         WHERE state_id IS NOT DISTINCT FROM $1::uuid AND calendar_year=$2`,
        [source.state_id,source.calendar_year],
      );
      const version = Number(versionResult.rows[0]?.version ?? 1);
      const inserted = await client.query(
        `INSERT INTO platform_holiday_templates
         (state_id,calendar_year,version,name,optional_holiday_limit,change_note,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [source.state_id,source.calendar_year,version,source.name,
          source.optional_holiday_limit,`New draft based on version ${source.version}`,user.id],
      );
      const newId = String(inserted.rows[0]!.id);
      await this.replaceTemplateDates(client,newId,source.holidays);
      const after = await this.hydrateTemplate(client,newId);
      await this.audit(client,user.id,"platform.holiday_template.version_created","holiday_template",newId,source,after);
      return after;
    }).catch((error: unknown) => this.mapStorageError(error));
  }

  async publishHolidayTemplate(user: PlatformAdminUser, id: string) {
    requirePlatformAdmin(user);
    return this.database.transaction(async (client) => {
      const before = await this.hydrateTemplate(client,id,true);
      if (before.status !== "draft") throw new ConflictException("Only a draft template can be published.");
      if (before.state_id) await this.assertActiveState(client,String(before.state_id));
      if (!before.holidays.length) throw new ConflictException("Add verified holidays before publishing this template.");
      if (before.holidays.some((holiday: {source_reference?:string|null}) => !holiday.source_reference?.trim())) {
        throw new ConflictException("Add an official source reference for every holiday before publishing this template.");
      }
      const result = await client.query(
        `UPDATE platform_holiday_templates
         SET status='published',published_by=$2,published_at=now(),updated_at=now()
         WHERE id=$1 RETURNING id`,
        [id,user.id],
      );
      const after = await this.hydrateTemplate(client,id);
      await this.audit(client,user.id,"platform.holiday_template.published","holiday_template",id,before,after);
      return after;
    }).catch((error: unknown) => this.mapStorageError(error));
  }

  private validateGeography(kind: GeoKind, input: GeoInput) {
    const code = input.code?.trim();
    const name = input.name?.trim();
    const validCode = kind === "countries" ? /^[A-Z]{2}$/.test(code ?? "")
      : kind === "time_zones" ? Boolean(code && code.length <= 80)
        : /^[A-Z0-9][A-Z0-9._/-]{0,31}$/.test(code ?? "") &&
          (kind !== "states" || (code?.length ?? 0) <= 24);
    if (!validCode || !name || name.length > 120 || !["active","inactive"].includes(input.status)) {
      throw new BadRequestException(`Review the ${labels[kind]} code, name, and status.`);
    }
    if (kind === "time_zones") {
      try { new Intl.DateTimeFormat("en-US",{timeZone:code}).format(new Date(0)); }
      catch { throw new BadRequestException("Enter a valid IANA time zone."); }
    }
    if (parentField[kind] && !input[parentField[kind]!]) {
      throw new BadRequestException(`Select a parent ${parentField[kind] === "country_id" ? "country" : "state"}.`);
    }
  }

  private validateHolidayTemplate(input: HolidayTemplateInput) {
    const dates = new Set<string>();
    if (!Number.isInteger(input.calendar_year) || input.calendar_year < 2000 || input.calendar_year > 2200 ||
      !input.name.trim() || input.name.trim().length > 160 ||
      !Number.isInteger(input.optional_holiday_limit) || input.optional_holiday_limit < 0 || input.optional_holiday_limit > 30 ||
      input.change_note.trim().length > 500 || input.holidays.length > 100) {
      throw new BadRequestException("Review the template name, year, optional-holiday limit, and holiday list.");
    }
    for (const holiday of input.holidays) {
      if (!holiday.name.trim() || holiday.name.trim().length > 160 ||
        !holiday.holiday_date.startsWith(`${input.calendar_year}-`) ||
        !["public","optional"].includes(holiday.kind) ||
        (holiday.source_reference?.length ?? 0) > 500 || dates.has(holiday.holiday_date)) {
        throw new BadRequestException("Each holiday needs a unique date in the template year, a name, and a valid type.");
      }
      dates.add(holiday.holiday_date);
    }
  }

  private async assertActiveState(client: PoolClient, stateId: string) {
    const result = await client.query(
      `SELECT 1 FROM platform_geo_states s JOIN platform_geo_countries c ON c.id=s.country_id
       WHERE s.id=$1 AND s.status='active' AND c.status='active' FOR SHARE OF s,c`,
      [stateId],
    );
    if (!result.rowCount) throw new ConflictException("Choose an active state or region for this calendar template.");
  }

  private async assertCanDeactivate(client: PoolClient, kind: GeoKind, id: string) {
    const query = kind === "countries"
      ? "SELECT 1 FROM platform_geo_states WHERE country_id=$1 AND status='active' LIMIT 1"
      : kind === "states"
        ? `SELECT 1 FROM platform_geo_cities WHERE state_id=$1 AND status='active'
           UNION ALL SELECT 1 FROM platform_minimum_wage_zones WHERE state_id=$1 AND status='active'
           UNION ALL SELECT 1 FROM platform_holiday_templates WHERE state_id=$1 LIMIT 1`
        : null;
    if (query && (await client.query(query,[id])).rowCount) {
      throw new ConflictException(`Deactivate dependent records before deactivating this ${labels[kind]}.`);
    }
  }

  private async replaceTemplateDates(
    client: PoolClient, templateId: string, holidays: HolidayTemplateInput["holidays"],
  ) {
    await client.query(
      "UPDATE platform_holiday_template_dates SET archived_at=now() WHERE template_id=$1 AND archived_at IS NULL",
      [templateId],
    );
    for (const [index,holiday] of holidays.entries()) {
      await client.query(
        `INSERT INTO platform_holiday_template_dates
         (template_id,holiday_date,name,kind,source_reference,sort_order)
         VALUES($1,$2,$3,$4,$5,$6)`,
        [templateId,holiday.holiday_date,holiday.name.trim(),holiday.kind,
          holiday.source_reference?.trim() || null,index+1],
      );
    }
  }

  private async hydrateTemplate(client: PoolClient, id: string, lock = false) {
    const result = await client.query(
      `SELECT t.*,s.name AS state_name,s.code AS state_code,
         COALESCE((SELECT json_agg(json_build_object(
           'id',h.id,'holiday_date',h.holiday_date,'name',h.name,'kind',h.kind,
           'source_reference',h.source_reference,'sort_order',h.sort_order
         ) ORDER BY h.holiday_date,h.sort_order,h.id)
         FROM platform_holiday_template_dates h WHERE h.template_id=t.id AND h.archived_at IS NULL),'[]'::json) AS holidays
       FROM platform_holiday_templates t LEFT JOIN platform_geo_states s ON s.id=t.state_id
       WHERE t.id=$1${lock?" FOR UPDATE OF t":""}`,
      [id],
    );
    if (!result.rowCount) throw new NotFoundException("Holiday template not found.");
    return result.rows[0]!;
  }

  private async audit(
    client: PoolClient, actorId: string, action: string, entity: string, id: string,
    before: unknown, after: unknown,
  ) {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value)
       VALUES($1,NULL,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [actorId,action,entity,id,JSON.stringify(before??null),JSON.stringify(after)],
    );
  }

  private mapStorageError(error: unknown): never {
    const code = (error as { code?: string })?.code;
    if (code === "42P01" || code === "42703") {
      throw new ServiceUnavailableException("Geography and holiday templates need the approved platform database migration before they can be managed.");
    }
    if (code === "23505") throw new ConflictException("A record with this code, name, state, or year already exists.");
    if (code === "23503" || code === "23514" || code === "22007") {
      throw new ConflictException("The geography or holiday template did not pass platform validation.");
    }
    throw error;
  }
}
