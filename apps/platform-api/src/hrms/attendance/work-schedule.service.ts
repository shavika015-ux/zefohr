import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type { CoreUser } from "../core/core.service.js";
import type {
  WorkHolidayInput,
  WorkHolidayCalendarInput,
  WorkSettingsInput,
  WeeklyOffPolicyInput,
  ShiftRosterInput,
  WorkShiftInput,
} from "./attendance.schema.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";

const managers = new Set(["owner", "admin", "hr_admin"]);
const defaultSettings = {
  timezone: "Asia/Kolkata",
  working_days: [true, true, true, true, true, false, false],
  starts_at: "09:00",
  ends_at: "18:00",
  break_minutes: 60,
  grace_minutes: 10,
  half_day_hours: 4,
  full_day_hours: 8,
  late_marks_to_half_day: 0,
  late_mark_period_days: 30,
  early_exit_grace_minutes: 0,
  early_exit_marks_to_half_day: 0,
  absent_below_hours: null,
  missed_punch_action: "review",
  overtime_enabled: false,
  overtime_weekday_multiplier: null,
  overtime_weekend_multiplier: null,
  overtime_holiday_multiplier: null,
  overtime_max_hours_month: null,
  overtime_approval_required: true,
  overtime_eligible_employee_types: [],
  comp_off_enabled: false,
  comp_off_minimum_hours: null,
  comp_off_expiry_days: null,
  comp_off_approval_required: true,
};

@Injectable()
export class WorkScheduleService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  async get(user: CoreUser) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const calendarSchemaReady=await this.calendarSchemaReady(client);
      const attendanceSetupReady=await this.attendanceSetupSchemaReady(client);
      const settings = await client.query(attendanceSetupReady
        ?`SELECT timezone,working_days,starts_at::text,ends_at::text,break_minutes,
                grace_minutes,half_day_hours,full_day_hours,late_marks_to_half_day,
                late_mark_period_days,early_exit_grace_minutes,early_exit_marks_to_half_day,
                absent_below_hours,missed_punch_action,overtime_enabled,
                overtime_weekday_multiplier,overtime_weekend_multiplier,overtime_holiday_multiplier,
                overtime_max_hours_month,overtime_approval_required,overtime_eligible_employee_types,comp_off_enabled,
                comp_off_minimum_hours,comp_off_expiry_days,comp_off_approval_required,updated_at
         FROM core_work_settings WHERE tenant_id=$1`
        :`SELECT timezone,working_days,starts_at::text,ends_at::text,break_minutes,
                grace_minutes,half_day_hours,full_day_hours,late_marks_to_half_day,
                late_mark_period_days,early_exit_grace_minutes,early_exit_marks_to_half_day,
                absent_below_hours,missed_punch_action,overtime_enabled,
                overtime_weekday_multiplier,overtime_weekend_multiplier,overtime_holiday_multiplier,
                overtime_max_hours_month,overtime_approval_required,comp_off_enabled,
                comp_off_minimum_hours,comp_off_expiry_days,comp_off_approval_required,updated_at
         FROM core_work_settings WHERE tenant_id=$1`,
        [tenantId],
      );
      const holidays = await client.query(calendarSchemaReady
        ?`SELECT h.id,h.holiday_date,h.name,h.kind,h.location_id,l.name AS location_name,
                h.archived_at,h.created_at,h.calendar_id,c.name AS calendar_name,c.calendar_year
          FROM core_holidays h LEFT JOIN core_locations l ON l.tenant_id=h.tenant_id AND l.id=h.location_id
          LEFT JOIN core_holiday_calendars c ON c.tenant_id=h.tenant_id AND c.id=h.calendar_id
          WHERE h.tenant_id=$1 ORDER BY h.holiday_date DESC,h.created_at DESC LIMIT 500`
        :`SELECT h.id,h.holiday_date,h.name,h.kind,h.location_id,l.name AS location_name,
                h.archived_at,h.created_at,NULL::uuid AS calendar_id,NULL::text AS calendar_name,NULL::integer AS calendar_year
          FROM core_holidays h LEFT JOIN core_locations l ON l.tenant_id=h.tenant_id AND l.id=h.location_id
          WHERE h.tenant_id=$1 ORDER BY h.holiday_date DESC,h.created_at DESC LIMIT 500`,
        [tenantId],
      );
      const templateProvenanceReady=calendarSchemaReady?await client.query(`SELECT
        EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
          AND table_name='core_holiday_calendars' AND column_name='source_template_name')
        AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
          AND table_name='core_holiday_calendars' AND column_name='source_template_version') AS ready`):null;
      const calendars=calendarSchemaReady?await client.query(
        `SELECT c.id,c.code,c.name,c.calendar_year,c.optional_holiday_limit,c.status,
          ${templateProvenanceReady?.rows[0]?.ready===true
            ?"c.source_template_name,c.source_template_version"
            :"NULL::text AS source_template_name,NULL::integer AS source_template_version"},
          COALESCE(json_agg(json_build_object('id',l.id,'name',l.name,'city',l.city) ORDER BY l.name,l.id)
            FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS locations
         FROM core_holiday_calendars c LEFT JOIN core_holiday_calendar_locations a
           ON a.tenant_id=c.tenant_id AND a.calendar_id=c.id
         LEFT JOIN core_locations l ON l.tenant_id=a.tenant_id AND l.id=a.location_id
         WHERE c.tenant_id=$1 GROUP BY c.tenant_id,c.id
         ORDER BY c.calendar_year DESC,c.name,c.id LIMIT 200`,
        [tenantId],
      ):null;
      const shifts = await client.query(attendanceSetupReady
        ?`SELECT id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,
                working_days,break_minutes,grace_minutes,half_day_hours,is_default,archived_at,created_at,updated_at
         FROM core_shifts WHERE tenant_id=$1
         ORDER BY (archived_at IS NOT NULL),is_default DESC,name,id LIMIT 500`
        :`SELECT id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,
                working_days,break_minutes,grace_minutes,4::numeric AS half_day_hours,is_default,archived_at,created_at,updated_at
         FROM core_shifts WHERE tenant_id=$1
         ORDER BY (archived_at IS NOT NULL),is_default DESC,name,id LIMIT 500`,
        [tenantId],
      );
      const locations = await client.query(
        `SELECT id,name,city,state FROM core_locations
         WHERE tenant_id=$1 AND archived_at IS NULL ORDER BY name,id`,
        [tenantId],
      );
      const weeklyOffPolicies=attendanceSetupReady?await client.query(
        `SELECT p.id,p.code,p.name,p.working_days,p.archived_at,p.created_at,p.updated_at,
          COALESCE(json_agg(json_build_object('id',l.id,'name',l.name) ORDER BY l.name,l.id)
            FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS locations
         FROM core_weekly_off_policies p LEFT JOIN core_weekly_off_policy_locations a
           ON a.tenant_id=p.tenant_id AND a.policy_id=p.id
         LEFT JOIN core_locations l ON l.tenant_id=a.tenant_id AND l.id=a.location_id
         WHERE p.tenant_id=$1 GROUP BY p.tenant_id,p.id
         ORDER BY (p.archived_at IS NOT NULL),p.name,p.id LIMIT 500`,[tenantId],
      ):null;
      const employees=attendanceSetupReady?await client.query(
        `SELECT id,employee_code,full_name,employment_type,location_id
         FROM core_employees WHERE tenant_id=$1 AND status IN ('active','on_leave')
         ORDER BY full_name,id LIMIT 1000`,[tenantId],
      ):null;
      const rosters=attendanceSetupReady?await client.query(
        `SELECT r.id,r.employee_id,e.employee_code,e.full_name,r.shift_ids,r.starts_on,r.ends_on,
                r.archived_at,r.created_at,r.updated_at
         FROM core_shift_rosters r JOIN core_employees e
           ON e.tenant_id=r.tenant_id AND e.id=r.employee_id
         WHERE r.tenant_id=$1 ORDER BY (r.archived_at IS NOT NULL),r.starts_on DESC,e.full_name,r.id LIMIT 1000`,
        [tenantId],
      ):null;
      return {
        settings: settings.rows[0]
          ?{...settings.rows[0],overtime_eligible_employee_types:settings.rows[0].overtime_eligible_employee_types??[]}
          :defaultSettings,
        settings_configured: Boolean(settings.rowCount),
        holidays: holidays.rows,
        calendars:calendars?.rows??[],
        calendar_schema_ready:calendarSchemaReady,
        shifts: shifts.rows,
        locations: locations.rows,
        attendance_setup_ready:attendanceSetupReady,
        weekly_off_policies:weeklyOffPolicies?.rows??[],
        employees:employees?.rows??[],
        shift_rosters:rosters?.rows??[],
      };
    });
  }

  async saveSettings(user: CoreUser, input: WorkSettingsInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const settings = await this.tenantDb.withTenantTransaction(async (client) => {
      const setupReady=await this.attendanceSetupSchemaReady(client);
      const placeholders=Array.from({length:25},(_,index)=>`$${index+1}`);
      if(setupReady)placeholders.push("$26");
      placeholders.push(`$${placeholders.length+1}`);
      const result = await client.query(
        `INSERT INTO core_work_settings
           (tenant_id,timezone,working_days,starts_at,ends_at,break_minutes,grace_minutes,
            half_day_hours,full_day_hours,late_marks_to_half_day,late_mark_period_days,
            early_exit_grace_minutes,early_exit_marks_to_half_day,absent_below_hours,
            missed_punch_action,overtime_enabled,overtime_weekday_multiplier,
            overtime_weekend_multiplier,overtime_holiday_multiplier,overtime_max_hours_month,
             overtime_approval_required,comp_off_enabled,comp_off_minimum_hours,
              comp_off_expiry_days,comp_off_approval_required${setupReady?",overtime_eligible_employee_types":""},updated_by)
           VALUES(${placeholders.join(",")})
         ON CONFLICT(tenant_id) DO UPDATE SET
           timezone=EXCLUDED.timezone,working_days=EXCLUDED.working_days,
           starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,
           break_minutes=EXCLUDED.break_minutes,grace_minutes=EXCLUDED.grace_minutes,
           half_day_hours=EXCLUDED.half_day_hours,full_day_hours=EXCLUDED.full_day_hours,
           late_marks_to_half_day=EXCLUDED.late_marks_to_half_day,
           late_mark_period_days=EXCLUDED.late_mark_period_days,
           early_exit_grace_minutes=EXCLUDED.early_exit_grace_minutes,
           early_exit_marks_to_half_day=EXCLUDED.early_exit_marks_to_half_day,
           absent_below_hours=EXCLUDED.absent_below_hours,
           missed_punch_action=EXCLUDED.missed_punch_action,
           overtime_enabled=EXCLUDED.overtime_enabled,
           overtime_weekday_multiplier=EXCLUDED.overtime_weekday_multiplier,
           overtime_weekend_multiplier=EXCLUDED.overtime_weekend_multiplier,
           overtime_holiday_multiplier=EXCLUDED.overtime_holiday_multiplier,
           overtime_max_hours_month=EXCLUDED.overtime_max_hours_month,
           overtime_approval_required=EXCLUDED.overtime_approval_required,
            ${setupReady?"overtime_eligible_employee_types=EXCLUDED.overtime_eligible_employee_types,":""}
           comp_off_enabled=EXCLUDED.comp_off_enabled,
           comp_off_minimum_hours=EXCLUDED.comp_off_minimum_hours,
           comp_off_expiry_days=EXCLUDED.comp_off_expiry_days,
           comp_off_approval_required=EXCLUDED.comp_off_approval_required,
           updated_by=EXCLUDED.updated_by,updated_at=now()
         RETURNING timezone,working_days,starts_at::text,ends_at::text,break_minutes,
                   grace_minutes,half_day_hours,full_day_hours,late_marks_to_half_day,
                   late_mark_period_days,early_exit_grace_minutes,early_exit_marks_to_half_day,
                   absent_below_hours,missed_punch_action,overtime_enabled,
                   overtime_weekday_multiplier,overtime_weekend_multiplier,overtime_holiday_multiplier,
                     overtime_max_hours_month,overtime_approval_required,${setupReady?"overtime_eligible_employee_types":"ARRAY[]::text[] AS overtime_eligible_employee_types"},comp_off_enabled,
                   comp_off_minimum_hours,comp_off_expiry_days,comp_off_approval_required,updated_at`,
        [tenantId,input.timezone,input.working_days,input.starts_at,input.ends_at,
          input.break_minutes,input.grace_minutes,input.half_day_hours,input.full_day_hours,
          input.late_marks_to_half_day,input.late_mark_period_days,input.early_exit_grace_minutes,
          input.early_exit_marks_to_half_day,input.absent_below_hours,input.missed_punch_action,
          input.overtime_enabled,input.overtime_weekday_multiplier,input.overtime_weekend_multiplier,
          input.overtime_holiday_multiplier,input.overtime_max_hours_month,input.overtime_approval_required,
           input.comp_off_enabled,input.comp_off_minimum_hours,input.comp_off_expiry_days,
            input.comp_off_approval_required,...(setupReady?[input.overtime_eligible_employee_types]:[]),user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.settings_updated","work_settings",tenantId,
      { fields:Object.keys(input) },ip);
    return settings;
  }

  async createHoliday(user: CoreUser, input: WorkHolidayInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const holiday = await this.tenantDb.withTenantTransaction(async (client) => {
      if(input.calendar_id){
        if(!await this.calendarSchemaReady(client))throw new ConflictException("Holiday calendar setup is awaiting its database migration.");
        const calendar=await client.query(`SELECT id,calendar_year FROM core_holiday_calendars
          WHERE tenant_id=$1 AND id=$2 AND status='active' FOR SHARE`,[tenantId,input.calendar_id]);
        if(!calendar.rowCount||Number(calendar.rows[0].calendar_year)!==Number(input.holiday_date.slice(0,4)))
          throw new ConflictException("Choose an active holiday calendar for the holiday’s year.");
        const assigned=input.location_id?await client.query(`SELECT 1 FROM core_holiday_calendar_locations
          WHERE tenant_id=$1 AND calendar_id=$2 AND location_id=$3`,
        [tenantId,input.calendar_id,input.location_id]):null;
        if(input.location_id&&!assigned?.rowCount)
          throw new ConflictException("Choose a location assigned to this holiday calendar.");
        const result=await client.query(
          `INSERT INTO core_holidays(tenant_id,holiday_date,name,kind,location_id,calendar_id,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$7)
           RETURNING id,holiday_date,name,kind,location_id,calendar_id,archived_at,created_at`,
          [tenantId,input.holiday_date,input.name,input.kind,input.location_id,input.calendar_id,user.id],
        );
        return result.rows[0];
      }
      const result = await client.query(
        `INSERT INTO core_holidays(tenant_id,holiday_date,name,kind,location_id,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$6)
         RETURNING id,holiday_date,name,kind,location_id,archived_at,created_at`,
        [tenantId,input.holiday_date,input.name,input.kind,input.location_id,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.holiday_created","holiday",holiday.id,
      { kind:input.kind,holiday_date:input.holiday_date,calendar_id:input.calendar_id },ip);
    return holiday;
  }

  async updateHoliday(user:CoreUser,id:string,input:WorkHolidayInput){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async client=>{
      const beforeResult=await client.query(
        "SELECT * FROM core_holidays WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE",
        [tenantId,id],
      );
      const before=beforeResult.rows[0];
      if(!before)throw new NotFoundException("Active holiday not found.");
      const calendarReady=await this.calendarSchemaReady(client);
      if(input.calendar_id&&!calendarReady)
        throw new ConflictException("Holiday calendar setup is awaiting its database migration.");
      if(input.calendar_id){
        const calendar=await client.query(
          `SELECT id,calendar_year FROM core_holiday_calendars
           WHERE tenant_id=$1 AND id=$2 AND status='active' FOR SHARE`,
          [tenantId,input.calendar_id],
        );
        if(!calendar.rowCount||Number(calendar.rows[0].calendar_year)!==Number(input.holiday_date.slice(0,4)))
          throw new ConflictException("Choose an active holiday calendar for the holiday’s year.");
        if(input.location_id){
          const assigned=await client.query(
            `SELECT 1 FROM core_holiday_calendar_locations
             WHERE tenant_id=$1 AND calendar_id=$2 AND location_id=$3`,
            [tenantId,input.calendar_id,input.location_id],
          );
          if(!assigned.rowCount)throw new ConflictException("Choose a location assigned to this holiday calendar.");
        }
      }
      if(input.location_id){
        const location=await client.query(
          "SELECT 1 FROM core_locations WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
          [tenantId,input.location_id],
        );
        if(!location.rowCount)throw new ConflictException("Choose an active work location.");
      }
      const updated=calendarReady
        ? await client.query(
          `UPDATE core_holidays SET holiday_date=$3,name=$4,kind=$5,location_id=$6,calendar_id=$7,
             updated_by=$8,updated_at=now()
           WHERE tenant_id=$1 AND id=$2
           RETURNING id,holiday_date,name,kind,location_id,calendar_id,archived_at,created_at`,
          [tenantId,id,input.holiday_date,input.name,input.kind,input.location_id,input.calendar_id,user.id],
        )
        : await client.query(
          `UPDATE core_holidays SET holiday_date=$3,name=$4,kind=$5,location_id=$6,updated_by=$7,updated_at=now()
           WHERE tenant_id=$1 AND id=$2
           RETURNING id,holiday_date,name,kind,location_id,archived_at,created_at`,
          [tenantId,id,input.holiday_date,input.name,input.kind,input.location_id,user.id],
        );
      const after=updated.rows[0]!;
      await this.auditSetupMaster(client,user,"holidays",id,"updated",before,after,
        ["holiday_date","name","kind","location_id",...(calendarReady?["calendar_id"]:[])]);
      return after;
    });
  }

  async createCalendar(user:CoreUser,input:WorkHolidayCalendarInput){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    if(!input.location_ids.length)throw new ConflictException("Assign the calendar to at least one active work location.");
    return this.tenantDb.withTenantTransaction(async client=>{
      await this.requireCalendarSchema(client);
      await this.validateCalendarLocations(client,tenantId,input.location_ids);
      const created=(await client.query(`INSERT INTO core_holiday_calendars
        (tenant_id,code,name,calendar_year,optional_holiday_limit,status,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$7)
        RETURNING id,code,name,calendar_year,optional_holiday_limit,status,created_at,updated_at`,
      [tenantId,input.code,input.name,input.calendar_year,input.optional_holiday_limit,input.status,user.id])).rows[0];
      await this.replaceCalendarLocations(client,tenantId,created.id,input.location_ids,user.id);
      const after={...created,location_ids:[...input.location_ids].sort()};
      await this.auditCalendarInTransaction(client,user,created.id,"created",null,after);
      return {...created,location_ids:input.location_ids};
    });
  }

  async listPublishedHolidayTemplates(user:CoreUser){
    this.requireManager(user);
    this.requireTenant(user);
    try{
      const result=await this.parentDb.query(
        `SELECT t.id,t.state_id,s.name AS state_name,s.code AS state_code,
                t.calendar_year,t.version,t.name,t.optional_holiday_limit,t.published_at,
                COALESCE(json_agg(json_build_object(
                  'holiday_date',h.holiday_date::text,'name',h.name,'kind',h.kind,
                  'source_reference',h.source_reference
                ) ORDER BY h.holiday_date,h.sort_order,h.id) FILTER(WHERE h.id IS NOT NULL),'[]'::json) AS holidays
         FROM platform_holiday_templates t
         LEFT JOIN platform_geo_states s ON s.id=t.state_id
         LEFT JOIN platform_geo_countries c ON c.id=s.country_id
         LEFT JOIN platform_holiday_template_dates h ON h.template_id=t.id AND h.archived_at IS NULL
         WHERE t.status='published' AND (t.state_id IS NULL OR (s.status='active' AND c.status='active'))
         GROUP BY t.id,s.id
         ORDER BY t.calendar_year DESC,s.name NULLS FIRST,t.version DESC,t.name`,
      );
      return {items:result.rows};
    }catch(error){
      const code=(error as {code?:string})?.code;
      if(code==="42P01"||code==="42703")
        throw new ServiceUnavailableException("Published holiday templates are awaiting the platform database migration.");
      throw error;
    }
  }

  async copyPublishedHolidayTemplate(
    user:CoreUser,id:string,input:{name:string;location_ids:string[]},
  ){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    if(!input.name.trim()||input.name.trim().length>160)
      throw new BadRequestException("Enter a company calendar name.");
    if(!input.location_ids.length)
      throw new ConflictException("Assign the copied calendar to at least one active work location.");
    let sourceResult;
    let datesResult;
    try{
      sourceResult=await this.parentDb.query(
        `SELECT t.id,t.state_id,s.name AS state_name,s.code AS state_code,
                t.calendar_year,t.version,t.name,t.optional_holiday_limit,t.status,
                s.status AS state_status,c.status AS country_status
         FROM platform_holiday_templates t LEFT JOIN platform_geo_states s ON s.id=t.state_id
         LEFT JOIN platform_geo_countries c ON c.id=s.country_id
         WHERE t.id=$1`,
        [id],
      );
      datesResult=await this.parentDb.query(
        `SELECT holiday_date::text,name,kind FROM platform_holiday_template_dates
         WHERE template_id=$1 AND archived_at IS NULL ORDER BY holiday_date,sort_order,id`,
        [id],
      );
    }catch(error){
      const code=(error as {code?:string})?.code;
      if(code==="42P01"||code==="42703")
        throw new ServiceUnavailableException("Published holiday templates are awaiting the platform database migration.");
      throw error;
    }
    const source=sourceResult.rows[0];
    if(!source||source.status!=="published")throw new NotFoundException("Published holiday template not found.");
    if(source.state_id&&(source.state_status!=="active"||source.country_status!=="active"))
      throw new ConflictException("This state’s template is not available for new company calendars.");
    if(!datesResult.rowCount)throw new ConflictException("This published template has no holiday dates to copy.");
    return this.tenantDb.withTenantTransaction(async client=>{
      await this.requireCalendarSchema(client);
      const provenanceReady=await client.query(`SELECT
        EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
          AND table_name='core_holiday_calendars' AND column_name='source_template_id')
        AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
          AND table_name='core_holiday_calendars' AND column_name='source_template_version')
        AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
          AND table_name='core_holiday_calendars' AND column_name='source_template_name') AS ready`);
      if(provenanceReady.rows[0]?.ready!==true)
        throw new ConflictException("Company holiday-template copying is awaiting the approved tenant database migration.");
      await this.validateCalendarLocations(client,tenantId,input.location_ids);
      if(source.state_id){
        const selected=await client.query(
          `SELECT id,state FROM core_locations WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL`,
          [tenantId,input.location_ids],
        );
        const expected=new Set([String(source.state_name).trim().toLocaleLowerCase(),String(source.state_code).trim().toLocaleLowerCase()]);
        const unmatched=selected.rows.filter(row=>!row.state||!expected.has(String(row.state).trim().toLocaleLowerCase()));
        if(unmatched.length)throw new ConflictException("A state-scoped template can only be copied to work locations in that state.");
      }
      const overlapping=await client.query(
        `SELECT c.name,cl.location_id FROM core_holiday_calendars c
         JOIN core_holiday_calendar_locations cl ON cl.tenant_id=c.tenant_id AND cl.calendar_id=c.id
         WHERE c.tenant_id=$1 AND c.calendar_year=$2 AND c.status='active'
           AND cl.location_id=ANY($3::uuid[]) LIMIT 1`,
        [tenantId,source.calendar_year,input.location_ids],
      );
      if(overlapping.rowCount)
        throw new ConflictException(`A selected location already has an active ${source.calendar_year} calendar (${overlapping.rows[0].name}).`);
      const holidayDates=datesResult.rows.map(row=>row.holiday_date);
      const collisions=await client.query(
        `SELECT holiday_date::text,name FROM core_holidays
         WHERE tenant_id=$1 AND archived_at IS NULL AND holiday_date=ANY($2::date[]) LIMIT 1`,
        [tenantId,holidayDates],
      );
      if(collisions.rowCount)
        throw new ConflictException(`A selected date already has an active company holiday: ${collisions.rows[0].name} (${collisions.rows[0].holiday_date}).`);
      const created=(await client.query(
        `INSERT INTO core_holiday_calendars
         (tenant_id,code,name,calendar_year,optional_holiday_limit,status,created_by,updated_by,
          source_template_id,source_template_version,source_template_name)
         VALUES($1,'TPL-'||$4||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
          $2,$4,$5,'active',$3,$3,$6,$7,$8)
         RETURNING id,code,name,calendar_year,optional_holiday_limit,status,
                   source_template_id,source_template_version,source_template_name,created_at,updated_at`,
        [tenantId,input.name.trim(),user.id,source.calendar_year,source.optional_holiday_limit,
          source.id,source.version,source.name],
      )).rows[0];
      await this.replaceCalendarLocations(client,tenantId,created.id,input.location_ids,user.id);
      for(const holiday of datesResult.rows){
        await client.query(
          `INSERT INTO core_holidays
           (tenant_id,holiday_date,name,kind,location_id,calendar_id,created_by,updated_by)
           VALUES($1,$2,$3,$4,NULL,$5,$6,$6)`,
          [tenantId,holiday.holiday_date,holiday.name,holiday.kind,created.id,user.id],
        );
      }
      const after={...created,location_ids:[...input.location_ids].sort(),copied_holidays:datesResult.rowCount};
      await this.auditCalendarInTransaction(client,user,created.id,"created",null,after);
      return {...created,location_ids:input.location_ids,copied_holidays:datesResult.rowCount};
    });
  }

  async updateCalendar(user:CoreUser,id:string,input:WorkHolidayCalendarInput){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async client=>{
      await this.requireCalendarSchema(client);
      const currentResult=await client.query(`SELECT * FROM core_holiday_calendars
        WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,id]);
      const current=currentResult.rows[0];
      if(!current)throw new NotFoundException("Holiday calendar not found.");
      const oldAssignments=await client.query(`SELECT location_id FROM core_holiday_calendar_locations
        WHERE tenant_id=$1 AND calendar_id=$2 ORDER BY location_id`,[tenantId,id]);
      const previous={...current,location_ids:oldAssignments.rows.map(row=>row.location_id)};
      if(Number(current.calendar_year)!==input.calendar_year){
        const linked=await client.query(`SELECT 1 FROM core_holidays WHERE tenant_id=$1 AND calendar_id=$2 LIMIT 1`,[tenantId,id]);
        if(linked.rowCount)throw new ConflictException("A calendar year cannot change after holidays have been added.");
      }
      await this.validateCalendarLocations(client,tenantId,input.location_ids);
      const existingHolidayLocations=await client.query(`SELECT DISTINCT location_id FROM core_holidays
        WHERE tenant_id=$1 AND calendar_id=$2 AND location_id IS NOT NULL`,[tenantId,id]);
      if(existingHolidayLocations.rows.some(row=>!input.location_ids.includes(row.location_id)))
        throw new ConflictException("A location used by an existing holiday cannot be removed from this calendar.");
      const updated=(await client.query(`UPDATE core_holiday_calendars SET code=$3,name=$4,calendar_year=$5,
        optional_holiday_limit=$6,status=$7,updated_by=$8,updated_at=now()
        WHERE tenant_id=$1 AND id=$2
        RETURNING id,code,name,calendar_year,optional_holiday_limit,status,created_at,updated_at`,
      [tenantId,id,input.code,input.name,input.calendar_year,input.optional_holiday_limit,input.status,user.id])).rows[0];
      await this.replaceCalendarLocations(client,tenantId,id,input.location_ids,user.id);
      const after={...updated,location_ids:[...input.location_ids].sort()};
      await this.auditCalendarInTransaction(client,user,id,"updated",previous,after);
      return {...updated,location_ids:input.location_ids};
    });
  }

  private async calendarSchemaReady(client:import("pg").PoolClient){
    const result=await client.query(`SELECT to_regclass('public.core_holiday_calendars') IS NOT NULL
      AND to_regclass('public.core_holiday_calendar_locations') IS NOT NULL
      AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='core_holidays' AND column_name='calendar_id')
      AND to_regclass('public.core_master_audit') IS NOT NULL AS ready`);
    return result.rows[0]?.ready===true;
  }
  private async requireCalendarSchema(client:import("pg").PoolClient){
    if(!await this.calendarSchemaReady(client))throw new ConflictException("Holiday calendar setup is awaiting its database migration.");
  }
  private async validateCalendarLocations(client:import("pg").PoolClient,tenantId:string,locationIds:string[]){
    const result=await client.query(`SELECT id FROM core_locations WHERE tenant_id=$1 AND id=ANY($2::uuid[])
      AND archived_at IS NULL`,[tenantId,locationIds]);
    if(result.rowCount!==locationIds.length)throw new ConflictException("Select active locations from this workspace.");
  }
  private async replaceCalendarLocations(client:import("pg").PoolClient,tenantId:string,calendarId:string,locationIds:string[],userId:string){
    await client.query(`DELETE FROM core_holiday_calendar_locations WHERE tenant_id=$1 AND calendar_id=$2`,[tenantId,calendarId]);
    for(const locationId of locationIds)await client.query(`INSERT INTO core_holiday_calendar_locations
      (tenant_id,calendar_id,location_id,created_by) VALUES($1,$2,$3,$4)`,[tenantId,calendarId,locationId,userId]);
  }
  private async auditCalendarInTransaction(client:import("pg").PoolClient,user:CoreUser,id:string,action:string,before:unknown,after:unknown){
    const afterValue=after as {source_template_id?:string|null};
    const fields=["code","name","calendar_year","optional_holiday_limit","status","location_ids"];
    if(afterValue?.source_template_id)fields.push("source_template_id","source_template_version");
    await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
      VALUES($1,'holiday-calendars',$2,$3,$4,$5::jsonb,$6::jsonb,$7::text[])`,
    [user.tenantId,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),
      fields]);
  }

  async archiveHoliday(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const holiday = await this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `UPDATE core_holidays SET archived_at=now(),archived_by=$3,updated_by=$3,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL
         RETURNING id,holiday_date,name,kind,archived_at`,
        [tenantId,id,user.id],
      );
      if (!result.rowCount) throw new NotFoundException("Holiday not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.holiday_archived","holiday",id,{},ip);
    return holiday;
  }

  async restoreHoliday(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const holiday = await this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query(
        `UPDATE core_holidays SET archived_at=NULL,archived_by=NULL,updated_by=$3,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NOT NULL
         RETURNING id,holiday_date,name,kind,archived_at`,
        [tenantId,id,user.id],
      );
      if (!result.rowCount) throw new NotFoundException("Archived holiday not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.holiday_restored","holiday",id,{},ip);
    return holiday;
  }

  async createShift(user: CoreUser, input: WorkShiftInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const shift = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.lockShifts(client,tenantId);
      const setupReady=await this.attendanceSetupSchemaReady(client);
      const currentDefault = await client.query(
        "SELECT 1 FROM core_shifts WHERE tenant_id=$1 AND archived_at IS NULL AND is_default=true",
        [tenantId],
      );
      const makeDefault = input.is_default || !currentDefault.rowCount;
      if (makeDefault) {
        await client.query(
          "UPDATE core_shifts SET is_default=false WHERE tenant_id=$1 AND archived_at IS NULL",
          [tenantId],
        );
      }
      const result = await client.query(
        `INSERT INTO core_shifts
           (tenant_id,name,starts_at,ends_at,shift_type,rotation_cycle_weeks,working_days,break_minutes,grace_minutes${setupReady?",half_day_hours":""},
            is_default,created_by,updated_by)
         VALUES(${setupReady?"$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12":"$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11"})
         RETURNING id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,
                    working_days,break_minutes,${setupReady?"half_day_hours":"4::numeric AS half_day_hours"},
                   grace_minutes,is_default,archived_at,created_at,updated_at`,
        [tenantId,input.name,input.starts_at,input.ends_at,input.shift_type,input.rotation_cycle_weeks,
           input.working_days,input.break_minutes,input.grace_minutes,
           ...(setupReady?[input.half_day_hours,makeDefault,user.id]:[makeDefault,user.id])],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_created","shift",shift.id,
      { is_default:shift.is_default },ip);
    return shift;
  }

  async updateShift(user: CoreUser, id: string, input: WorkShiftInput, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const shift = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.lockShifts(client,tenantId);
      const setupReady=await this.attendanceSetupSchemaReady(client);
      const found = await client.query(
        `SELECT is_default FROM core_shifts
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Active shift not found.");
      const wasDefault = found.rows[0].is_default;
      if (input.is_default) {
        await client.query(
          "UPDATE core_shifts SET is_default=false WHERE tenant_id=$1 AND archived_at IS NULL AND id<>$2",
          [tenantId,id],
        );
      } else if (wasDefault) {
        const alternative = await client.query(
          `SELECT id FROM core_shifts
           WHERE tenant_id=$1 AND archived_at IS NULL AND id<>$2
           ORDER BY created_at,id LIMIT 1`,
          [tenantId,id],
        );
        if (!alternative.rowCount) {
          throw new ConflictException("Add another active shift before removing the only default shift.");
        }
        await client.query(
          "UPDATE core_shifts SET is_default=false WHERE tenant_id=$1 AND id=$2",
          [tenantId,id],
        );
        await client.query(
          "UPDATE core_shifts SET is_default=true,updated_at=now() WHERE tenant_id=$1 AND id=$2",
          [tenantId,alternative.rows[0].id],
        );
      }
      const result = await client.query(
         `UPDATE core_shifts SET name=$3,starts_at=$4,ends_at=$5,shift_type=$6,
            rotation_cycle_weeks=$7,working_days=$8,break_minutes=$9,grace_minutes=$10,
             ${setupReady?"half_day_hours=$11,":""}is_default=$${setupReady?12:11},updated_by=$${setupReady?13:12},updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,name,starts_at::text,ends_at::text,shift_type,rotation_cycle_weeks,
                     working_days,break_minutes,${setupReady?"half_day_hours":"4::numeric AS half_day_hours"},
                   grace_minutes,is_default,archived_at,created_at,updated_at`,
        [tenantId,id,input.name,input.starts_at,input.ends_at,input.shift_type,input.rotation_cycle_weeks,
           input.working_days,input.break_minutes,input.grace_minutes,
           ...(setupReady?[input.half_day_hours,input.is_default,user.id]:[input.is_default,user.id])],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_updated","shift",id,
      { fields:Object.keys(input) },ip);
    return shift;
  }

  async archiveShift(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const shift = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.lockShifts(client,tenantId);
      const found = await client.query(
        `SELECT is_default FROM core_shifts
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Active shift not found.");
      let replacementId: string | null = null;
      if (found.rows[0].is_default) {
        const replacement = await client.query(
          `SELECT id FROM core_shifts
           WHERE tenant_id=$1 AND id<>$2 AND archived_at IS NULL
           ORDER BY created_at,id LIMIT 1`,
          [tenantId,id],
        );
        if (!replacement.rowCount) {
          throw new ConflictException("Add another active shift before archiving the only default shift.");
        }
        replacementId = replacement.rows[0].id;
      }
      const result = await client.query(
        `UPDATE core_shifts SET archived_at=now(),archived_by=$3,updated_by=$3,
           is_default=false,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,name,archived_at`,
        [tenantId,id,user.id],
      );
      if (replacementId) {
        await client.query(
          "UPDATE core_shifts SET is_default=true,updated_at=now() WHERE tenant_id=$1 AND id=$2",
          [tenantId,replacementId],
        );
      }
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_archived","shift",id,{},ip);
    return shift;
  }

  async restoreShift(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const shift = await this.tenantDb.withTenantTransaction(async (client) => {
      await this.lockShifts(client,tenantId);
      const activeDefault = await client.query(
        "SELECT 1 FROM core_shifts WHERE tenant_id=$1 AND archived_at IS NULL AND is_default=true",
        [tenantId],
      );
      const result = await client.query(
        `UPDATE core_shifts SET archived_at=NULL,archived_by=NULL,is_default=$3,
           updated_by=$4,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND archived_at IS NOT NULL
         RETURNING id,name,is_default,archived_at`,
        [tenantId,id,!activeDefault.rowCount,user.id],
      );
      if (!result.rowCount) throw new NotFoundException("Archived shift not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_restored","shift",id,
      { is_default:shift.is_default },ip);
    return shift;
  }

  async createWeeklyOffPolicy(user:CoreUser,input:WeeklyOffPolicyInput,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const policy=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      await this.lockWeeklyOffLocations(client,tenantId,input.location_ids);
      await this.validateWeeklyOffLocations(client,tenantId,input.location_ids);
      const created=(await client.query(`INSERT INTO core_weekly_off_policies
        (tenant_id,code,name,working_days,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$5)
        RETURNING id,code,name,working_days,archived_at,created_at,updated_at`,
      [tenantId,input.code,input.name,input.working_days,user.id])).rows[0];
      await this.replaceWeeklyOffLocations(client,tenantId,created.id,input.location_ids,user.id);
      const after={...created,location_ids:[...input.location_ids].sort()};
      await this.auditSetupMaster(client,user,"weekly-off-policies",created.id,"created",null,after,
        ["code","name","working_days","location_ids"]);
      return {...created,location_ids:input.location_ids};
    });
    await this.audit(user,tenantId,"hrms.work_schedule.weekly_off_policy_created",
      "weekly_off_policy",policy.id,{location_ids:input.location_ids},ip);
    return policy;
  }

  async updateWeeklyOffPolicy(user:CoreUser,id:string,input:WeeklyOffPolicyInput,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const policy=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      const current=(await client.query(`SELECT * FROM core_weekly_off_policies
        WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,[tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Weekly-off policy not found.");
      const oldLocations=await client.query(`SELECT location_id FROM core_weekly_off_policy_locations
        WHERE tenant_id=$1 AND policy_id=$2 ORDER BY location_id`,[tenantId,id]);
      const before={...current,location_ids:oldLocations.rows.map(row=>row.location_id)};
      await this.lockWeeklyOffLocations(client,tenantId,input.location_ids);
      await this.validateWeeklyOffLocations(client,tenantId,input.location_ids,id);
      const updated=(await client.query(`UPDATE core_weekly_off_policies SET code=$3,name=$4,
        working_days=$5,updated_by=$6,updated_at=now()
        WHERE tenant_id=$1 AND id=$2
        RETURNING id,code,name,working_days,archived_at,created_at,updated_at`,
      [tenantId,id,input.code,input.name,input.working_days,user.id])).rows[0];
      await this.replaceWeeklyOffLocations(client,tenantId,id,input.location_ids,user.id);
      const after={...updated,location_ids:[...input.location_ids].sort()};
      await this.auditSetupMaster(client,user,"weekly-off-policies",id,"updated",before,after,
        ["code","name","working_days","location_ids"]);
      return {...updated,location_ids:input.location_ids};
    });
    await this.audit(user,tenantId,"hrms.work_schedule.weekly_off_policy_updated",
      "weekly_off_policy",id,{fields:Object.keys(input)},ip);
    return policy;
  }

  async archiveWeeklyOffPolicy(user:CoreUser,id:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const result=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      const current=(await client.query(`SELECT id,code,name,working_days FROM core_weekly_off_policies
        WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,[tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Weekly-off policy not found.");
      const assigned=await client.query(`SELECT location_id FROM core_weekly_off_policy_locations
        WHERE tenant_id=$1 AND policy_id=$2 ORDER BY location_id`,[tenantId,id]);
      await this.lockWeeklyOffLocations(client,tenantId,assigned.rows.map(row=>String(row.location_id)));
      const archived=(await client.query(`UPDATE core_weekly_off_policies SET archived_at=now(),
        archived_by=$3,updated_by=$3,updated_at=now()
        WHERE tenant_id=$1 AND id=$2 RETURNING id,code,name,archived_at`,[tenantId,id,user.id])).rows[0];
      const before={...current,location_ids:assigned.rows.map(row=>row.location_id)};
      const after={...archived,location_ids:before.location_ids};
      await this.auditSetupMaster(client,user,"weekly-off-policies",id,"archived",before,after,["archived_at","location_ids"]);
      return after;
    });
    await this.audit(user,tenantId,"hrms.work_schedule.weekly_off_policy_archived",
      "weekly_off_policy",id,{},ip);
    return result;
  }

  async restoreWeeklyOffPolicy(user:CoreUser,id:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const policy=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      const current=(await client.query(`SELECT id,code,name,working_days FROM core_weekly_off_policies
        WHERE tenant_id=$1 AND id=$2 AND archived_at IS NOT NULL FOR UPDATE`,[tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Archived weekly-off policy not found.");
      const locationRows=await client.query(`SELECT location_id FROM core_weekly_off_policy_locations
        WHERE tenant_id=$1 AND policy_id=$2 ORDER BY location_id`,[tenantId,id]);
      const locationIds=locationRows.rows.map(row=>String(row.location_id));
      await this.lockWeeklyOffLocations(client,tenantId,locationIds);
      await this.validateWeeklyOffLocations(client,tenantId,locationIds,id);
      const restored=(await client.query(`UPDATE core_weekly_off_policies SET archived_at=NULL,archived_by=NULL,
        updated_by=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2
        RETURNING id,code,name,working_days,archived_at`,[tenantId,id,user.id])).rows[0];
      const after={...restored,location_ids:locationIds};
      await this.auditSetupMaster(client,user,"weekly-off-policies",id,"restored",
        {...current,location_ids:locationIds},after,["archived_at","location_ids"]);
      return after;
    });
    await this.audit(user,tenantId,"hrms.work_schedule.weekly_off_policy_restored",
      "weekly_off_policy",id,{},ip);
    return policy;
  }

  async createShiftRoster(user:CoreUser,input:ShiftRosterInput,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const roster=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      await this.lockRosterEmployees(client,[input.employee_id]);
      await this.validateRoster(client,tenantId,input);
      const created=(await client.query(`INSERT INTO core_shift_rosters
        (tenant_id,employee_id,shift_ids,starts_on,ends_on,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$6)
        RETURNING id,employee_id,shift_ids,starts_on,ends_on,archived_at,created_at,updated_at`,
      [tenantId,input.employee_id,input.shift_ids,input.starts_on,input.ends_on,user.id])).rows[0];
      await this.auditSetupMaster(client,user,"shift-rosters",created.id,"created",null,created,
        ["employee_id","shift_ids","starts_on","ends_on"]);
      return created;
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_roster_created",
      "shift_roster",roster.id,{employee_id:input.employee_id,shift_ids:input.shift_ids},ip);
    return roster;
  }

  async updateShiftRoster(user:CoreUser,id:string,input:ShiftRosterInput,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const roster=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      const current=(await client.query(`SELECT * FROM core_shift_rosters
        WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,[tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Shift roster not found.");
      await this.lockRosterEmployees(client,[current.employee_id,input.employee_id]);
      await this.validateRoster(client,tenantId,input,id);
      const updated=(await client.query(`UPDATE core_shift_rosters SET employee_id=$3,shift_ids=$4,
        starts_on=$5,ends_on=$6,updated_by=$7,updated_at=now()
        WHERE tenant_id=$1 AND id=$2
        RETURNING id,employee_id,shift_ids,starts_on,ends_on,archived_at,created_at,updated_at`,
      [tenantId,id,input.employee_id,input.shift_ids,input.starts_on,input.ends_on,user.id])).rows[0];
      await this.auditSetupMaster(client,user,"shift-rosters",id,"updated",current,updated,
        ["employee_id","shift_ids","starts_on","ends_on"]);
      return updated;
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_roster_updated",
      "shift_roster",id,{fields:Object.keys(input)},ip);
    return roster;
  }

  async archiveShiftRoster(user:CoreUser,id:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const roster=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      const current=(await client.query(`SELECT id,employee_id,shift_ids,starts_on,ends_on
        FROM core_shift_rosters WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,
      [tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Shift roster not found.");
      const archived=(await client.query(`UPDATE core_shift_rosters SET archived_at=now(),
        archived_by=$3,updated_by=$3,updated_at=now()
        WHERE tenant_id=$1 AND id=$2 RETURNING id,employee_id,shift_ids,starts_on,ends_on,archived_at`,
      [tenantId,id,user.id])).rows[0];
      await this.auditSetupMaster(client,user,"shift-rosters",id,"archived",current,archived,["archived_at"]);
      return archived;
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_roster_archived","shift_roster",id,{},ip);
    return roster;
  }

  async restoreShiftRoster(user:CoreUser,id:string,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const roster=await this.tenantDb.withTenantTransaction(async client=>{
      await this.requireAttendanceSetupSchema(client);
      const current=(await client.query(`SELECT id,employee_id,shift_ids,starts_on,ends_on
        FROM core_shift_rosters WHERE tenant_id=$1 AND id=$2 AND archived_at IS NOT NULL FOR UPDATE`,
      [tenantId,id])).rows[0];
      if(!current)throw new NotFoundException("Archived shift roster not found.");
      const input={employee_id:current.employee_id,shift_ids:current.shift_ids,
        starts_on:String(current.starts_on).slice(0,10),ends_on:current.ends_on?String(current.ends_on).slice(0,10):null};
      await this.lockRosterEmployees(client,[input.employee_id]);
      await this.validateRoster(client,tenantId,input,id);
      const restored=(await client.query(`UPDATE core_shift_rosters SET archived_at=NULL,archived_by=NULL,
        updated_by=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2
        RETURNING id,employee_id,shift_ids,starts_on,ends_on,archived_at`,[tenantId,id,user.id])).rows[0];
      await this.auditSetupMaster(client,user,"shift-rosters",id,"restored",current,restored,["archived_at"]);
      return restored;
    });
    await this.audit(user,tenantId,"hrms.work_schedule.shift_roster_restored","shift_roster",id,{},ip);
    return roster;
  }

  private async validateWeeklyOffLocations(
    client:import("pg").PoolClient,tenantId:string,locationIds:string[],excludePolicyId?:string,
  ){
    const locations=await client.query(`SELECT id,company_id FROM core_locations
      WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL`,[tenantId,locationIds]);
    if(locations.rowCount!==locationIds.length)throw new ConflictException("Choose active locations from this workspace.");
    const companies=new Set(locations.rows.map(row=>row.company_id??"unassigned"));
    if(companies.size>1)throw new ConflictException("A weekly-off policy can include locations from only one legal entity.");
    const conflict=await client.query(`SELECT assignment.location_id FROM core_weekly_off_policy_locations assignment
      JOIN core_weekly_off_policies policy ON policy.tenant_id=assignment.tenant_id AND policy.id=assignment.policy_id
      WHERE assignment.tenant_id=$1 AND assignment.location_id=ANY($2::uuid[]) AND policy.archived_at IS NULL
        AND assignment.policy_id<>COALESCE($3::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
      LIMIT 1`,[tenantId,locationIds,excludePolicyId??null]);
    if(conflict.rowCount)throw new ConflictException("A location can use only one active weekly-off policy.");
  }

  private async lockWeeklyOffLocations(client:import("pg").PoolClient,tenantId:string,locationIds:string[]){
    for(const locationId of [...new Set(locationIds)].sort())
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`weekly-off:${tenantId}:${locationId}`]);
  }

  private async replaceWeeklyOffLocations(
    client:import("pg").PoolClient,tenantId:string,policyId:string,locationIds:string[],userId:string,
  ){
    await client.query("DELETE FROM core_weekly_off_policy_locations WHERE tenant_id=$1 AND policy_id=$2",[tenantId,policyId]);
    for(const locationId of locationIds)await client.query(`INSERT INTO core_weekly_off_policy_locations
      (tenant_id,policy_id,location_id,created_by) VALUES($1,$2,$3,$4)`,[tenantId,policyId,locationId,userId]);
  }

  private async lockRosterEmployees(client:import("pg").PoolClient,employeeIds:string[]){
    for(const employeeId of [...new Set(employeeIds)].sort())
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`shift-roster:${employeeId}`]);
  }

  private async validateRoster(
    client:import("pg").PoolClient,tenantId:string,input:ShiftRosterInput,excludeRosterId?:string,
  ){
    const employee=await client.query(`SELECT 1 FROM core_employees
      WHERE tenant_id=$1 AND id=$2 AND status IN ('active','on_leave')`,[tenantId,input.employee_id]);
    if(!employee.rowCount)throw new ConflictException("Choose an active employee from this workspace.");
    const uniqueShiftIds=[...new Set(input.shift_ids)];
    const shifts=await client.query(`SELECT id FROM core_shifts
      WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL`,[tenantId,uniqueShiftIds]);
    if(shifts.rowCount!==uniqueShiftIds.length)throw new ConflictException("Choose active shifts from this workspace.");
    const overlap=await client.query(`SELECT 1 FROM core_shift_rosters
      WHERE tenant_id=$1 AND employee_id=$2 AND archived_at IS NULL
        AND id<>COALESCE($5::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
        AND ($4::date IS NULL OR starts_on<=$4::date)
        AND (ends_on IS NULL OR ends_on>=$3::date)
      LIMIT 1`,[tenantId,input.employee_id,input.starts_on,input.ends_on,excludeRosterId??null]);
    if(overlap.rowCount)throw new ConflictException("This employee already has a roster covering part of those dates.");
  }

  private async requireAttendanceSetupSchema(client:import("pg").PoolClient){
    if(!await this.attendanceSetupSchemaReady(client))
      throw new ConflictException("Attendance and leave setup is waiting for its approved database migration.");
  }

  private async attendanceSetupSchemaReady(client:import("pg").PoolClient){
    const result=await client.query(`SELECT
      to_regclass('public.core_weekly_off_policies') IS NOT NULL
      AND to_regclass('public.core_weekly_off_policy_locations') IS NOT NULL
      AND to_regclass('public.core_shift_rosters') IS NOT NULL
      AND to_regclass('public.core_leave_type_scopes') IS NOT NULL
      AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='core_shifts' AND column_name='half_day_hours')
      AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='core_work_settings' AND column_name='overtime_eligible_employee_types')
      AS ready`);
    return result.rows[0]?.ready===true;
  }

  private async auditSetupMaster(
    client:import("pg").PoolClient,user:CoreUser,key:string,id:string,action:string,
    before:unknown,after:unknown,fields:string[],
  ){
    await client.query(`INSERT INTO core_master_audit
      (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::text[])`,
    [user.tenantId,key,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),fields]);
  }

  private async lockShifts(
    client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
    tenantId: string,
  ) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      [`${tenantId}:core-shifts`],
    );
  }

  private async audit(
    user: CoreUser,
    tenantId: string,
    action: string,
    entity: string,
    entityId: string,
    afterValue: Record<string, unknown>,
    ip: string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,entityId,JSON.stringify(afterValue),ip],
    );
  }

  private requireTenant(user: CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireManager(user: CoreUser) {
    if (!this.requireTenant(user) ||
      (!managers.has(user.role) && !hasExplicitPermission(user,"hrms.attendance.manage"))) {
      throw new ForbiddenException("Only workspace administrators can manage work schedules.");
    }
  }
}
