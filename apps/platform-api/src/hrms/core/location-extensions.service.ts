import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "./core.service.js";
import type {
  LocationCatalogueCommit, LocationCataloguePreview, LocationCreate, LocationListQuery, LocationUpdate,
} from "./core.schema.js";
import { locationCatalogue } from "./location-catalogue.js";
import { hasAnyExplicitPermission, hasExplicitPermission } from "../../security/user-permissions.js";

const managerRoles = new Set(["owner", "admin", "hr_admin"]);
const extensionFields = [
  "company_id", "code", "address", "postal_code", "gst_state_code", "professional_tax_applicable",
  "is_head_office", "latitude", "longitude", "contact_name", "contact_email", "contact_phone","minimum_wage_zone",
];
const normalizeName = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
const normalizeCode = (value: string | null) => value?.trim().toLocaleUpperCase("en") ?? null;
type CatalogueAction = "create" | "match" | "blocked";
type CatalogueItem = (typeof locationCatalogue)[number] & {
  action: CatalogueAction;
  record_id?: string;
  reason?: string;
};
type CatalogueManifest = {
  company_id: string;
  digest: string;
  items: CatalogueItem[];
  totals: { to_create: number; matched: number; blocked: number };
  can_commit: boolean;
};

@Injectable()
export class LocationExtensionsService {
  constructor(
    @Inject(TenantDbService) private readonly db: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  private tenant(user: CoreUser) {
    if (!user.tenantId || (!managerRoles.has(user.role) && !hasAnyExplicitPermission(user,[
      "hrms.masters.view","hrms.masters.create","hrms.masters.edit",
    ])))
      throw new ForbiddenException("This work-location action is not available for your role.");
    return user.tenantId;
  }

  private async allowed(client: PoolClient, user: CoreUser, action: "view" | "create" | "edit") {
    if(hasExplicitPermission(user,`hrms.masters.${action}`))return true;
    const result = await client.query(
      `SELECT allowed FROM core_master_action_permissions
       WHERE tenant_id=$1 AND role_code=$2 AND master_key='locations' AND action=$3`,
      [user.tenantId, user.role, action],
    );
    return result.rows[0]?.allowed !== false;
  }

  private async schemaState(client: PoolClient) {
    const result = await client.query<{ ready: boolean; validation_date: string }>(
      `SELECT
         (SELECT count(*)=15 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='core_locations'
            AND column_name=ANY(ARRAY[
              'code','company_id','address','postal_code','gst_state_code','professional_tax_applicable',
              'is_head_office','latitude','longitude','contact_name','contact_email','contact_phone',
              'weekly_off_pattern_id','holiday_calendar_id','source_references'
            ]))
         AND to_regclass('public.core_reporting_types') IS NOT NULL
         AND to_regclass('public.core_employee_reporting_relationships') IS NOT NULL
         AND to_regclass('public.core_master_audit') IS NOT NULL
         AND to_regclass('public.core_master_seed_claims') IS NOT NULL AS ready,
         CURRENT_DATE::text AS validation_date`,
    );
    return result.rows[0]!;
  }

  private async minimumWageZoneReady(client:PoolClient){
    const result=await client.query(`SELECT EXISTS(SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='core_locations' AND column_name='minimum_wage_zone') AS ready`);
    return result.rows[0]?.ready===true;
  }

  async meta(user: CoreUser) {
    this.tenant(user);
    return this.db.withTenantTransaction(async (client) => {
      const state = await this.schemaState(client);
      const minimum_wage_zone_ready=state.ready&&await this.minimumWageZoneReady(client);
      return {
        ...state,
        minimum_wage_zone_ready,
        can_seed: state.ready && await this.allowed(client, user, "view") && await this.allowed(client, user, "create"),
      };
    });
  }

  async globalGeography(user:CoreUser,kindValue:string,countryCode?:string,stateName?:string){
    this.tenant(user);
    const kind=kindValue as "countries"|"states"|"cities"|"zones"|"time_zones";
    if(!["countries","states","cities","zones","time_zones"].includes(kind))
      throw new BadRequestException("Choose a supported platform geography list.");
    if((kind==="states"||kind==="cities"||kind==="zones")&&!countryCode?.trim())
      throw new BadRequestException("Select a country before loading this geography list.");
    if((kind==="cities"||kind==="zones")&&!stateName?.trim())
      throw new BadRequestException("Select a state or region before loading this geography list.");
    // Countries and time zones are requested without a country, and states without a state name.
    const country=countryCode?.trim().toUpperCase()??"";
    const state=stateName?.trim()??"";
    const queries:Record<typeof kind,{sql:string;values:unknown[]}>={
      countries:{
        sql:"SELECT id,code,name,status FROM platform_geo_countries WHERE status='active' ORDER BY name,code",
        values:[],
      },
      states:{
        sql:`SELECT s.id,s.code,s.name,s.status,c.code AS country_code
             FROM platform_geo_states s JOIN platform_geo_countries c ON c.id=s.country_id
             WHERE c.code=$1 AND c.status='active' AND s.status='active' ORDER BY s.name,s.code`,
        values:[country],
      },
      cities:{
        sql:`SELECT c.id,c.code,c.name,c.status,s.name AS state_name,s.code AS state_code
             FROM platform_geo_cities c JOIN platform_geo_states s ON s.id=c.state_id
             JOIN platform_geo_countries p ON p.id=s.country_id
             WHERE p.code=$1 AND p.status='active' AND s.status='active' AND c.status='active'
               AND lower(regexp_replace(btrim(s.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($2),'\\s+',' ','g'))
             ORDER BY c.name,c.code`,
        values:[country,state],
      },
      zones:{
        sql:`SELECT z.id,z.code,z.name,z.status,s.name AS state_name,s.code AS state_code
             FROM platform_minimum_wage_zones z JOIN platform_geo_states s ON s.id=z.state_id
             JOIN platform_geo_countries p ON p.id=s.country_id
             WHERE p.code=$1 AND p.status='active' AND s.status='active' AND z.status='active'
               AND lower(regexp_replace(btrim(s.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($2),'\\s+',' ','g'))
             ORDER BY z.name,z.code`,
        values:[country,state],
      },
      time_zones:{
        sql:"SELECT id,code,name,status FROM platform_time_zones WHERE status='active' ORDER BY name,code",
        values:[],
      },
    };
    try{
      const result=await this.parentDb.query(queries[kind].sql,queries[kind].values);
      return {items:result.rows};
    }catch(error){
      const code=(error as {code?:string})?.code;
      if(code==="42P01"||code==="42703")
        throw new ServiceUnavailableException("Shared location references are awaiting the platform database migration.");
      throw error;
    }
  }

  async locations(user: CoreUser, query: LocationListQuery) {
    const tenant = this.tenant(user);
    return this.db.withTenantTransaction(async (client) => {
      if (!await this.allowed(client, user, "view")) throw new ForbiddenException("You do not have permission to view work locations.");
      const cursor = this.cursorDecode(query.cursor);
      const ready = (await this.schemaState(client)).ready;
      const zoneReady=ready&&await this.minimumWageZoneReady(client);
      const codeSearch = ready ? "OR COALESCE(l.code,'') ILIKE '%'||$3||'%'" : "";
      const extendedFields = ready
        ? `l.company_id,c.legal_name AS company_name,l.code,l.address,l.postal_code,l.gst_state_code,
           l.professional_tax_applicable,l.is_head_office,l.latitude,l.longitude,l.contact_name,l.contact_email,
           l.contact_phone,l.weekly_off_pattern_id,l.holiday_calendar_id,l.source_references,
           ${zoneReady?"l.minimum_wage_zone":"NULL::text AS minimum_wage_zone"},`
        : `l.company_id,c.legal_name AS company_name,NULL::text AS code,NULL::text AS address,
           NULL::text AS postal_code,NULL::text AS gst_state_code,NULL::boolean AS professional_tax_applicable,
           false AS is_head_office,NULL::numeric AS latitude,NULL::numeric AS longitude,NULL::text AS contact_name,
           NULL::text AS contact_email,NULL::text AS contact_phone,NULL::uuid AS weekly_off_pattern_id,
           NULL::uuid AS holiday_calendar_id,'[]'::jsonb AS source_references,NULL::text AS minimum_wage_zone,`;
      const result = await client.query(
        `SELECT l.id,l.name,l.city,l.state,l.country_code,l.timezone,l.archived_at,l.created_at,l.updated_at,
                ${extendedFields}
                (SELECT count(*)::integer FROM core_employees e
                 WHERE e.tenant_id=l.tenant_id AND e.location_id=l.id) AS employee_count
         FROM core_locations l
         LEFT JOIN core_legal_entities c ON c.tenant_id=l.tenant_id AND c.id=l.company_id
         WHERE l.tenant_id=$1
           AND ($2::text IS NULL OR CASE WHEN $2='unassigned' THEN l.company_id IS NULL ELSE l.company_id=$2::uuid END)
           AND ($3::text IS NULL OR l.name ILIKE '%'||$3||'%' OR l.city ILIKE '%'||$3||'%' OR l.state ILIKE '%'||$3||'%'
             ${codeSearch})
           AND ($4::boolean OR l.archived_at IS NULL)
           AND ($5::timestamptz IS NULL OR (l.created_at,l.id)>($5,$6::uuid))
         ORDER BY l.created_at,l.id LIMIT $7`,
        [tenant, query.company_id ?? null, query.search || null, query.include_archived,
          cursor?.[0] ?? null, cursor?.[1] ?? null, query.limit + 1],
      );
      const rows = result.rows.slice(0, query.limit);
      return {
        items: rows,
        next_cursor: result.rows.length > query.limit ? this.cursorEncode(rows.at(-1)!.created_at, rows.at(-1)!.id) : null,
      };
    });
  }

  async create(user: CoreUser, input: LocationCreate, ip: string) {
    const tenant = this.tenant(user);
    const created = await this.db.withTenantTransaction(async (client) => {
      const usesExtensions = (await this.schemaState(client)).ready || extensionFields.some((field) => Object.hasOwn(input, field));
      if (usesExtensions) {
        await this.requireReady(client);
        await this.requirePermission(client, user, "create");
        const zoneReady=await this.minimumWageZoneReady(client);
        if(Object.hasOwn(input,"minimum_wage_zone")&&!zoneReady)
          throw new ServiceUnavailableException("The location wage-zone field is awaiting the approved tenant database migration.");
        await this.validateLocationProfile(client, tenant, input);
        const columns=[
          "tenant_id","company_id","code","name","city","state","country_code","timezone","address","postal_code","gst_state_code",
          "professional_tax_applicable","is_head_office","latitude","longitude","contact_name","contact_email","contact_phone",
        ];
        const values:unknown[]=[
          tenant,input.company_id??null,input.code??null,input.name,input.city??null,input.state??null,input.country_code,
          input.timezone,input.address??null,input.postal_code??null,input.gst_state_code??null,
          input.professional_tax_applicable??null,input.is_head_office??false,input.latitude??null,input.longitude??null,
          input.contact_name??null,input.contact_email??null,input.contact_phone??null,
        ];
        if(zoneReady){columns.push("minimum_wage_zone");values.push(input.minimum_wage_zone??null);}
        const result = await client.query(
          `INSERT INTO core_locations(${columns.join(",")})
           VALUES(${values.map((_,index)=>`$${index+1}`).join(",")}) RETURNING *`,
          values,
        );
        const row = result.rows[0]!;
        await this.audit(client, user, tenant, row.id, "created", Object.keys(input), null, row);
        return row;
      }
      const result = await client.query(
        `INSERT INTO core_locations(tenant_id,name,city,state,country_code,timezone)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,name,city,state,country_code,timezone,archived_at,created_at,updated_at`,
        [tenant,input.name,input.city??null,input.state??null,input.country_code,input.timezone],
      );
      return result.rows[0];
    });
    await this.parentAudit(user, tenant, "hrms.location.created", created.id, Object.keys(input), ip);
    return created;
  }

  async update(user: CoreUser, id: string, input: LocationUpdate, ip: string) {
    const tenant = this.tenant(user);
    const updated = await this.db.withTenantTransaction(async (client) => {
      const usesExtensions = (await this.schemaState(client)).ready || extensionFields.slice(1).some((field) => Object.hasOwn(input, field));
      if (usesExtensions) {
        await this.requireReady(client);
        await this.requirePermission(client, user, "edit");
        const beforeResult = await client.query("SELECT * FROM core_locations WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenant,id]);
        if (!beforeResult.rowCount) throw new ConflictException("Work location not found.");
        const before = beforeResult.rows[0]!;
        const zoneReady=await this.minimumWageZoneReady(client);
        if(Object.hasOwn(input,"minimum_wage_zone")&&!zoneReady)
          throw new ServiceUnavailableException("The location wage-zone field is awaiting the approved tenant database migration.");
        await this.validateLocationProfile(client, tenant, input, before);
        const archiveParam=zoneReady?34:32;
        const result = await client.query(
          `UPDATE core_locations SET
             name=COALESCE($3,name),
             city=CASE WHEN $4::boolean THEN $5::text ELSE city END,
             state=CASE WHEN $6::boolean THEN $7::text ELSE state END,
             country_code=COALESCE($8,country_code),
             timezone=COALESCE($9,timezone),
             code=CASE WHEN $10::boolean THEN $11::text ELSE code END,
             address=CASE WHEN $12::boolean THEN $13::text ELSE address END,
             postal_code=CASE WHEN $14::boolean THEN $15::text ELSE postal_code END,
             gst_state_code=CASE WHEN $16::boolean THEN $17::text ELSE gst_state_code END,
             professional_tax_applicable=CASE WHEN $18::boolean THEN $19::boolean ELSE professional_tax_applicable END,
             is_head_office=CASE WHEN $20::boolean THEN $21::boolean ELSE is_head_office END,
             latitude=CASE WHEN $22::boolean THEN $23::numeric ELSE latitude END,
             longitude=CASE WHEN $24::boolean THEN $25::numeric ELSE longitude END,
             contact_name=CASE WHEN $26::boolean THEN $27::text ELSE contact_name END,
             contact_email=CASE WHEN $28::boolean THEN $29::text ELSE contact_email END,
             contact_phone=CASE WHEN $30::boolean THEN $31::text ELSE contact_phone END,
              ${zoneReady?"minimum_wage_zone=CASE WHEN $32::boolean THEN $33::text ELSE minimum_wage_zone END,":""}
              archived_at=CASE WHEN $${archiveParam}::boolean THEN CASE WHEN $${archiveParam+1}::boolean THEN COALESCE(archived_at,now()) ELSE NULL END ELSE archived_at END,
             updated_at=clock_timestamp()
           WHERE tenant_id=$1 AND id=$2 RETURNING *`,
          [tenant,id,input.name??null,Object.hasOwn(input,"city"),input.city??null,
            Object.hasOwn(input,"state"),input.state??null,input.country_code??null,input.timezone??null,
            Object.hasOwn(input,"code"),input.code??null,Object.hasOwn(input,"address"),input.address??null,
            Object.hasOwn(input,"postal_code"),input.postal_code??null,Object.hasOwn(input,"gst_state_code"),input.gst_state_code??null,
            Object.hasOwn(input,"professional_tax_applicable"),input.professional_tax_applicable??null,
            Object.hasOwn(input,"is_head_office"),input.is_head_office??false,
            Object.hasOwn(input,"latitude"),input.latitude??null,Object.hasOwn(input,"longitude"),input.longitude??null,
            Object.hasOwn(input,"contact_name"),input.contact_name??null,Object.hasOwn(input,"contact_email"),input.contact_email??null,
             Object.hasOwn(input,"contact_phone"),input.contact_phone??null,
             ...(zoneReady?[Object.hasOwn(input,"minimum_wage_zone"),input.minimum_wage_zone??null]:[]),
            Object.hasOwn(input,"archived"),input.archived??false],
        );
        const row = result.rows[0]!;
        await this.audit(client, user, tenant, id, "updated", Object.keys(input), before, row);
        return row;
      }
      const result = await client.query(
        `UPDATE core_locations SET
           name=COALESCE($3,name),
           city=CASE WHEN $4::boolean THEN $5::text ELSE city END,
           state=CASE WHEN $6::boolean THEN $7::text ELSE state END,
           country_code=COALESCE($8,country_code),
           timezone=COALESCE($9,timezone),
           archived_at=CASE WHEN $10::boolean THEN CASE WHEN $11::boolean THEN COALESCE(archived_at,now()) ELSE NULL END ELSE archived_at END,
           updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,name,city,state,country_code,timezone,archived_at,created_at,updated_at`,
        [tenant,id,input.name??null,Object.hasOwn(input,"city"),input.city??null,
          Object.hasOwn(input,"state"),input.state??null,input.country_code??null,input.timezone??null,
          Object.hasOwn(input,"archived"),input.archived??false],
      );
      if (!result.rowCount) throw new ConflictException("Work location not found.");
      return result.rows[0];
    });
    await this.parentAudit(user, tenant, "hrms.location.updated", id, Object.keys(input), ip);
    return updated;
  }

  async preview(user: CoreUser, input: LocationCataloguePreview): Promise<CatalogueManifest> {
    const tenant = this.tenant(user);
    return this.db.withTenantTransaction(async (client) => {
      await this.requireReady(client);
      await this.requirePermission(client, user, "create");
      if (!await this.allowed(client, user, "view")) throw new ForbiddenException("You do not have permission to preview the location catalogue.");
      await this.requireCompany(client, tenant, input.company_id);
      return this.manifest(client, tenant, input.company_id);
    });
  }

  async commit(user: CoreUser, input: LocationCatalogueCommit) {
    const tenant = this.tenant(user);
    return this.db.withTenantTransaction(async (client) => {
      await this.requireReady(client);
      await this.requirePermission(client, user, "create");
      await this.requireCompany(client, tenant, input.company_id);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`${tenant}:location-catalogue:${input.company_id}`]);
      const manifest = await this.manifest(client, tenant, input.company_id);
      if (manifest.digest !== input.digest)
        throw new ConflictException("Location data changed after the preview. Review a refreshed preview before seeding.");
      if (!manifest.can_commit) throw new ConflictException("Resolve blocked location matches before seeding.");
      let created = 0;
      let matched = 0;
      for (const item of manifest.items) {
        let recordId = item.record_id;
        if (item.action === "create") {
          const result = await client.query(
            `INSERT INTO core_locations(
               tenant_id,company_id,code,name,city,state,country_code,timezone,gst_state_code,
               professional_tax_applicable,is_head_office,source_references
             ) VALUES($1,$2,$3,$4,$5,$6,'IN',$7,$8,$9,$10,$11::jsonb) RETURNING id`,
            [tenant,input.company_id,item.code,item.name,item.city,item.state,item.timezone,
              item.gst_state_code,item.professional_tax_applicable,item.is_head_office,JSON.stringify(item.source_references)],
          );
          recordId = result.rows[0]?.id;
          if (!recordId) throw new ConflictException("A location catalogue insert did not return an ID.");
          created++;
          await this.audit(client,user,tenant,recordId,"catalogue_created",
            ["company_id","code","name","city","state","gst_state_code","professional_tax_applicable","is_head_office","source_references"],
            null,{company_id:input.company_id,...item});
        } else {
          matched++;
        }
        if (!recordId) throw new ConflictException("A location match could not be confirmed. Refresh the preview.");
        await client.query(
          `INSERT INTO core_master_seed_claims(tenant_id,company_id,master_key,seed_code,record_id)
           VALUES($1,$2,'locations',$3,$4) ON CONFLICT(tenant_id,company_id,master_key,seed_code) DO NOTHING`,
          [tenant,input.company_id,item.seed_code,recordId],
        );
        if (item.action === "match")
          await this.audit(client,user,tenant,recordId,"catalogue_match_claimed",["seed_code"],null,
            {company_id:input.company_id,seed_code:item.seed_code});
      }
      return { created, matched, skipped: 0 };
    });
  }

  private async requireReady(client: PoolClient) {
    if (!(await this.schemaState(client)).ready)
      throw new ServiceUnavailableException({code:"MASTER_SCHEMA_PENDING",message:"Location extensions are awaiting the approved database migration."});
  }

  private async requirePermission(client: PoolClient, user: CoreUser, action: "create" | "edit") {
    if (!await this.allowed(client,user,action))
      throw new ForbiddenException(`You do not have permission to ${action} work locations.`);
  }

  private async requireCompany(client: PoolClient, tenant: string, companyId: string) {
    const result = await client.query(
      `SELECT 1 FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
       AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
       AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
      [tenant,companyId],
    );
    if (!result.rowCount) throw new BadRequestException("Choose an active company that is valid today.");
  }

  private async validateLocationProfile(
    client: PoolClient,
    tenant: string,
    input: LocationCreate | LocationUpdate,
    current?: Record<string, unknown>,
  ) {
    const companyId = current?.company_id ?? ("company_id" in input ? input.company_id : null);
    const final = (key: string) => Object.hasOwn(input,key) ? (input as Record<string,unknown>)[key] : current?.[key];
    const geographyChanged=!current||["country_code","state","city","minimum_wage_zone"].some(key=>{
      const next=final(key),before=current[key];
      return key==="country_code"
        ?String(next??"").trim().toUpperCase()!==String(before??"").trim().toUpperCase()
        :normalizeName(String(next??""))!==normalizeName(String(before??""));
    });
    if(geographyChanged){
      const countryCode=String(final("country_code")??"").trim().toUpperCase();
      const country=await client.query<{id:string}>(
        "SELECT id FROM core_hr_countries WHERE tenant_id=$1 AND code=$2 AND status='active' FOR SHARE",
        [tenant,countryCode],
      );
      let countryId=country.rows[0]?.id;
      if(!countryId){
        const globalCountry=await this.parentDb.query<{id:string}>(
          "SELECT id FROM platform_geo_countries WHERE code=$1 AND status='active'",
          [countryCode],
        ).catch(error=>{
          const code=(error as {code?:string})?.code;
          if(code==="42P01"||code==="42703")return {rows:[],rowCount:0} as {rows:Array<{id:string}>;rowCount:number};
          throw error;
        });
        countryId=globalCountry.rows[0]?.id;
      }
      if(!countryId)throw new BadRequestException("Choose a country from the active tenant or platform Country master.");
      const stateName=String(final("state")??"").trim();
      let stateId:string|undefined;
      let globalStateId:string|undefined;
      if(stateName){
        const state=country.rows[0]?.id?await client.query<{id:string}>(
          `SELECT s.id FROM core_hr_states s JOIN core_hr_countries c
             ON c.tenant_id=s.tenant_id AND c.id=s.country_id
           WHERE s.tenant_id=$1 AND c.id=$2 AND s.status='active'
             AND lower(regexp_replace(btrim(s.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($3),'\\s+',' ','g'))
           FOR SHARE OF s`,
          [tenant,country.rows[0]!.id,stateName],
        ): {rows:[],rowCount:0};
        stateId=state.rows[0]?.id;
        if(!stateId){
          const globalState=await this.parentDb.query<{id:string}>(
            `SELECT s.id FROM platform_geo_states s JOIN platform_geo_countries c ON c.id=s.country_id
             WHERE c.code=$1 AND c.status='active' AND s.status='active'
               AND lower(regexp_replace(btrim(s.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($2),'\\s+',' ','g'))
             FOR SHARE OF s`,
            [countryCode,stateName],
          ).catch(error=>{
            const code=(error as {code?:string})?.code;
            if(code==="42P01"||code==="42703")return {rows:[],rowCount:0} as {rows:Array<{id:string}>;rowCount:number};
            throw error;
          });
          globalStateId=globalState.rows[0]?.id;
        }
        if(!stateId&&!globalStateId)throw new BadRequestException("Choose a state or region from the selected tenant or platform State master.");
      }
      const cityName=String(final("city")??"").trim();
      if(cityName){
        let cityFound=false;
        if(stateId){
          const city=await client.query(
          `SELECT 1 FROM core_hr_cities
           WHERE tenant_id=$1 AND state_id=$2 AND status='active'
             AND lower(regexp_replace(btrim(name),'\\s+',' ','g'))=lower(regexp_replace(btrim($3),'\\s+',' ','g'))
           FOR SHARE`,
            [tenant,stateId,cityName],
          );
          cityFound=Boolean(city.rowCount);
        }
        if(!cityFound){
          const globalCity=await this.parentDb.query(
            `SELECT 1 FROM platform_geo_cities c JOIN platform_geo_states s ON s.id=c.state_id
             JOIN platform_geo_countries p ON p.id=s.country_id
             WHERE p.code=$1 AND p.status='active' AND s.status='active' AND c.status='active'
               AND lower(regexp_replace(btrim(s.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($2),'\\s+',' ','g'))
               AND lower(regexp_replace(btrim(c.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($3),'\\s+',' ','g'))
             FOR SHARE OF c`,
            [countryCode,stateName,cityName],
          ).catch(error=>{
            const code=(error as {code?:string})?.code;
            if(code==="42P01"||code==="42703")return {rows:[],rowCount:0};
            throw error;
          });
          cityFound=Boolean(globalCity.rowCount);
        }
        if(!cityFound)throw new BadRequestException("Choose a city from the selected tenant or platform City master.");
      }
      const zoneName=String(final("minimum_wage_zone")??"").trim();
      if(zoneName){
        if(!stateName)throw new BadRequestException("Choose a state or region before selecting a minimum wage zone.");
        const zone=await this.parentDb.query(
          `SELECT 1 FROM platform_minimum_wage_zones z
           JOIN platform_geo_states s ON s.id=z.state_id
           JOIN platform_geo_countries c ON c.id=s.country_id
           WHERE c.code=$1 AND c.status='active' AND s.status='active' AND z.status='active'
             AND lower(regexp_replace(btrim(s.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($2),'\\s+',' ','g'))
             AND lower(regexp_replace(btrim(z.name),'\\s+',' ','g'))=lower(regexp_replace(btrim($3),'\\s+',' ','g'))
           FOR SHARE OF z`,
          [countryCode,stateName,zoneName],
        ).catch(error=>{
          const code=(error as {code?:string})?.code;
          if(code==="42P01"||code==="42703")return {rows:[],rowCount:0};
          throw error;
        });
        if(!zone.rowCount)throw new BadRequestException("Choose a minimum wage zone from the active platform list for this state.");
      }
    }
    const nextCode=normalizeCode((final("code") as string|null|undefined)??null);
    const currentCode=normalizeCode((current?.code as string|null|undefined)??null);
    if(!current||nextCode!==currentCode){
      if(!nextCode)throw new BadRequestException("Choose a location code from the active Location codes master.");
      const masterCode=await client.query(
        "SELECT 1 FROM core_hr_location_codes WHERE tenant_id=$1 AND code=$2 AND status='active' FOR UPDATE",
        [tenant,nextCode],
      );
      if(!masterCode.rowCount)throw new BadRequestException("Choose an active location code from the Location codes master.");
      const used=await client.query(
        "SELECT 1 FROM core_locations WHERE tenant_id=$1 AND code=$2 AND id IS DISTINCT FROM $3::uuid LIMIT 1",
        [tenant,nextCode,current?.id??null],
      );
      if(used.rowCount)throw new ConflictException("This location code is already assigned to another work location.");
    }
    const hasTaxProfile = Boolean(final("code") || final("gst_state_code")
      || final("professional_tax_applicable") !== null && final("professional_tax_applicable") !== undefined
      || final("is_head_office") === true);
    if (hasTaxProfile && !companyId)
      throw new ConflictException("Choose a company before adding a location code or state tax profile.");
    if (companyId && (!current || current.company_id !== companyId))
      await this.requireCompany(client,tenant,String(companyId));
    if (current?.company_id && companyId !== current.company_id)
      throw new ConflictException("A work location cannot be moved to another company. Create a new company-scoped location instead.");
    if (Boolean(final("is_head_office")) && companyId) {
      const existing = await client.query(
        `SELECT 1 FROM core_locations WHERE tenant_id=$1 AND company_id=$2 AND is_head_office
         AND archived_at IS NULL AND id IS DISTINCT FROM $3::uuid FOR SHARE`,
        [tenant,companyId,current?.id??null],
      );
      if (existing.rowCount) throw new ConflictException("This company already has an active head-office location.");
    }
  }

  private async manifest(client: PoolClient, tenant: string, companyId: string): Promise<CatalogueManifest> {
    const [recordsResult, claimsResult] = await Promise.all([
      client.query<{id:string;company_id:string|null;code:string|null;name:string;archived_at:string|null}>(
        `SELECT id,company_id,code,name,archived_at FROM core_locations WHERE tenant_id=$1`,
        [tenant],
      ),
      client.query<{seed_code:string;record_id:string;company_id:string|null;code:string|null;name:string|null;archived_at:string|null}>(
        `SELECT claim.seed_code,claim.record_id,location.company_id,location.code,location.name,location.archived_at
         FROM core_master_seed_claims claim LEFT JOIN core_locations location
           ON location.tenant_id=claim.tenant_id AND location.id=claim.record_id
         WHERE claim.tenant_id=$1 AND claim.company_id=$2 AND claim.master_key='locations'`,
        [tenant,companyId],
      ),
    ]);
    const records = recordsResult.rows;
    const claims = new Map(claimsResult.rows.map((row) => [row.seed_code,row]));
    const items: CatalogueItem[] = locationCatalogue.map((seed) => {
      const claim = claims.get(seed.seed_code);
      if (claim) {
        if (!claim.name || claim.company_id !== companyId)
          return {...seed,action:"blocked",reason:"The saved catalogue claim no longer points to a location in this company."};
        return {...seed,action:"match",record_id:claim.record_id,
          reason:claim.archived_at?"Already seeded and archived; it will remain archived.":"Already seeded; existing edits will be preserved."};
      }
      const codeMatches = records.filter((row) => normalizeCode(row.code) === seed.code);
      const nameMatches = records.filter((row) => normalizeName(row.name) === normalizeName(seed.name));
      const matches = [...new Map([...codeMatches,...nameMatches].map((row) => [row.id,row])).values()];
      if (codeMatches.length>1 || nameMatches.length>1 || matches.length>1)
        return {...seed,action:"blocked",reason:"More than one existing location matches; review the records manually."};
      if (codeMatches.length && normalizeName(codeMatches[0]!.name)!==normalizeName(seed.name))
        return {...seed,action:"blocked",reason:"This location code already belongs to a differently named record."};
      const match = matches[0];
      if (match && match.company_id !== companyId)
        return {...seed,action:"blocked",reason:"A matching location is unassigned or belongs to another company; it will not be mapped automatically."};
      if (match)
        return {...seed,action:"match",record_id:match.id,
          reason:match.archived_at?"Matching location is archived; it will remain archived.":"Matching location; existing fields and edits will be preserved."};
      return {...seed,action:"create",reason:"Creates only the city-level reference. Address, pincode, coordinates, contacts, weekly-off, and holiday calendar stay blank."};
    });
    const totals = {
      to_create:items.filter((item) => item.action==="create").length,
      matched:items.filter((item) => item.action==="match").length,
      blocked:items.filter((item) => item.action==="blocked").length,
    };
    const digest = createHash("sha256").update(JSON.stringify({
      company_id:companyId,
      items:items.map(({seed_code,code,name,city,state,gst_state_code,professional_tax_applicable,is_head_office,source_references,action,record_id,reason})=>
        ({seed_code,code,name,city,state,gst_state_code,professional_tax_applicable,is_head_office,source_references,action,record_id,reason})),
    })).digest("hex");
    return {company_id:companyId,digest,items,totals,can_commit:totals.blocked===0};
  }

  private async audit(
    client:PoolClient,user:CoreUser,tenant:string,recordId:string,action:string,fields:string[],
    before:Record<string,unknown>|null,after:Record<string,unknown>,
  ) {
    await client.query(
      `INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
       VALUES($1,'locations',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenant,recordId,user.id,action,fields,before?JSON.stringify(before):null,JSON.stringify(after)],
    );
  }

  private async parentAudit(user:CoreUser,tenant:string,action:string,recordId:string,fields:string[],ip:string) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,'location',$4,$5::jsonb,NULLIF($6,'')::inet)`,
      [user.id,tenant,action,recordId,JSON.stringify({fields}),ip],
    );
  }

  private cursorDecode(value?:string) {
    if (!value) return null;
    try {
      const decoded:unknown=JSON.parse(Buffer.from(value,"base64url").toString("utf8"));
      if (!Array.isArray(decoded)||decoded.length!==2||typeof decoded[0]!=="string"||!Number.isFinite(Date.parse(decoded[0]))
        ||typeof decoded[1]!=="string"||!/^[0-9a-f-]{36}$/i.test(decoded[1])) throw new Error();
      return [new Date(decoded[0]).toISOString(),decoded[1]] as const;
    } catch {
      throw new ConflictException("This location list cursor is invalid. Refresh the list to continue.");
    }
  }

  private cursorEncode(createdAt:Date|string,id:string) {
    return Buffer.from(JSON.stringify([new Date(createdAt).toISOString(),id])).toString("base64url");
  }
}
