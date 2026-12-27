import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";
import type {
  DepartmentCreate,
  DepartmentUpdate,
  DesignationCreate,
  DesignationListQuery,
  DesignationUpdate,
  EmployeeCreate,
  EmployeeHistoryCreate,
  EmployeeListQuery,
  EmployeeSkillsUpdate,
  EmployeeUpdate,
  LocationCreate,
  LocationUpdate,
  MasterListQuery,
  OnboardingTaskCreate,
  OnboardingTaskList,
  OnboardingTaskStatus,
  OnboardingTaskUpdate,
  OffboardingCaseCreate,
  OffboardingCaseList,
  OffboardingTaskCreate,
  OffboardingTaskUpdate,
} from "./core.schema.js";
import { EmployeeDocumentStorage } from "./employee-document-storage.js";
import type { EmployeeDocumentUpload } from "./employee-document-validation.js";
import { createEmployeeNotification } from "../notifications/notification-events.js";
import {
  decryptEmployeeIdentifiers,
  encryptEmployeeIdentifiers,
} from "./employee-sensitive-crypto.js";
import { hasOwnRecordPermission, hasAnyExplicitPermission, hasExplicitPermission } from "../../security/user-permissions.js";
import { EmployeeLoginProvisioningService } from "./employee-login-provisioning.service.js";

export type CoreUser = {
  id: string;
  tenantId: string | null;
  role: string;
  activeRoleCode?: string | null;
  email?: string;
  fullName: string;
  permissionCodes?: string[];
  accessProfileAssigned?: boolean;
  enabledModules?: string[];
  accessLocationIds?: string[] | null;
  recordScope?: "own" | "team" | "all";
};

const managementRoles = new Set(["owner", "admin", "hr_admin"]);
const companyAssignmentRoles = new Set(["owner", "admin", "hr_admin"]);
const directoryRoles = new Set([...managementRoles, "payroll_admin"]);
const badRequestMessage = "Review the employee or department details and try again.";
const cursorEncode = (createdAt: Date | string, id: string) =>
  Buffer.from(JSON.stringify([new Date(createdAt).toISOString(), id])).toString("base64url");
const cursorDecode = (cursor?: string) => {
  if (!cursor) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(value) || value.length !== 2 ||
        typeof value[0] !== "string" || !Number.isFinite(Date.parse(value[0])) ||
        typeof value[1] !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value[1])) {
      throw new Error();
    }
    return [new Date(value[0]).toISOString(), value[1]] as const;
  } catch {
    throw new ConflictException("This list cursor is invalid. Refresh the list to continue.");
  }
};

@Injectable()
export class CoreService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
    @Inject(EmployeeDocumentStorage) private readonly documentStorage:EmployeeDocumentStorage = new EmployeeDocumentStorage(),
    @Optional() @Inject(EmployeeLoginProvisioningService)
    private readonly employeeLoginProvisioning?: EmployeeLoginProvisioningService,
  ) {}

  async summary(user: CoreUser) {
    this.requireDirectory(user);
    const tenantId = this.requireTenant(user);
    const result = await this.tenantDb.withTenantTransaction(async (client) => {
      const counts = await client.query(
        `SELECT
           (SELECT count(*)::integer FROM core_employees WHERE tenant_id=$1) AS employees,
           (SELECT count(*)::integer FROM core_employees WHERE tenant_id=$1 AND status='active') AS active_employees,
            (SELECT count(*)::integer FROM core_departments WHERE tenant_id=$1 AND archived_at IS NULL) AS departments`,
        [tenantId],
      );
      return counts.rows[0];
    });
    const entitlement = await this.parentDb.query<{ employee_limit: number | null }>(
      `SELECT CASE WHEN s.status='trial' THEN 20
                   ELSE NULLIF(p.limits->>'employee_limit','')::integer
               END AS employee_limit
       FROM subscriptions s JOIN plans p ON p.code=s.plan_code
       WHERE s.tenant_id=$1 AND s.status IN ('trial','active','past_due','grace')`,
      [tenantId],
    );
    return { ...result, employee_limit: entitlement.rows[0]?.employee_limit ?? null };
  }

  dashboardOverview(user: CoreUser) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      const summary = await client.query(
        `SELECT
           count(*)::integer AS employees,
           count(*) FILTER (WHERE status IN ('active','on_leave'))::integer AS active_employees,
           count(*) FILTER (
             WHERE hire_date >= date_trunc('month',CURRENT_DATE)::date
               AND hire_date < (date_trunc('month',CURRENT_DATE)+interval '1 month')::date
           )::integer AS new_hires_this_month,
           count(DISTINCT d.id) FILTER (WHERE d.archived_at IS NULL)::integer AS departments
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE e.tenant_id=$1`,
        [tenantId],
      );
      const monthlyHires = await client.query(
        `WITH months AS (
           SELECT generate_series(
             date_trunc('month',CURRENT_DATE)-interval '11 months',
             date_trunc('month',CURRENT_DATE),
             interval '1 month'
           ) AS month
         )
         SELECT to_char(months.month,'YYYY-MM') AS month,
                count(e.id)::integer AS hires
         FROM months
         LEFT JOIN core_employees e
           ON e.tenant_id=$1
          AND e.hire_date>=months.month::date
          AND e.hire_date<(months.month+interval '1 month')::date
         GROUP BY months.month
         ORDER BY months.month`,
        [tenantId],
      );
      const departmentDistribution = await client.query(
        `SELECT COALESCE(d.name,'Unassigned') AS name,count(e.id)::integer AS employee_count
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE e.tenant_id=$1 AND e.status IN ('active','on_leave')
         GROUP BY d.id,d.name
         ORDER BY employee_count DESC,name
         LIMIT 8`,
        [tenantId],
      );
      const recentEmployees = await client.query(
        `SELECT e.id,e.employee_code,e.full_name,e.job_title,e.hire_date,e.created_at,
                d.name AS department_name
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         WHERE e.tenant_id=$1
         ORDER BY e.created_at DESC,e.id DESC
         LIMIT 5`,
        [tenantId],
      );
      const missingJoining = await client.query(
        `SELECT count(*)::integer AS count,
                COALESCE(array_agg(e.employee_code ORDER BY e.employee_code),ARRAY[]::text[]) AS employee_codes
         FROM core_employees e
         WHERE e.tenant_id=$1
           AND e.status IN ('active','on_leave')
           AND e.hire_date IS NULL`,
        [tenantId],
      );
      return {
        summary: summary.rows[0],
        monthly_hires: monthlyHires.rows,
        department_distribution: departmentDistribution.rows,
        recent_employees: recentEmployees.rows,
        missing_joining: missingJoining.rows[0] ?? { count: 0, employee_codes: [] },
      };
    });
  }

  departments(user: CoreUser, query: MasterListQuery & {company_id?:string|"unassigned"}) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      const cursor = cursorDecode(query.cursor);
      const result = await client.query(
        `SELECT d.id,d.name,d.code,d.parent_id,d.company_id,d.archived_at,d.created_at,d.updated_at,
                to_jsonb(d)->>'department_head_id' AS department_head_id,
                to_jsonb(d)->>'business_unit_id' AS business_unit_id,
                to_jsonb(d)->>'cost_center_id' AS cost_center_id,
                to_jsonb(d)->>'description' AS description,
                to_jsonb(d)->>'effective_from' AS effective_from,
                to_jsonb(d)->>'effective_to' AS effective_to,
                NULL::integer AS cost_center_count,
                p.name AS parent_name,
                (SELECT count(*)::integer FROM core_employees e
                 WHERE e.tenant_id=d.tenant_id AND e.department_id=d.id) AS employee_count
         FROM core_departments d
         LEFT JOIN core_departments p ON p.tenant_id=d.tenant_id AND p.id=d.parent_id
         WHERE d.tenant_id=$1
           AND ($2::text IS NULL OR d.name ILIKE '%'||$2||'%' OR d.code ILIKE '%'||$2||'%')
           AND ($3::boolean OR d.archived_at IS NULL)
           AND ($4::timestamptz IS NULL OR (d.created_at,d.id)>($4,$5::uuid))
           AND ($7::text IS NULL OR CASE WHEN $7='unassigned' THEN d.company_id IS NULL ELSE d.company_id=$7::uuid END)
         ORDER BY d.created_at,d.id LIMIT $6`,
        [tenantId,query.search || null,query.include_archived,cursor?.[0] ?? null,cursor?.[1] ?? null,query.limit+1,query.company_id??null],
      );
      const rows = result.rows.slice(0,query.limit);
      return {
        items: rows,
        next_cursor: result.rows.length > query.limit
          ? cursorEncode(rows.at(-1)!.created_at,rows.at(-1)!.id)
          : null,
      };
    });
  }

  designations(user: CoreUser, query: DesignationListQuery) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      const cursor = cursorDecode(query.cursor);
      const extensionReady=await this.designationExtensionSchemaReady(client);
      const params=[
        tenantId,query.search||null,query.include_archived,
        query.company_id==="unassigned"?null:query.company_id??null,query.company_id==="unassigned",
        cursor?.[0]??null,cursor?.[1]??null,query.limit+1,
      ];
      const result=extensionReady?await client.query(
        `SELECT ds.id,ds.company_id,ds.name,ds.level,ds.code,ds.grade_id,grade.name AS grade_name,
                ds.band_id,band.name AS band_name,ds.job_family_id,family.name AS job_family_name,
                ds.department_id,department.name AS department_name,ds.reporting_designation_id,
                reporting.name AS reporting_designation_name,ds.is_managerial,ds.is_active,
                ds.archived_at,ds.created_at,ds.updated_at,company.legal_name AS company_name,
                (SELECT count(*)::integer FROM core_employees e
                 WHERE e.tenant_id=ds.tenant_id AND e.designation_id=ds.id) AS employee_count
         FROM core_designations ds
         LEFT JOIN core_grades grade ON grade.tenant_id=ds.tenant_id AND grade.id=ds.grade_id
         LEFT JOIN core_bands band ON band.tenant_id=ds.tenant_id AND band.id=ds.band_id
         LEFT JOIN core_job_families family ON family.tenant_id=ds.tenant_id AND family.id=ds.job_family_id
         LEFT JOIN core_departments department ON department.tenant_id=ds.tenant_id AND department.id=ds.department_id
         LEFT JOIN core_designations reporting ON reporting.tenant_id=ds.tenant_id AND reporting.id=ds.reporting_designation_id
         LEFT JOIN core_legal_entities company ON company.tenant_id=ds.tenant_id AND company.id=ds.company_id
         WHERE ds.tenant_id=$1
           AND ($2::text IS NULL OR ds.name ILIKE '%'||$2||'%' OR ds.level ILIKE '%'||$2||'%' OR ds.code ILIKE '%'||$2||'%')
           AND ($3::boolean OR ds.archived_at IS NULL)
           AND (($4::uuid IS NULL AND NOT $5::boolean) OR ($5::boolean AND ds.company_id IS NULL) OR ds.company_id=$4::uuid)
           AND ($6::timestamptz IS NULL OR (ds.created_at,ds.id)>($6,$7::uuid))
         ORDER BY ds.created_at,ds.id LIMIT $8`,
        params,
      ):await client.query(
        `SELECT ds.id,ds.company_id,ds.name,ds.level,ds.archived_at,ds.created_at,ds.updated_at,
                (SELECT count(*)::integer FROM core_employees e
                 WHERE e.tenant_id=ds.tenant_id AND e.designation_id=ds.id) AS employee_count
         FROM core_designations ds
         WHERE ds.tenant_id=$1
           AND ($2::text IS NULL OR ds.name ILIKE '%'||$2||'%' OR ds.level ILIKE '%'||$2||'%')
           AND ($3::boolean OR ds.archived_at IS NULL)
           AND (($4::uuid IS NULL AND NOT $5::boolean) OR ($5::boolean AND ds.company_id IS NULL) OR ds.company_id=$4::uuid)
           AND ($6::timestamptz IS NULL OR (ds.created_at,ds.id)>($6,$7::uuid))
         ORDER BY ds.created_at,ds.id LIMIT $8`,
        params,
      );
      const rows=result.rows.slice(0,query.limit);
      return {
        items:rows,
        next_cursor:result.rows.length>query.limit?cursorEncode(rows.at(-1)!.created_at,rows.at(-1)!.id):null,
      };
    });
  }

  async createDesignation(user: CoreUser, input: DesignationCreate, ip: string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const created=await this.tenantDb.withTenantTransaction(async(client)=>{
      if(this.hasDesignationExtensionFields(input)){
        await this.assertDesignationExtensionReady(client);
        await this.assertMasterPermission(client,user,"create");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:designation-tree:${input.company_id??"unassigned"}`]);
        await this.validateDesignationReferences(client,tenantId,input.company_id??null,input);
      }
      const result=await client.query(
        this.hasDesignationExtensionFields(input)
          ? `INSERT INTO core_designations(tenant_id,company_id,name,level,code,grade_id,band_id,job_family_id,department_id,reporting_designation_id,is_managerial)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             RETURNING *`
          : `INSERT INTO core_designations(tenant_id,name,level)
             VALUES($1,$2,$3)
             RETURNING *`,
        this.hasDesignationExtensionFields(input)
          ? [tenantId,input.company_id??null,input.name,input.level??null,input.code??null,input.grade_id??null,input.band_id??null,
             input.job_family_id??null,input.department_id??null,input.reporting_designation_id??null,input.is_managerial??null]
          : [tenantId,input.name,input.level??null],
      );
      if(this.hasDesignationExtensionFields(input))
        await this.auditMasterInTransaction(client,user,tenantId,result.rows[0].id,"created",Object.keys(input),null,result.rows[0]);
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.designation.created","designation",created.id,{fields:Object.keys(input)},ip);
    return created;
  }

  async updateDesignation(user: CoreUser, id: string, input: DesignationUpdate, ip: string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const updated=await this.tenantDb.withTenantTransaction(async(client)=>{
      const extended=this.hasDesignationExtensionFields(input);
      if(extended){
        await this.assertDesignationExtensionReady(client);
        await this.assertMasterPermission(client,user,"edit");
        const current=await client.query(`SELECT * FROM core_designations WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenantId,id]);
        if(!current.rowCount)throw new NotFoundException("Designation not found.");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:designation-tree:${current.rows[0].company_id??"unassigned"}`]);
        await this.validateDesignationReferences(client,tenantId,current.rows[0].company_id??null,input,current.rows[0]);
        const result=await client.query(
          `UPDATE core_designations SET
             name=COALESCE($3,name),
             level=CASE WHEN $4::boolean THEN $5::text ELSE level END,
             code=CASE WHEN $6::boolean THEN $7::text ELSE code END,
             grade_id=CASE WHEN $8::boolean THEN $9::uuid ELSE grade_id END,
             band_id=CASE WHEN $10::boolean THEN $11::uuid ELSE band_id END,
             job_family_id=CASE WHEN $12::boolean THEN $13::uuid ELSE job_family_id END,
             department_id=CASE WHEN $14::boolean THEN $15::uuid ELSE department_id END,
             reporting_designation_id=CASE WHEN $16::boolean THEN $17::uuid ELSE reporting_designation_id END,
             is_managerial=CASE WHEN $18::boolean THEN $19::boolean ELSE is_managerial END,
             archived_at=CASE WHEN $20::boolean THEN CASE WHEN $21::boolean THEN COALESCE(archived_at,now()) ELSE NULL END ELSE archived_at END,
             updated_at=now()
           WHERE tenant_id=$1 AND id=$2 RETURNING *`,
          [tenantId,id,input.name??null,Object.hasOwn(input,"level"),input.level??null,
           Object.hasOwn(input,"code"),input.code??null,Object.hasOwn(input,"grade_id"),input.grade_id??null,
           Object.hasOwn(input,"band_id"),input.band_id??null,Object.hasOwn(input,"job_family_id"),input.job_family_id??null,
           Object.hasOwn(input,"department_id"),input.department_id??null,Object.hasOwn(input,"reporting_designation_id"),input.reporting_designation_id??null,
           Object.hasOwn(input,"is_managerial"),input.is_managerial??null,Object.hasOwn(input,"archived"),input.archived??false],
        );
        await this.auditMasterInTransaction(client,user,tenantId,id,"updated",Object.keys(input),current.rows[0],result.rows[0]);
        return result.rows[0];
      }
      const result=await client.query(
        `UPDATE core_designations SET
           name=COALESCE($3,name),
           level=CASE WHEN $4::boolean THEN $5::text ELSE level END,
           archived_at=CASE WHEN $6::boolean THEN CASE WHEN $7::boolean THEN COALESCE(archived_at,now()) ELSE NULL END ELSE archived_at END,
           updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,name,level,archived_at,created_at,updated_at`,
        [tenantId,id,input.name??null,Object.hasOwn(input,"level"),input.level??null,
         Object.hasOwn(input,"archived"),input.archived??false],
      );
      if(!result.rowCount)throw new NotFoundException("Designation not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.designation.updated","designation",id,{fields:Object.keys(input)},ip);
    return updated;
  }

  locations(user: CoreUser, query: MasterListQuery) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const tenantId=this.requireTenant(user);
      const cursor=cursorDecode(query.cursor);
      const result=await client.query(
        `SELECT l.id,l.name,l.city,l.state,l.country_code,l.timezone,l.archived_at,l.created_at,l.updated_at,
                (SELECT count(*)::integer FROM core_employees e
                 WHERE e.tenant_id=l.tenant_id AND e.location_id=l.id) AS employee_count
         FROM core_locations l
         WHERE l.tenant_id=$1
           AND ($2::text IS NULL OR l.name ILIKE '%'||$2||'%' OR l.city ILIKE '%'||$2||'%' OR l.state ILIKE '%'||$2||'%')
           AND ($3::boolean OR l.archived_at IS NULL)
           AND ($4::timestamptz IS NULL OR (l.created_at,l.id)>($4,$5::uuid))
         ORDER BY l.created_at,l.id LIMIT $6`,
        [tenantId,query.search||null,query.include_archived,cursor?.[0]??null,cursor?.[1]??null,query.limit+1],
      );
      const rows=result.rows.slice(0,query.limit);
      return {
        items:rows,
        next_cursor:result.rows.length>query.limit?cursorEncode(rows.at(-1)!.created_at,rows.at(-1)!.id):null,
      };
    });
  }

  async createLocation(user: CoreUser, input: LocationCreate, ip: string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const created=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `INSERT INTO core_locations(tenant_id,name,city,state,country_code,timezone)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,name,city,state,country_code,timezone,archived_at,created_at,updated_at`,
        [tenantId,input.name,input.city??null,input.state??null,input.country_code,input.timezone],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.location.created","location",created.id,{fields:Object.keys(input)},ip);
    return created;
  }

  async updateLocation(user: CoreUser, id: string, input: LocationUpdate, ip: string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const updated=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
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
        [tenantId,id,input.name??null,Object.hasOwn(input,"city"),input.city??null,
         Object.hasOwn(input,"state"),input.state??null,input.country_code??null,input.timezone??null,
         Object.hasOwn(input,"archived"),input.archived??false],
      );
      if(!result.rowCount)throw new NotFoundException("Location not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.location.updated","location",id,{fields:Object.keys(input)},ip);
    return updated;
  }

  async createDepartment(user: CoreUser, input: DepartmentCreate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:department-tree`]);
      const extensionFields=["company_id","department_head_id","business_unit_id","cost_center_id","description","effective_from","effective_to"];
      const usesExtensions=extensionFields.some(field=>Object.hasOwn(input,field));
      if(usesExtensions)await this.requireDepartmentExtensions(client,user,tenantId,input as Record<string,unknown>);
      if (input.parent_id) {
        const parent = await client.query(
          "SELECT 1 FROM core_departments WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
          [tenantId,input.parent_id],
        );
        if (!parent.rowCount) throw new ConflictException("Choose an active parent department.");
      }
      const result = await client.query(
        usesExtensions
          ? `INSERT INTO core_departments(tenant_id,name,code,parent_id,company_id,department_head_id,business_unit_id,cost_center_id,description,effective_from,effective_to)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             RETURNING id,name,code,parent_id,company_id,department_head_id,business_unit_id,cost_center_id,description,effective_from,effective_to,archived_at,created_at,updated_at`
          : `INSERT INTO core_departments(tenant_id,name,code,parent_id)
             VALUES($1,$2,$3,$4) RETURNING id,name,code,parent_id,created_at,updated_at`,
        usesExtensions
          ? [tenantId,input.name,input.code,input.parent_id ?? null,input.company_id??null,input.department_head_id??null,input.business_unit_id??null,input.cost_center_id??null,input.description??null,input.effective_from??null,input.effective_to??null]
          : [tenantId,input.name,input.code,input.parent_id ?? null],
      );
      if(usesExtensions)await this.auditDepartmentExtensions(client,user,result.rows[0].id,undefined,result.rows[0],Object.keys(input));
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.department.created","department",created.id,{fields:Object.keys(input)},ip);
    return created;
  }

  async updateDepartment(user: CoreUser, id: string, input: DepartmentUpdate, ip: string) {
    this.requireManager(user);
    if(Object.hasOwn(input as Record<string,unknown>,"company_id"))
      throw new ConflictException("Department company ownership cannot be changed.");
    const tenantId = this.requireTenant(user);
    const updated = await this.tenantDb.withTenantTransaction(async (client) => {
      const extensionFields=["department_head_id","business_unit_id","cost_center_id","description","effective_from","effective_to"];
      const usesExtensions=extensionFields.some(field=>Object.hasOwn(input,field));
      const hasParent=Object.hasOwn(input,"parent_id");
      if(usesExtensions||hasParent)
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:department-tree`]);
      let beforeExtension:Record<string,unknown>|undefined;
      if(usesExtensions)beforeExtension=await this.requireDepartmentExtensions(client,user,tenantId,input as Record<string,unknown>,id);
      if (hasParent) {
        const previousParent=beforeExtension??(await client.query("SELECT parent_id FROM core_departments WHERE tenant_id=$1 AND id=$2",[tenantId,id])).rows[0];
        if(!previousParent)throw new NotFoundException("Department not found.");
        const parentChanged=(input.parent_id??null)!==(previousParent.parent_id??null);
        if(parentChanged&&input.parent_id) {
          const parent = await client.query(
            "SELECT 1 FROM core_departments WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
            [tenantId,input.parent_id],
          );
          if (!parent.rowCount) throw new ConflictException("Choose an active parent department.");
          const cycle=await client.query(
            `WITH RECURSIVE descendants(id) AS (
               SELECT id FROM core_departments WHERE tenant_id=$1 AND id=$2
               UNION
               SELECT d.id FROM core_departments d JOIN descendants parent ON d.parent_id=parent.id
               WHERE d.tenant_id=$1
             )
             SELECT EXISTS(SELECT 1 FROM descendants WHERE id=$3) AS cycle`,
            [tenantId,id,input.parent_id],
          );
          if(cycle.rows[0]?.cycle)throw new ConflictException("A department cannot report to itself or one of its own teams.");
        }
      }
      if (input.archived === true) {
        const activeChild = await client.query(
          "SELECT EXISTS(SELECT 1 FROM core_departments WHERE tenant_id=$1 AND parent_id=$2 AND archived_at IS NULL) AS used",
          [tenantId,id],
        );
        if (activeChild.rows[0]?.used) {
          throw new ConflictException("Archive this department’s active child departments first.");
        }
      }
      if (input.archived === false) {
        const parent = await client.query(
          `SELECT p.archived_at FROM core_departments d
           LEFT JOIN core_departments p ON p.tenant_id=d.tenant_id AND p.id=d.parent_id
           WHERE d.tenant_id=$1 AND d.id=$2`,
          [tenantId,id],
        );
        if (!parent.rowCount) throw new NotFoundException("Department not found.");
        if (parent.rows[0].archived_at) {
          throw new ConflictException("Restore the parent department before restoring this department.");
        }
      }
      const updateSql=usesExtensions?`UPDATE core_departments SET
           name=COALESCE($3,name),code=COALESCE($4,code),
           parent_id=CASE WHEN $5::boolean THEN $6::uuid ELSE parent_id END,
           department_head_id=CASE WHEN $9::boolean THEN $10::uuid ELSE department_head_id END,
           business_unit_id=CASE WHEN $11::boolean THEN $12::uuid ELSE business_unit_id END,
           cost_center_id=CASE WHEN $13::boolean THEN $14::uuid ELSE cost_center_id END,
           description=CASE WHEN $15::boolean THEN $16::text ELSE description END,
           effective_from=CASE WHEN $17::boolean THEN $18::date ELSE effective_from END,
           effective_to=CASE WHEN $19::boolean THEN $20::date ELSE effective_to END,
           archived_at=CASE WHEN $7::boolean THEN CASE WHEN $8::boolean THEN COALESCE(archived_at,now()) ELSE NULL END ELSE archived_at END,
           updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,name,code,parent_id,company_id,department_head_id,business_unit_id,cost_center_id,description,effective_from,effective_to,archived_at,created_at,updated_at`
        :`UPDATE core_departments SET
           name=COALESCE($3,name),code=COALESCE($4,code),
           parent_id=CASE WHEN $5::boolean THEN $6::uuid ELSE parent_id END,
           archived_at=CASE WHEN $7::boolean THEN CASE WHEN $8::boolean THEN COALESCE(archived_at,now()) ELSE NULL END ELSE archived_at END,
           updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,name,code,parent_id,archived_at,created_at,updated_at`;
      const values:unknown[]=[
        [tenantId,id,input.name ?? null,input.code ?? null,
         Object.hasOwn(input,"parent_id"),input.parent_id ?? null,
         Object.hasOwn(input,"archived"),input.archived ?? false,
         Object.hasOwn(input,"department_head_id"),input.department_head_id??null,
         Object.hasOwn(input,"business_unit_id"),input.business_unit_id??null,
         Object.hasOwn(input,"cost_center_id"),input.cost_center_id??null,
         Object.hasOwn(input,"description"),input.description??null,
         Object.hasOwn(input,"effective_from"),input.effective_from??null,
         Object.hasOwn(input,"effective_to"),input.effective_to??null]
      ][0]!;
      const result = await client.query(updateSql,usesExtensions?values:values.slice(0,8));
      if (!result.rowCount) throw new NotFoundException("Department not found.");
      if(usesExtensions)await this.auditDepartmentExtensions(client,user,id,beforeExtension,result.rows[0],Object.keys(input));
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.department.updated","department",id,{fields:Object.keys(input)},ip);
    return updated;
  }

  async deleteDepartment(user: CoreUser, id: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    await this.tenantDb.withTenantTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:department-tree`]);
      const found = await client.query(
        "SELECT 1 FROM core_departments WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,id],
      );
      if (!found.rowCount) throw new NotFoundException("Department not found.");
      const centerTable=(await client.query("SELECT to_regclass('public.core_cost_centers') IS NOT NULL AS present")).rows[0].present;
      const dependent = await client.query(
        `SELECT EXISTS(SELECT 1 FROM core_employees WHERE tenant_id=$1 AND department_id=$2)
             OR EXISTS(SELECT 1 FROM core_departments WHERE tenant_id=$1 AND parent_id=$2)
             OR ($3::boolean AND EXISTS(SELECT 1 FROM core_cost_centers WHERE tenant_id=$1 AND department_id=$2)) AS used`,
        [tenantId,id,centerTable],
      );
      if (dependent.rows[0].used) throw new ConflictException("Move its employees and child departments before deleting this department.");
      await client.query("DELETE FROM core_departments WHERE tenant_id=$1 AND id=$2",[tenantId,id]);
    });
    await this.audit(user,tenantId,"hrms.department.deleted","department",id,{},ip);
    return { success:true };
  }

  private async requireDepartmentExtensions(client:PoolClient,user:CoreUser,tenantId:string,input:Record<string,unknown>,id?:string){
    const ready=await client.query(`SELECT to_regclass('public.core_cost_centers') IS NOT NULL AS ready`);
    if(!ready.rows[0].ready)throw new ConflictException("Department extensions are awaiting the database migration.");
    const permissions=await client.query(`SELECT action,allowed FROM core_master_action_permissions
      WHERE tenant_id=$1 AND master_key='departments' AND role_code=$2`,[tenantId,user.role]);
    const requiredAction=id?"edit":"create";
    if(!hasExplicitPermission(user,requiredAction==="edit"?"hrms.masters.edit":"hrms.masters.create")&&
      permissions.rows.some(row=>row.action===requiredAction&&row.allowed===false))
      throw new ForbiddenException("You do not have permission to edit these department fields.");
    const current=id?(await client.query("SELECT * FROM core_departments WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[tenantId,id])).rows[0]:undefined;
    if(id&&!current)throw new NotFoundException("Department not found.");
    const companyId=id?current.company_id:input.company_id??null;
    if(id&&Object.hasOwn(input,"company_id"))throw new ConflictException("Department company ownership cannot be changed.");
    if(companyId){
      const company=await client.query(`SELECT 1 FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
        AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
      [tenantId,companyId]);
      if(!company.rowCount)throw new ConflictException("Choose an active company valid on today's date.");
    }
    const validate=async(field:string,table:string,extra:string)=>{
      const value=input[field];if(value==null)return;
      const previous=current?.[field];
      if(previous===value)return;
      const result=await client.query(`SELECT 1 FROM ${table} WHERE tenant_id=$1 AND id=$2
        AND company_id IS NOT DISTINCT FROM $3::uuid AND ${extra} FOR SHARE`,[tenantId,value,companyId]);
      if(!result.rowCount)throw new ConflictException(`Choose an active ${field.replaceAll("_"," ")} in the same company.`);
    };
    await validate("department_head_id","core_employees","status='active'");
    if(companyId){
      await validate("business_unit_id","core_business_units",`status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`);
      await validate("cost_center_id","core_cost_centers",`status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)`);
    }else if(input.business_unit_id||input.cost_center_id)throw new ConflictException("Assign a company before selecting a business unit or cost center.");
    return current;
  }
  private async auditDepartmentExtensions(client:PoolClient,user:CoreUser,id:string,before:Record<string,unknown>|undefined,after:Record<string,unknown>,fields:string[]){
    await client.query(`INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
      VALUES($1,'departments',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
    [user.tenantId,id,user.id,before?"updated":"created",fields.filter(field=>["company_id","department_head_id","business_unit_id","cost_center_id","description","effective_from","effective_to"].includes(field)),
      before?JSON.stringify(before):null,JSON.stringify(after)]);
  }

  employees(user: CoreUser, query: EmployeeListQuery) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      if (query.page !== undefined) {
        const sortColumns = {
          name: "e.full_name",
          department: "d.name",
          role: "e.job_title",
          employment_type: "e.employment_type",
          status: "e.status",
        } as const;
        const sortColumn = sortColumns[query.sort ?? "name"];
        const direction = query.direction === "desc" ? "DESC" : "ASC";
        const filters = [
          tenantId,
          query.status ?? null,
          query.department_id ?? null,
          query.location_id ?? null,
          query.employment_type ?? null,
          query.search || null,
        ];
        const count = await client.query(
          `SELECT count(*)::int AS total
           FROM core_employees e
           WHERE e.tenant_id=$1
             AND ($2::text IS NULL OR e.status=$2)
             AND ($3::uuid IS NULL OR e.department_id=$3)
             AND ($4::uuid IS NULL OR e.location_id=$4)
             AND ($5::text IS NULL OR e.employment_type=$5)
             AND ($6::text IS NULL OR e.full_name ILIKE '%'||$6||'%' OR e.employee_code ILIKE '%'||$6||'%' OR e.work_email ILIKE '%'||$6||'%')`,
          filters,
        );
        const total = Number(count.rows[0]?.total ?? 0);
        const result = await client.query(
          `SELECT e.id,e.company_id,e.employee_code,e.full_name,e.work_email,e.phone,e.employment_type,
                  e.status,e.hire_date,e.job_title,e.department_id,e.designation_id,e.location_id,
                  e.manager_id,e.created_at,e.updated_at,d.name AS department_name,
                  ds.name AS designation_name,l.name AS location_name,m.full_name AS manager_name,
                  company.code AS company_code,company.legal_name AS company_name
           FROM core_employees e
           LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           LEFT JOIN core_designations ds ON ds.tenant_id=e.tenant_id AND ds.id=e.designation_id
           LEFT JOIN core_locations l ON l.tenant_id=e.tenant_id AND l.id=e.location_id
           LEFT JOIN core_employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
           LEFT JOIN core_legal_entities company ON company.tenant_id=e.tenant_id AND company.id=e.company_id
           WHERE e.tenant_id=$1
             AND ($2::text IS NULL OR e.status=$2)
             AND ($3::uuid IS NULL OR e.department_id=$3)
              AND ($4::uuid IS NULL OR e.location_id=$4)
              AND ($5::text IS NULL OR e.employment_type=$5)
              AND ($6::text IS NULL OR e.full_name ILIKE '%'||$6||'%' OR e.employee_code ILIKE '%'||$6||'%' OR e.work_email ILIKE '%'||$6||'%')
           ORDER BY ${sortColumn} ${direction} NULLS LAST,e.id ASC
            LIMIT $7 OFFSET $8`,
          [...filters, query.limit, (query.page - 1) * query.limit],
        );
        return {
          items: result.rows,
          next_cursor: null,
          total,
          page: query.page,
          page_size: query.limit,
          total_pages: Math.ceil(total / query.limit),
        };
      }
      const cursor = cursorDecode(query.cursor);
      const result = await client.query(
        `SELECT e.id,e.company_id,e.employee_code,e.full_name,e.work_email,e.phone,e.employment_type,
                e.status,e.hire_date,e.job_title,e.department_id,e.designation_id,e.location_id,
                e.manager_id,e.created_at,e.updated_at,d.name AS department_name,
                ds.name AS designation_name,l.name AS location_name,m.full_name AS manager_name,
                company.code AS company_code,company.legal_name AS company_name
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN core_designations ds ON ds.tenant_id=e.tenant_id AND ds.id=e.designation_id
         LEFT JOIN core_locations l ON l.tenant_id=e.tenant_id AND l.id=e.location_id
         LEFT JOIN core_employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
         LEFT JOIN core_legal_entities company ON company.tenant_id=e.tenant_id AND company.id=e.company_id
         WHERE e.tenant_id=$1
           AND ($2::text IS NULL OR e.status=$2)
           AND ($3::uuid IS NULL OR e.department_id=$3)
             AND ($4::uuid IS NULL OR e.location_id=$4)
             AND ($5::text IS NULL OR e.employment_type=$5)
             AND ($6::text IS NULL OR e.full_name ILIKE '%'||$6||'%' OR e.employee_code ILIKE '%'||$6||'%' OR e.work_email ILIKE '%'||$6||'%')
             AND ($7::timestamptz IS NULL OR (e.created_at,e.id)>($7,$8::uuid))
           ORDER BY e.created_at,e.id LIMIT $9`,
          [tenantId,query.status ?? null,query.department_id ?? null,query.location_id ?? null,
           query.employment_type ?? null,query.search || null,cursor?.[0] ?? null,cursor?.[1] ?? null,query.limit+1],
      );
      const rows = result.rows.slice(0,query.limit);
      return {
        items: rows,
        next_cursor: result.rows.length > query.limit
          ? cursorEncode(rows.at(-1)!.created_at,rows.at(-1)!.id)
          : null,
      };
    });
  }

  async createEmployee(user: CoreUser, input: EmployeeCreate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    if (this.employeeLoginProvisioning && !input.work_email?.trim()) {
      throw new BadRequestException("Work email is required to create an employee login.");
    }
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      const employeeId = randomUUID();
      const fields = this.employeeColumns(input);
      const entitlement = await this.parentDb.query<{ employee_limit: number | null }>(
        `SELECT CASE WHEN s.status='trial' THEN 20
                     ELSE NULLIF(p.limits->>'employee_limit','')::integer
                 END AS employee_limit
         FROM subscriptions s JOIN plans p ON p.code=s.plan_code
         WHERE s.tenant_id=$1 AND s.status IN ('trial','active','past_due','grace')`,
        [tenantId],
      );
      const employeeLimit = entitlement.rows[0]?.employee_limit;
      if (employeeLimit !== null && employeeLimit !== undefined) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('zefohr_employee_limit'),hashtext($1))
           FROM (SELECT $1::text AS tenant_id) AS lock_scope WHERE tenant_id=$1`,
          [tenantId],
        );
        const employeeCount = await client.query<{ used: number }>(
          "SELECT count(*)::integer AS used FROM core_employees WHERE tenant_id=$1",
          [tenantId],
        );
        const used = Number(employeeCount.rows[0]?.used ?? 0);
        if (used >= employeeLimit) {
          throw new ConflictException({
            code: "EMPLOYEE_LIMIT_REACHED",
            message: "The employee-record limit for this workspace has been reached.",
            used,
            limit: employeeLimit,
          });
        }
      }
      if(fields.employee_category_id&&!await this.employeeCategorySchemaReady(client))
        throw new ConflictException("Employee category assignment is awaiting the approved database migration.");
      if(!fields.employee_category_id)delete fields.employee_category_id;
      if(fields.skill_option_id)fields.skill_option_id=await this.employeeSkill(client,tenantId,fields.skill_option_id);
      else delete fields.skill_option_id;
      if(fields.company_id!=null&&!companyAssignmentRoles.has(user.role)&&
        !hasAnyExplicitPermission(user,["hrms.employees.create","hrms.employees.edit"]))
        throw new ForbiddenException("Only HR administrators can assign an employee to a company.");
      await this.validateEmployeeCompanyScope(client,tenantId,{
        company_id:fields.company_id??null,department_id:fields.department_id??null,
        designation_id:fields.designation_id??null,location_id:fields.location_id??null,
        tax_location_id:fields.tax_location_id??null,manager_id:fields.manager_id??null,
      },["department_id","designation_id","location_id","tax_location_id","manager_id"],true);
      if (input.permanent_same_as_current) {
        Object.assign(fields, this.copyCurrentAddress(fields));
      }
      await this.assertActiveMaster(client,tenantId,"core_departments",fields.department_id,"Department");
      await this.assertActiveMaster(client,tenantId,"core_designations",fields.designation_id,"Designation");
      await this.assertActiveMaster(client,tenantId,"core_locations",fields.location_id,"Location");
      await this.assertActiveMaster(client,tenantId,"core_locations",fields.tax_location_id,"Tax location");
      await this.assertActiveMaster(client,tenantId,"core_employee_categories",fields.employee_category_id,"Employee category");
      if(fields.pay_group_id){
        const payGroup=await client.query("SELECT 1 FROM core_pay_groups WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",[tenantId,fields.pay_group_id]);
        if(!payGroup.rowCount)throw new ConflictException("Choose an active pay group from this workspace.");
      }
      if (input.manager_id) {
        const manager=await client.query(
          "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2 AND status='active'",
          [tenantId,input.manager_id],
        );
        if(!manager.rowCount)throw new ConflictException("Choose an active employee from this workspace as manager.");
      }
      if (input.pan || input.aadhaar) {
        const encrypted = encryptEmployeeIdentifiers(tenantId,employeeId,{
          pan:input.pan ?? null,
          aadhaar:input.aadhaar ?? null,
        });
        Object.assign(fields,{
          government_id_encrypted:encrypted.ciphertext,
          government_id_nonce:encrypted.nonce,
          government_id_tag:encrypted.tag,
          government_id_key_id:encrypted.key_id,
        });
      }
      const columns = Object.keys(fields);
      const values = Object.values(fields);
      const result = await client.query(
        `INSERT INTO core_employees(tenant_id,id,${columns.join(",")})
         VALUES($1,$2,${values.map((_,index)=>`$${index+3}`).join(",")})
         RETURNING id,company_id,employee_code,full_name,work_email,phone,employment_type,status,
                   hire_date,job_title,department_id,designation_id,location_id,manager_id,
                   to_jsonb(core_employees)->>'employee_category_id' AS employee_category_id,
                   to_jsonb(core_employees)->>'skill_option_id' AS skill_option_id,
                   title,middle_name,last_name,company_email,confirmation_date,date_of_birth,gender,marital_status,
                   religion,marriage_date,nationality,country_of_birth,state_of_birth,city_of_birth,blood_group,
                   identification_mark,extra_activity,personal_email,pay_group_id,tax_location_id,
                   current_address,current_city,current_state,current_postal_code,current_country_code,
                   permanent_address,permanent_city,permanent_state,permanent_postal_code,permanent_country_code,
                   permanent_same_as_current,emergency_contact_name,emergency_contact_phone,
                   emergency_contact_relationship,(government_id_encrypted IS NOT NULL) AS government_ids_saved,
                   created_at,updated_at`,
        [tenantId,employeeId,...values],
      );
      const employee = result.rows[0];
      await client.query(
        `INSERT INTO core_employment_history(tenant_id,employee_id,change_type,effective_date,details,created_by)
         VALUES($1,$2,'employee_created',COALESCE($3::date,CURRENT_DATE),$4::jsonb,$5)`,
        [tenantId,employeeId,input.hire_date ?? null,JSON.stringify({employee_code:input.employee_code}),user.id],
      );
      return employee;
    });
    let login: Awaited<ReturnType<EmployeeLoginProvisioningService["createPendingEmployeeLogin"]>> | undefined;
    if (this.employeeLoginProvisioning) {
      try {
        login = await this.employeeLoginProvisioning.createPendingEmployeeLogin(
          { id: user.id, tenantId },
          {
            employee_code: input.employee_code.trim(),
            full_name: input.full_name,
            work_email: input.work_email!.trim(),
          },
          ip,
        );
      } catch (error) {
        try {
          await this.tenantDb.withTenantTransaction(async (client) => {
            await client.query(
              `DELETE FROM core_employment_history
               WHERE tenant_id=$1 AND employee_id=$2 AND change_type='employee_created' AND created_by=$3`,
              [tenantId, created.id, user.id],
            );
            await client.query(
              "DELETE FROM core_employees WHERE tenant_id=$1 AND id=$2",
              [tenantId, created.id],
            );
          });
        } catch {
          throw new ServiceUnavailableException(
            "The employee was saved but the login could not be created. Ask a Super Admin to review it before retrying.",
          );
        }
        throw error;
      }
    }
    await this.audit(user,tenantId,"hrms.employee.created","employee",created.id,{fields:Object.keys(input)},ip);
    return login ? { ...created, login } : created;
  }

  async updateEmployee(user: CoreUser, id: string, input: EmployeeUpdate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    let employeeLoginBefore: { employee_code: string; full_name: string; work_email: string | null } | null = null;
    const updated = await this.tenantDb.withTenantTransaction(async (client) => {
      if (input.manager_id) {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:employee-manager-tree`]);
        if(input.manager_id===id)throw new ConflictException("An employee cannot report to themselves.");
        const cycle=await client.query(
          `WITH RECURSIVE reports(id) AS (
             SELECT id FROM core_employees WHERE tenant_id=$1 AND manager_id=$2
             UNION
             SELECT e.id FROM core_employees e JOIN reports child ON e.manager_id=child.id
             WHERE e.tenant_id=$1
           )
           SELECT EXISTS(SELECT 1 FROM reports WHERE id=$3) AS cycle`,
          [tenantId,id,input.manager_id],
        );
        if(cycle.rows[0]?.cycle)throw new ConflictException("An employee cannot report to one of their own direct or indirect reports.");
      }
      const currentResult = await client.query(
        `SELECT company_id,employee_code,full_name,work_email,phone,employment_type,status,hire_date,job_title,
                 department_id,designation_id,to_jsonb(core_employees)->>'employee_category_id' AS employee_category_id,
                 to_jsonb(core_employees)->>'skill_option_id' AS skill_option_id,location_id,manager_id,title,middle_name,last_name,company_email,
                 confirmation_date,date_of_birth,gender,marital_status,religion,marriage_date,nationality,
                 country_of_birth,state_of_birth,city_of_birth,blood_group,identification_mark,extra_activity,
                 personal_email,pay_group_id,tax_location_id,current_address,current_city,current_state,
                current_postal_code,current_country_code,permanent_address,permanent_city,permanent_state,
                permanent_postal_code,permanent_country_code,permanent_same_as_current,
                emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,
                government_id_encrypted,government_id_nonce,government_id_tag,government_id_key_id
         FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId,id],
      );
      const current = currentResult.rows[0];
      if (!current) throw new NotFoundException("Employee not found.");
      employeeLoginBefore = {
        employee_code: String(current.employee_code ?? ""),
        full_name: String(current.full_name ?? ""),
        work_email: typeof current.work_email === "string" ? current.work_email : null,
      };
      const fields = this.employeeColumns(input);
      if (this.employeeLoginProvisioning && Object.hasOwn(fields, "work_email")) {
        await this.employeeLoginProvisioning.assertWorkEmailAvailable(
          { id: user.id, tenantId },
          employeeLoginBefore.work_email,
          typeof fields.work_email === "string" ? fields.work_email : null,
          employeeLoginBefore.employee_code,
        );
      }
      if(Object.hasOwn(fields,"employee_category_id")){
        if((fields.employee_category_id||current.employee_category_id)&&!await this.employeeCategorySchemaReady(client))
          throw new ConflictException("Employee category assignment is awaiting the approved database migration.");
        if(!fields.employee_category_id&&!current.employee_category_id)delete fields.employee_category_id;
      }
      if(Object.hasOwn(fields,"skill_option_id")){
        if((fields.skill_option_id||null)===(current.skill_option_id??null))delete fields.skill_option_id;
        else fields.skill_option_id=fields.skill_option_id?await this.employeeSkill(client,tenantId,fields.skill_option_id):null;
      }
      if(Object.hasOwn(fields,"company_id")&&fields.company_id!==current.company_id
        &&!companyAssignmentRoles.has(user.role)&&
        !hasAnyExplicitPermission(user,["hrms.employees.create","hrms.employees.edit"]))
        throw new ForbiddenException("Only HR administrators can change an employee's company assignment.");
      if(current.company_id&&Object.hasOwn(fields,"company_id")&&fields.company_id!==current.company_id)
        throw new ConflictException("An employee's company cannot be changed after assignment.");
      const targetCompany=Object.hasOwn(fields,"company_id")?fields.company_id:current.company_id;
      const newlyAssigned=!current.company_id&&Boolean(targetCompany);
      const changedCompanyReferences=["department_id","designation_id","location_id","manager_id"]
        .concat("tax_location_id").filter(field=>newlyAssigned||Object.hasOwn(fields,field));
      await this.validateEmployeeCompanyScope(client,tenantId,{
        company_id:targetCompany??null,
         department_id:Object.hasOwn(fields,"department_id")?fields.department_id:current.department_id,
         designation_id:Object.hasOwn(fields,"designation_id")?fields.designation_id:current.designation_id,
         location_id:Object.hasOwn(fields,"location_id")?fields.location_id:current.location_id,
         tax_location_id:Object.hasOwn(fields,"tax_location_id")?fields.tax_location_id:current.tax_location_id,
        manager_id:Object.hasOwn(fields,"manager_id")?fields.manager_id:current.manager_id,
      },changedCompanyReferences,newlyAssigned);
      const dateValue=(value:unknown)=>value instanceof Date?value.toISOString().slice(0,10):value;
      const joiningDate = dateValue(Object.hasOwn(fields,"hire_date") ? fields.hire_date : current.hire_date);
      const confirmationDate = dateValue(Object.hasOwn(fields,"confirmation_date") ? fields.confirmation_date : current.confirmation_date);
      if (joiningDate && confirmationDate && String(confirmationDate) < String(joiningDate)) {
        throw new ConflictException("Confirmation date cannot be before the joining date.");
      }
      if (input.permanent_same_as_current === true ||
          (current.permanent_same_as_current === true &&
           input.permanent_same_as_current !== false &&
           ["current_address","current_city","current_state","current_postal_code","current_country_code"]
             .some((field)=>Object.hasOwn(fields,field)))) {
        const currentAddress = Object.fromEntries(
          ["current_address","current_city","current_state","current_postal_code","current_country_code"]
            .map((field)=>[field,Object.hasOwn(fields,field)?fields[field]:current[field]??null]),
        );
        Object.assign(fields,{
          permanent_address:currentAddress.current_address,
          permanent_city:currentAddress.current_city,
          permanent_state:currentAddress.current_state,
          permanent_postal_code:currentAddress.current_postal_code,
          permanent_country_code:currentAddress.current_country_code,
          permanent_same_as_current:true,
        });
      }
      if (current.permanent_same_as_current === true && input.permanent_same_as_current !== false &&
          input.permanent_same_as_current !== true &&
          ["permanent_address","permanent_city","permanent_state","permanent_postal_code","permanent_country_code"]
            .some((field)=>Object.hasOwn(input,field)) &&
          !["current_address","current_city","current_state","current_postal_code","current_country_code"]
            .some((field)=>Object.hasOwn(input,field))) {
        Object.assign(fields,this.copyCurrentAddress(current));
      }
      for (const [field,table,label] of [
        ["department_id","core_departments","Department"],
        ["designation_id","core_designations","Designation"],
        ["employee_category_id","core_employee_categories","Employee category"],
        ["location_id","core_locations","Location"],
        ["tax_location_id","core_locations","Tax location"],
      ] as const) {
        if (Object.hasOwn(fields,field) && (fields[field]??null)!==(current[field]??null)) {
          await this.assertActiveMaster(client,tenantId,table,fields[field],label);
        }
      }
      if(Object.hasOwn(fields,"pay_group_id")&&fields.pay_group_id){
        const payGroup=await client.query("SELECT 1 FROM core_pay_groups WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",[tenantId,fields.pay_group_id]);
        if(!payGroup.rowCount)throw new ConflictException("Choose an active pay group from this workspace.");
      }
      if (Object.hasOwn(fields,"manager_id") && fields.manager_id && fields.manager_id!==current.manager_id) {
        const manager=await client.query(
          "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2 AND status='active'",
          [tenantId,fields.manager_id],
        );
        if(!manager.rowCount)throw new ConflictException("Choose an active employee from this workspace as manager.");
      }
      const identifierInput = Object.hasOwn(input,"pan") || Object.hasOwn(input,"aadhaar");
      if (identifierInput) {
        const stored = current.government_id_encrypted
          ? decryptEmployeeIdentifiers(tenantId,id,{
              ciphertext:current.government_id_encrypted,
              nonce:current.government_id_nonce,
              tag:current.government_id_tag,
              key_id:current.government_id_key_id,
            })
          : {pan:null,aadhaar:null};
        const identifiers = {
          pan:Object.hasOwn(input,"pan") ? input.pan ?? null : stored.pan,
          aadhaar:Object.hasOwn(input,"aadhaar") ? input.aadhaar ?? null : stored.aadhaar,
        };
        if (identifiers.pan || identifiers.aadhaar) {
          const encrypted = encryptEmployeeIdentifiers(tenantId,id,identifiers);
          Object.assign(fields,{
            government_id_encrypted:encrypted.ciphertext,
            government_id_nonce:encrypted.nonce,
            government_id_tag:encrypted.tag,
            government_id_key_id:encrypted.key_id,
          });
        } else {
          Object.assign(fields,{
            government_id_encrypted:null,
            government_id_nonce:null,
            government_id_tag:null,
            government_id_key_id:null,
          });
        }
      }
      const columns = Object.keys(fields);
      const values = Object.values(fields);
      const assignments = columns.map((column,index)=>`${column}=$${index+3}`).join(",");
      const changed = columns.filter((column) => {
        const before = current[column] instanceof Date
          ? current[column].toISOString().slice(0,10)
          : current[column] ?? null;
        const after = fields[column] ?? null;
        return before !== after;
      });
      const result = await client.query(
        `UPDATE core_employees SET ${assignments},updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,company_id,employee_code,full_name,work_email,phone,employment_type,status,
                   hire_date,job_title,department_id,designation_id,location_id,manager_id,
                   to_jsonb(core_employees)->>'employee_category_id' AS employee_category_id,
                   to_jsonb(core_employees)->>'skill_option_id' AS skill_option_id,
                   title,middle_name,last_name,company_email,confirmation_date,date_of_birth,gender,marital_status,
                   religion,marriage_date,nationality,country_of_birth,state_of_birth,city_of_birth,blood_group,
                   identification_mark,extra_activity,personal_email,pay_group_id,tax_location_id,
                   current_address,current_city,current_state,current_postal_code,current_country_code,
                   permanent_address,permanent_city,permanent_state,permanent_postal_code,permanent_country_code,
                   permanent_same_as_current,emergency_contact_name,emergency_contact_phone,
                   emergency_contact_relationship,(government_id_encrypted IS NOT NULL) AS government_ids_saved,
                   created_at,updated_at`,
        [tenantId,id,...values],
      );
      if (!result.rowCount) throw new NotFoundException("Employee not found.");
      const historyFields = changed.filter((key)=>[
        "company_id","employee_code","full_name","employment_type","status","hire_date","job_title",
        "department_id","designation_id","employee_category_id","skill_option_id","location_id","tax_location_id","manager_id","confirmation_date",
      ].includes(key));
      if (historyFields.length) {
        const before = Object.fromEntries(historyFields.map((key)=>[key,current[key] ?? null]));
        const after = Object.fromEntries(historyFields.map((key)=>[key,fields[key] ?? null]));
        const changeType = historyFields.includes("status")
          ? "employment_status"
          : historyFields.includes("manager_id")
            ? "manager_changed"
             : historyFields.some((key)=>["department_id","designation_id","employee_category_id","skill_option_id","location_id","tax_location_id","company_id"].includes(key))
              ? "work_assignment"
              : "profile_updated";
        await client.query(
          `INSERT INTO core_employment_history(tenant_id,employee_id,change_type,effective_date,details,created_by)
           VALUES($1,$2,$3,COALESCE($4::date,CURRENT_DATE),$5::jsonb,$6)`,
          [tenantId,id,changeType,input.hire_date ?? null,JSON.stringify({before,after}),user.id],
        );
      }
      return result.rows[0];
    });
    const employeeLoginSnapshot = employeeLoginBefore as {
      employee_code: string;
      full_name: string;
      work_email: string | null;
    } | null;
    const employeeLoginAfter = {
      employee_code: updated.employee_code,
      full_name: updated.full_name,
      work_email: typeof updated.work_email === "string" ? updated.work_email : null,
    };
    if (employeeLoginSnapshot && this.employeeLoginProvisioning) {
      await this.employeeLoginProvisioning.syncEmployeeLoginIdentity(
        { id: user.id, tenantId },
        employeeLoginSnapshot,
        employeeLoginAfter,
      );
    }
    await this.audit(user,tenantId,"hrms.employee.updated","employee",id,{fields:Object.keys(input)},ip);
    return updated;
  }

  async employeeProfile(user: CoreUser, id: string) {
    this.requireDirectory(user);
    const profile = await this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      const employee = await client.query(
        `SELECT e.id,e.company_id,e.employee_code,e.full_name,e.work_email,e.phone,e.employment_type,e.status,
                e.hire_date,e.job_title,e.department_id,e.designation_id,e.location_id,e.manager_id,
                to_jsonb(e)->>'employee_category_id' AS employee_category_id,
                to_jsonb(e)->>'skill_option_id' AS skill_option_id,
                (SELECT o.name FROM core_company_setup_option_masters o
                  WHERE o.id::text=to_jsonb(e)->>'skill_option_id') AS skill_name,
                e.title,e.middle_name,e.last_name,e.company_email,e.confirmation_date,e.date_of_birth,
                e.gender,e.marital_status,e.religion,e.marriage_date,e.nationality,
                e.country_of_birth,e.state_of_birth,e.city_of_birth,e.blood_group,e.identification_mark,
                e.extra_activity,e.personal_email,e.pay_group_id,pg.name AS pay_group_name,
                e.tax_location_id,tl.name AS tax_location_name,
                e.current_address,e.current_city,e.current_state,e.current_postal_code,e.current_country_code,
                e.permanent_address,e.permanent_city,e.permanent_state,e.permanent_postal_code,e.permanent_country_code,
                e.permanent_same_as_current,e.emergency_contact_name,e.emergency_contact_phone,
                e.emergency_contact_relationship,(e.government_id_encrypted IS NOT NULL) AS government_ids_saved,
                e.created_at,e.updated_at,d.name AS department_name,ds.name AS designation_name,
                l.name AS location_name,m.full_name AS manager_name
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN core_designations ds ON ds.tenant_id=e.tenant_id AND ds.id=e.designation_id
         LEFT JOIN core_locations l ON l.tenant_id=e.tenant_id AND l.id=e.location_id
         LEFT JOIN core_pay_groups pg ON pg.tenant_id=e.tenant_id AND pg.id=e.pay_group_id
         LEFT JOIN core_locations tl ON tl.tenant_id=e.tenant_id AND tl.id=e.tax_location_id
         LEFT JOIN core_employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
         WHERE e.tenant_id=$1 AND e.id=$2`,
        [tenantId,id],
      );
      const record = employee.rows[0];
      if (!record) throw new NotFoundException("Employee not found.");
      const history = await client.query(
        `SELECT h.id,h.change_type,h.effective_date,h.details,h.created_at,h.created_by
         FROM core_employment_history h
         WHERE h.tenant_id=$1 AND h.employee_id=$2
         ORDER BY h.effective_date DESC,h.created_at DESC,h.id DESC`,
        [tenantId,id],
      );
      return { employee: record, history: history.rows };
    });
    // Login accounts live in the control-plane database, not tenant databases.
    const authorIds = [...new Set(profile.history.map(row=>row.created_by).filter(Boolean))];
    const authors = authorIds.length ? await this.parentDb.query<{id:string;full_name:string}>(
      "SELECT id,full_name FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
      [this.requireTenant(user),authorIds],
    ) : {rows:[]};
    const authorNames = new Map(authors.rows.map(row=>[row.id,row.full_name]));
    return {...profile,history:profile.history.map(row=>({...row,created_by_name:authorNames.get(row.created_by)??null}))};
  }

  myProfile(user:CoreUser){
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const email=user.email.trim();
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        // The person's own record. Government and bank identifiers are left out on purpose.
        `SELECT e.id,e.employee_code,e.full_name,e.work_email,e.phone,e.employment_type,e.status,
                e.hire_date,e.job_title,d.name AS department_name,ds.name AS designation_name,
                l.name AS location_name,m.full_name AS manager_name,
                COALESCE(NULLIF(c.trade_name,''),c.legal_name) AS company_name,
                e.confirmation_date::text,e.date_of_birth::text,e.gender,e.marital_status,
                e.blood_group,e.nationality,e.personal_email,
                e.current_address,e.current_city,e.current_state,e.current_postal_code,e.current_country_code,
                e.permanent_address,e.permanent_city,e.permanent_state,e.permanent_postal_code,
                e.permanent_country_code,e.permanent_same_as_current,
                e.emergency_contact_name,e.emergency_contact_phone,e.emergency_contact_relationship
         FROM core_employees e
         LEFT JOIN core_legal_entities c ON c.tenant_id=e.tenant_id AND c.id=e.company_id
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN core_designations ds ON ds.tenant_id=e.tenant_id AND ds.id=e.designation_id
         LEFT JOIN core_locations l ON l.tenant_id=e.tenant_id AND l.id=e.location_id
         LEFT JOIN core_employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
         WHERE e.tenant_id=$1 AND lower(e.work_email)=lower($2) AND e.status<>'terminated'
         ORDER BY e.id LIMIT 2`,
        [tenantId,email],
      );
      if(result.rows.length!==1){
        throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
      }
      return {employee:result.rows[0]};
    });
  }

  myLetters(user:CoreUser) {
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const employee=await client.query(
        `SELECT id FROM core_employees
         WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
         ORDER BY id LIMIT 2`,
        [tenantId,user.email!.trim()],
      );
      if(employee.rows.length!==1) {
        throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
      }
      const result=await client.query(
        `SELECT d.id,dt.name AS document_type_name,dt.code AS document_type_code,
                d.file_name,d.media_type,d.byte_size,d.created_at
         FROM core_employee_documents d
         JOIN core_document_types dt
           ON dt.tenant_id=d.tenant_id AND dt.id=d.document_type_id
         WHERE d.tenant_id=$1 AND d.employee_id=$2
           AND dt.code=ANY($3::text[])
         ORDER BY d.created_at DESC,d.id DESC`,
        [tenantId,employee.rows[0].id,["OFFER_LETTER","INCREMENT_LETTER","EXPERIENCE_LETTER"]],
      );
      return {items:result.rows};
    });
  }

  async myLetterContent(user:CoreUser,documentId:string,ip:string) {
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const email=user.email.trim();
    const document=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `SELECT d.id,d.object_key,d.file_name,d.media_type,d.byte_size
         FROM core_employee_documents d
         JOIN core_document_types dt
           ON dt.tenant_id=d.tenant_id AND dt.id=d.document_type_id
         JOIN core_employees e
           ON e.tenant_id=d.tenant_id AND e.id=d.employee_id
         WHERE d.tenant_id=$1 AND lower(e.work_email)=lower($2)
           AND e.status<>'terminated' AND d.id=$3
           AND dt.code=ANY($4::text[])
         ORDER BY e.id LIMIT 2`,
        [tenantId,email,documentId,["OFFER_LETTER","INCREMENT_LETTER","EXPERIENCE_LETTER"]],
      );
      if(result.rows.length!==1)throw new NotFoundException("Employee letter not found.");
      return result.rows[0] as {
        id:string;object_key:string;file_name:string;media_type:string;byte_size:number;
      };
    });
    if(!["application/pdf","image/jpeg","image/png"].includes(document.media_type)) {
      throw new ConflictException("This employee letter has an unsupported file type.");
    }
    const bytes=await this.documentStorage.download(document.object_key);
    if(bytes.length!==Number(document.byte_size)) {
      throw new ConflictException("The stored employee letter failed its integrity check.");
    }
    await this.audit(user,tenantId,"hrms.employee.letter.viewed","employee_document",document.id,
      {media_type:document.media_type},ip);
    return {...document,bytes};
  }

  myDocuments(user:CoreUser) {
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const email=user.email.trim();
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const linked=await client.query(
        `SELECT id FROM core_employees
         WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
         ORDER BY id LIMIT 2`,
        [tenantId,email],
      );
      if(linked.rows.length!==1)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
      const result=await client.query(
        `SELECT d.id,COALESCE(dt.name,'Employee document') AS document_type_name,
                d.file_name,d.media_type,d.byte_size,d.created_at
         FROM core_employee_documents d
         LEFT JOIN core_document_types dt
           ON dt.tenant_id=d.tenant_id AND dt.id=d.document_type_id
         WHERE d.tenant_id=$1 AND d.employee_id=$2
         ORDER BY d.created_at DESC,d.id DESC`,
        [tenantId,linked.rows[0].id],
      );
      return {items:result.rows};
    });
  }

  async myDocumentContent(user:CoreUser,documentId:string,ip:string) {
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const email=user.email.trim();
    const document=await this.tenantDb.withTenantTransaction(async(client)=>{
      const linked=await client.query(
        `SELECT id FROM core_employees
         WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
         ORDER BY id LIMIT 2`,
        [tenantId,email],
      );
      if(linked.rows.length!==1)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
      const result=await client.query(
        `SELECT d.id,d.object_key,d.file_name,d.media_type,d.byte_size
         FROM core_employee_documents d
         WHERE d.tenant_id=$1 AND d.employee_id=$2 AND d.id=$3
         LIMIT 2`,
        [tenantId,linked.rows[0].id,documentId],
      );
      if(result.rows.length!==1)throw new NotFoundException("Employee document not found.");
      return result.rows[0] as {
        id:string;object_key:string;file_name:string;media_type:string;byte_size:number;
      };
    });
    if(!["application/pdf","image/jpeg","image/png"].includes(document.media_type)) {
      throw new ConflictException("This employee document has an unsupported file type.");
    }
    const bytes=await this.documentStorage.download(document.object_key);
    if(bytes.length!==Number(document.byte_size)) {
      throw new ConflictException("The stored employee document failed its integrity check.");
    }
    await this.audit(user,tenantId,"hrms.employee.document.viewed","employee_document",document.id,
      {media_type:document.media_type},ip);
    return {...document,bytes};
  }

  employeeDocuments(user:CoreUser,id:string) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const tenantId=this.requireTenant(user);
      const employee=await client.query(
        "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,id],
      );
      if(!employee.rowCount)throw new NotFoundException("Employee not found.");
      const hasTypes=await client.query("SELECT to_regclass('public.core_document_types') IS NOT NULL AS ready");
      const result=hasTypes.rows[0].ready
        ?await client.query(
          `SELECT d.id,d.document_type_id,dt.name AS document_type_name,
                  d.file_name,d.media_type,d.byte_size,d.created_at
           FROM core_employee_documents d
           LEFT JOIN core_document_types dt
             ON dt.tenant_id=d.tenant_id AND dt.id=d.document_type_id
           WHERE d.tenant_id=$1 AND d.employee_id=$2
           ORDER BY d.created_at DESC,d.id DESC`,
          [tenantId,id],
        )
        :await client.query(
          `SELECT id,NULL::uuid AS document_type_id,NULL::text AS document_type_name,
                  file_name,media_type,byte_size,created_at
           FROM core_employee_documents
           WHERE tenant_id=$1 AND employee_id=$2
           ORDER BY created_at DESC,id DESC`,
          [tenantId,id],
        );
      return {items:result.rows};
    });
  }

  async addEmployeeDocument(
    user:CoreUser,id:string,documentTypeId:string|undefined,upload:EmployeeDocumentUpload,ip:string,
  ) {
    this.requireManager(user);
    if(!documentTypeId||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentTypeId))
      throw new BadRequestException("Choose a document type from the active document types.");
    const tenantId=this.requireTenant(user);
    let objectKey:string|undefined;
    let created:{id:string;document_type_id:string;document_type_name:string;file_name:string;media_type:string;byte_size:number;created_at:Date};
    try {
      created=await this.tenantDb.withTenantTransaction(async(client)=>{
        const schema=await client.query("SELECT to_regclass('public.core_document_types') IS NOT NULL AS ready");
        if(!schema.rows[0].ready)throw new ServiceUnavailableException("The document-type master migration is not active yet.");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${tenantId}:masters:document-types`]);
        const employee=await client.query<{employment_type:string}>(
          "SELECT employment_type FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR SHARE",
          [tenantId,id],
        );
        if(!employee.rows[0])throw new NotFoundException("Employee not found.");
        const type=await client.query<{
          id:string;code:string;name:string;mandatory:boolean;expiry_applicable:boolean;
          applicable_employee_types:string;max_size_mb:number;allowed_formats:string;
        }>(`SELECT id,code,name,mandatory,expiry_applicable,applicable_employee_types,max_size_mb,allowed_formats
            FROM core_document_types
            WHERE tenant_id=$1 AND id=$2 AND status='active'
              AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
              AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)
            FOR SHARE`,[tenantId,documentTypeId]);
        const documentType=type.rows[0];
        if(!documentType)throw new BadRequestException("Choose an active document type valid today.");
        const employeeTypes=documentType.applicable_employee_types.split(/[,\n;]/).map(value=>value.trim().toLowerCase()).filter(Boolean);
        if(employeeTypes.length&&!employeeTypes.includes(employee.rows[0].employment_type))
          throw new BadRequestException("This document type does not apply to this employee type.");
        const allowedFormats=documentType.allowed_formats.split(/[,\n;]/).map(value=>value.trim().toLowerCase()).filter(Boolean);
        if(!allowedFormats.includes(upload.format))
          throw new BadRequestException(`This document type does not allow ${upload.format.toUpperCase()} files.`);
        if(upload.bytes.length>Number(documentType.max_size_mb)*1024*1024)
          throw new BadRequestException(`Choose a document no larger than ${documentType.max_size_mb} MB.`);
        objectKey=`hrms/${tenantId}/employees/${id}/${randomUUID()}`;
        objectKey=await this.documentStorage.upload(objectKey,upload.bytes,upload.mediaType)||objectKey;
        const result=await client.query(
          `INSERT INTO core_employee_documents
             (tenant_id,employee_id,document_type_id,object_key,file_name,media_type,byte_size,uploaded_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id,document_type_id,file_name,media_type,byte_size,created_at`,
          [tenantId,id,documentTypeId,objectKey,upload.fileName,upload.mediaType,upload.bytes.length,user.id],
        );
        if(["OFFER_LETTER","INCREMENT_LETTER","EXPERIENCE_LETTER"].includes(documentType.code)) {
          await createEmployeeNotification(client,{
            tenantId,employeeId:id,eventKey:`employee-letter:${result.rows[0].id}`,
            category:"letter",title:"A new letter is available",
            message:`Your ${documentType.name} is available in My Letters.`,
            href:"/my-letters",
          });
        }
        return {...result.rows[0],document_type_name:documentType.name};
      });
    } catch(error) {
      if(objectKey)await this.documentStorage.remove(objectKey).catch(()=>undefined);
      throw error;
    }
    await this.audit(user,tenantId,"hrms.employee.document.uploaded","employee_document",created.id,
      {employee_id:id,document_type_id:created.document_type_id,media_type:created.media_type,byte_size:created.byte_size},ip);
    return created;
  }

  async deleteEmployeeDocument(user:CoreUser,id:string,documentId:string,ip:string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const removed=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query<{
        id:string;object_key:string;document_type_id:string|null;media_type:string;byte_size:number;
      }>(`SELECT id,object_key,document_type_id,media_type,byte_size
          FROM core_employee_documents
          WHERE tenant_id=$1 AND employee_id=$2 AND id=$3
          FOR UPDATE`,[tenantId,id,documentId]);
      const document=result.rows[0];
      if(!document)throw new NotFoundException("Employee document not found.");
      await this.documentStorage.remove(document.object_key);
      const deleted=await client.query(
        `DELETE FROM core_employee_documents
         WHERE tenant_id=$1 AND employee_id=$2 AND id=$3
         RETURNING id,document_type_id,media_type,byte_size`,
        [tenantId,id,documentId],
      );
      if(!deleted.rowCount)throw new NotFoundException("Employee document not found.");
      return deleted.rows[0] as {id:string;document_type_id:string|null;media_type:string;byte_size:number};
    });
    await this.audit(user,tenantId,"hrms.employee.document.deleted","employee_document",removed.id,
      {employee_id:id,document_type_id:removed.document_type_id,media_type:removed.media_type,byte_size:removed.byte_size},ip);
    return {deleted:true,id:removed.id};
  }

  async employeeDocumentContent(user:CoreUser,id:string,documentId:string,ip:string) {
    this.requireDirectory(user);
    const tenantId=this.requireTenant(user);
    const document=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `SELECT d.id,d.object_key,d.file_name,d.media_type,d.byte_size
         FROM core_employee_documents d
         JOIN core_employees e ON e.tenant_id=d.tenant_id AND e.id=d.employee_id
         WHERE d.tenant_id=$1 AND d.employee_id=$2 AND d.id=$3`,
        [tenantId,id,documentId],
      );
      return result.rows[0] as {
        id:string;object_key:string;file_name:string;media_type:string;byte_size:number;
      }|undefined;
    });
    if(!document)throw new NotFoundException("Employee document not found.");
    if(!["application/pdf","image/jpeg","image/png"].includes(document.media_type)) {
      throw new ConflictException("This employee document has an unsupported file type.");
    }
    const bytes=await this.documentStorage.download(document.object_key);
    if(bytes.length!==Number(document.byte_size)) {
      throw new ConflictException("The stored employee document failed its integrity check.");
    }
    await this.audit(user,tenantId,"hrms.employee.document.viewed","employee_document",document.id,
      {employee_id:id,media_type:document.media_type},ip);
    return {...document,bytes};
  }

  onboardingTasks(user: CoreUser, query: OnboardingTaskList) {
    this.requireManager(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      const result = await client.query(
        `SELECT t.id,t.employee_id,e.employee_code,e.full_name,t.title,t.description,
                t.due_date,t.status,t.completed_at,t.created_at,t.updated_at
         FROM core_onboarding_tasks t
         JOIN core_employees e ON e.tenant_id=t.tenant_id AND e.id=t.employee_id
         WHERE t.tenant_id=$1 AND ($2::uuid IS NULL OR t.employee_id=$2)
         ORDER BY t.due_date NULLS LAST,e.full_name,t.created_at,t.id
         LIMIT 200`,
        [tenantId,query.employee_id??null],
      );
      return {items:result.rows};
    });
  }

  onboardingDashboardSummary(user: CoreUser) {
    this.requireDirectory(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tenantId = this.requireTenant(user);
      const result = await client.query(
        `SELECT
           count(*)::integer AS total_tasks,
           count(*) FILTER (WHERE status='completed')::integer AS completed,
           count(*) FILTER (WHERE status='in_progress')::integer AS in_progress,
           count(*) FILTER (WHERE status='not_started')::integer AS not_started,
           count(*) FILTER (WHERE status<>'completed' AND due_date<CURRENT_DATE)::integer AS overdue
         FROM core_onboarding_tasks
         WHERE tenant_id=$1`,
        [tenantId],
      );
      return result.rows[0] ?? {total_tasks:0,completed:0,in_progress:0,not_started:0,overdue:0};
    });
  }

  async createOnboardingTask(user: CoreUser, input: OnboardingTaskCreate, ip: string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const created=await this.tenantDb.withTenantTransaction(async(client)=>{
      const employee=await client.query(
        "SELECT id FROM core_employees WHERE tenant_id=$1 AND id=$2",
        [tenantId,input.employee_id],
      );
      if(!employee.rowCount)throw new NotFoundException("Employee not found.");
      const result=await client.query(
        `INSERT INTO core_onboarding_tasks
           (tenant_id,employee_id,title,description,due_date,created_by)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,employee_id,title,description,due_date,status,completed_at,created_at,updated_at`,
        [tenantId,input.employee_id,input.title,input.description??null,input.due_date??null,user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.onboarding.task.created","onboarding_task",created.id,
      {employee_id:input.employee_id},ip);
    return created;
  }

  async updateOnboardingTask(user: CoreUser, id: string, input: OnboardingTaskUpdate, ip: string) {
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const updated=await this.tenantDb.withTenantTransaction(async(client)=>{
      const result=await client.query(
        `UPDATE core_onboarding_tasks SET
           title=COALESCE($3,title),
           description=CASE WHEN $4::boolean THEN $5::text ELSE description END,
           due_date=CASE WHEN $6::boolean THEN $7::date ELSE due_date END,
           status=COALESCE($8,status),
           completed_at=CASE WHEN $8::text IS NULL THEN completed_at
             WHEN $8='completed' THEN COALESCE(completed_at,now()) ELSE NULL END,
           updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,title,description,due_date,status,completed_at,created_at,updated_at`,
        [tenantId,id,input.title??null,Object.hasOwn(input,"description"),input.description??null,
         Object.hasOwn(input,"due_date"),input.due_date??null,input.status??null],
      );
      if(!result.rowCount)throw new NotFoundException("Onboarding task not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.onboarding.task.updated","onboarding_task",id,
      {fields:Object.keys(input)},ip);
    return updated;
  }

  offboardingCases(user: CoreUser, query: OffboardingCaseList) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async (client) => {
      const separationReasonReady=await this.separationReasonSchemaReady(client);
      const result = await client.query(
        `SELECT c.id,c.employee_id,${separationReasonReady?"c.separation_reason_id,sr.name AS separation_reason_name,":""}c.last_working_day,c.status,c.completed_at,c.created_at,
                e.employee_code,e.full_name,e.work_email,e.status AS employee_status,
                COALESCE(json_agg(json_build_object(
                  'id',t.id,'title',t.title,'due_date',t.due_date,'status',t.status,
                  'completed_at',t.completed_at,'created_at',t.created_at
                ) ORDER BY t.due_date NULLS LAST,t.created_at,t.id)
                  FILTER (WHERE t.id IS NOT NULL),'[]'::json) AS tasks
         FROM core_offboarding_cases c
         JOIN core_employees e ON e.tenant_id=c.tenant_id AND e.id=c.employee_id
         LEFT JOIN core_offboarding_tasks t
           ON t.tenant_id=c.tenant_id AND t.offboarding_case_id=c.id
         ${separationReasonReady?"LEFT JOIN core_separation_reasons sr ON sr.tenant_id=c.tenant_id AND sr.id=c.separation_reason_id":""}
         WHERE c.tenant_id=$1 AND ($2::text IS NULL OR c.status=$2)
         GROUP BY c.tenant_id,c.id,${separationReasonReady?"sr.name,":""}e.employee_code,e.full_name,e.work_email,e.status
         ORDER BY CASE c.status WHEN 'in_progress' THEN 0 ELSE 1 END,
                  c.last_working_day DESC,c.created_at DESC
         LIMIT 200`,
        [tenantId, query.status ?? null],
      );
      return { items: result.rows };
    });
  }

  async createOffboardingCase(user: CoreUser, input: OffboardingCaseCreate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      const separationReasonReady=input.separation_reason_id?await this.separationReasonSchemaReady(client):false;
      if(input.separation_reason_id&&!separationReasonReady)
        throw new ConflictException("Separation reasons are awaiting the approved database migration.");
      const employee = await client.query<{
        id: string;
        status: string;
        hire_date: string | null;
      }>(
        `SELECT id,status,hire_date FROM core_employees
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, input.employee_id],
      );
      const person = employee.rows[0];
      if (!person || person.status === "terminated") {
        throw new NotFoundException("An active employee was not found.");
      }
      if (person.hire_date && input.last_working_day < person.hire_date) {
        throw new ConflictException("The last working day cannot be before the hire date.");
      }
      if(input.separation_reason_id){
        const reason=await client.query(`SELECT 1 FROM core_separation_reasons
          WHERE tenant_id=$1 AND id=$2 AND status='active'
            AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
            AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
        [tenantId,input.separation_reason_id]);
        if(!reason.rowCount)throw new ConflictException("Choose an active separation reason from this workspace.");
      }
      const existing = await client.query(
        `SELECT id FROM core_offboarding_cases
         WHERE tenant_id=$1 AND employee_id=$2 AND status='in_progress'`,
        [tenantId, input.employee_id],
      );
      if (existing.rowCount) {
        throw new ConflictException("This employee already has an open offboarding case.");
      }
      const result = input.separation_reason_id
        ?await client.query(
          `INSERT INTO core_offboarding_cases
             (tenant_id,employee_id,separation_reason_id,last_working_day,created_by)
           VALUES($1,$2,$3,$4,$5)
           RETURNING id,employee_id,separation_reason_id,last_working_day,status,completed_at,created_at`,
          [tenantId,input.employee_id,input.separation_reason_id,input.last_working_day,user.id],
        )
        :await client.query(
          `INSERT INTO core_offboarding_cases(tenant_id,employee_id,last_working_day,created_by)
           VALUES($1,$2,$3,$4)
           RETURNING id,employee_id,last_working_day,status,completed_at,created_at`,
          [tenantId,input.employee_id,input.last_working_day,user.id],
        );
      const offboardingCase = result.rows[0];
      const tasks = [];
      for (const task of input.tasks) {
        const createdTask = await client.query(
          `INSERT INTO core_offboarding_tasks
             (tenant_id,offboarding_case_id,employee_id,title,due_date,created_by)
           VALUES($1,$2,$3,$4,$5,$6)
           RETURNING id,title,due_date,status,completed_at,created_at`,
          [tenantId, offboardingCase.id, input.employee_id, task.title, task.due_date ?? null, user.id],
        );
        tasks.push(createdTask.rows[0]);
      }
      return { ...offboardingCase, tasks };
    });
    await this.audit(user, tenantId, "hrms.offboarding.case.created", "offboarding_case", created.id,
      { employee_id: input.employee_id, last_working_day: input.last_working_day, task_count: input.tasks.length }, ip);
    return created;
  }

  async addOffboardingTask(user: CoreUser, caseId: string, input: OffboardingTaskCreate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      const offboardingCase = await client.query<{ employee_id: string; status: string }>(
        `SELECT employee_id,status FROM core_offboarding_cases
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, caseId],
      );
      if (!offboardingCase.rowCount) throw new NotFoundException("Offboarding case not found.");
      if (offboardingCase.rows[0].status !== "in_progress") {
        throw new ConflictException("Only an open offboarding case can be changed.");
      }
      const result = await client.query(
        `INSERT INTO core_offboarding_tasks
           (tenant_id,offboarding_case_id,employee_id,title,due_date,created_by)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,title,due_date,status,completed_at,created_at`,
        [tenantId, caseId, offboardingCase.rows[0].employee_id, input.title, input.due_date ?? null, user.id],
      );
      return result.rows[0];
    });
    await this.audit(user, tenantId, "hrms.offboarding.task.created", "offboarding_task", created.id,
      { offboarding_case_id: caseId }, ip);
    return created;
  }

  async updateOffboardingTask(
    user: CoreUser,
    caseId: string,
    taskId: string,
    input: OffboardingTaskUpdate,
    ip: string,
  ) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const updated = await this.tenantDb.withTenantTransaction(async (client) => {
      const offboardingCase = await client.query<{ status: string }>(
        `SELECT status FROM core_offboarding_cases
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, caseId],
      );
      if (!offboardingCase.rowCount) throw new NotFoundException("Offboarding case not found.");
      if (offboardingCase.rows[0].status !== "in_progress") {
        throw new ConflictException("Only an open offboarding case can be changed.");
      }
      const result = await client.query(
        `UPDATE core_offboarding_tasks SET status=$4,
           completed_at=CASE WHEN $4='completed' THEN COALESCE(completed_at,now()) ELSE NULL END,
           updated_at=now()
         WHERE tenant_id=$1 AND offboarding_case_id=$2 AND id=$3
         RETURNING id,title,status,completed_at,updated_at`,
        [tenantId, caseId, taskId, input.status],
      );
      if (!result.rowCount) {
        throw new NotFoundException("Offboarding checklist item not found.");
      }
      return result.rows[0];
    });
    await this.audit(user, tenantId, "hrms.offboarding.task.updated", "offboarding_task", taskId,
      { offboarding_case_id: caseId, status: input.status }, ip);
    return updated;
  }

  async completeOffboardingCase(user: CoreUser, caseId: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const completed = await this.tenantDb.withTenantTransaction(async (client) => {
      const result = await client.query<{
        employee_id: string;
        last_working_day: string;
        status: string;
        employee_status: string;
      }>(
        `SELECT c.employee_id,c.last_working_day,c.status,e.status AS employee_status
         FROM core_offboarding_cases c
         JOIN core_employees e ON e.tenant_id=c.tenant_id AND e.id=c.employee_id
         WHERE c.tenant_id=$1 AND c.id=$2
         FOR UPDATE OF c,e`,
        [tenantId, caseId],
      );
      const current = result.rows[0];
      if (!current) throw new NotFoundException("Offboarding case not found.");
      if (current.status !== "in_progress") {
        throw new ConflictException("Only an open offboarding case can be completed.");
      }
      if (current.employee_status === "terminated") {
        throw new ConflictException("This employee is already terminated.");
      }
      const effectiveDate = await client.query<{ effective: boolean }>(
        "SELECT $1::date <= (now() AT TIME ZONE 'Asia/Kolkata')::date AS effective",
        [current.last_working_day],
      );
      if (!effectiveDate.rows[0]?.effective) {
        throw new ConflictException("Complete offboarding on or after the last working day.");
      }
      const checklist = await client.query<{ total: number; incomplete: number }>(
        `SELECT count(*)::integer AS total,
                count(*) FILTER (WHERE status<>'completed')::integer AS incomplete
         FROM core_offboarding_tasks
         WHERE tenant_id=$1 AND offboarding_case_id=$2`,
        [tenantId, caseId],
      );
      if (!checklist.rows[0]?.total) {
        throw new ConflictException("Add at least one checklist item before completing offboarding.");
      }
      if (checklist.rows[0].incomplete) {
        throw new ConflictException("Complete every checklist item before closing offboarding.");
      }
      await client.query(
        `UPDATE core_employees SET status='terminated',updated_at=now()
         WHERE tenant_id=$1 AND id=$2`,
        [tenantId, current.employee_id],
      );
      await client.query(
        `INSERT INTO core_employment_history
           (tenant_id,employee_id,change_type,effective_date,details,created_by)
         VALUES($1,$2,'status_change',$3,$4::jsonb,$5)`,
        [tenantId, current.employee_id, current.last_working_day,
          JSON.stringify({ status: { before: current.employee_status, after: "terminated" }, offboarding_case_id: caseId }),
          user.id],
      );
      const updated = await client.query(
        `UPDATE core_offboarding_cases SET status='completed',completed_at=now(),updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,last_working_day,status,completed_at,updated_at`,
        [tenantId, caseId],
      );
      return updated.rows[0];
    });
    await this.audit(user, tenantId, "hrms.offboarding.case.completed", "offboarding_case", caseId,
      { employee_id: completed.employee_id, last_working_day: completed.last_working_day }, ip);
    return completed;
  }

  async cancelOffboardingCase(user: CoreUser, caseId: string, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const cancelled = await this.tenantDb.withTenantTransaction(async (client) => {
      const current = await client.query<{ status: string }>(
        `SELECT status FROM core_offboarding_cases
         WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, caseId],
      );
      if (!current.rowCount) throw new NotFoundException("Offboarding case not found.");
      if (current.rows[0].status !== "in_progress") {
        throw new ConflictException("Only an open offboarding case can be cancelled.");
      }
      const result = await client.query(
        `UPDATE core_offboarding_cases SET status='cancelled',updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,employee_id,last_working_day,status,updated_at`,
        [tenantId, caseId],
      );
      return result.rows[0];
    });
    await this.audit(user, tenantId, "hrms.offboarding.case.cancelled", "offboarding_case", caseId,
      { employee_id: cancelled.employee_id }, ip);
    return cancelled;
  }

  myOnboardingTasks(user: CoreUser) {
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const employee=await this.findOwnEmployee(client,tenantId,user);
      const result=await client.query(
        `SELECT id,title,description,due_date,status,completed_at,created_at,updated_at
         FROM core_onboarding_tasks
         WHERE tenant_id=$1 AND employee_id=$2
         ORDER BY due_date NULLS LAST,created_at,id
         LIMIT 200`,
        [tenantId,employee.id],
      );
      return {employee:{full_name:employee.full_name},items:result.rows};
    });
  }

  async updateMyOnboardingTask(user: CoreUser, id: string, input: OnboardingTaskStatus, ip: string) {
    this.requireEmployee(user);
    const tenantId=this.requireTenant(user);
    const updated=await this.tenantDb.withTenantTransaction(async(client)=>{
      const employee=await this.findOwnEmployee(client,tenantId,user);
      const result=await client.query(
        `UPDATE core_onboarding_tasks SET status=$4,
           completed_at=CASE WHEN $4='completed' THEN COALESCE(completed_at,now()) ELSE NULL END,
           updated_at=now()
         WHERE tenant_id=$1 AND employee_id=$2 AND id=$3
         RETURNING id,title,status,completed_at,updated_at`,
        [tenantId,employee.id,id,input.status],
      );
      if(!result.rowCount)throw new NotFoundException("Onboarding task not found.");
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.onboarding.task.progress_updated","onboarding_task",id,
      {status:input.status},ip);
    return updated;
  }

  private async findOwnEmployee(client: PoolClient, tenantId: string, user: CoreUser) {
    if(!user.email)throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    const result=await client.query(
      `SELECT id,full_name FROM core_employees
       WHERE tenant_id=$1 AND lower(work_email)=lower($2) AND status<>'terminated'
       ORDER BY id LIMIT 2`,
      [tenantId,user.email.trim()],
    );
    if(result.rows.length!==1) {
      throw new ForbiddenException("Your employee profile is not linked to this login. Contact HR.");
    }
    return result.rows[0] as {id:string;full_name:string};
  }

  async addEmployeeHistory(user: CoreUser, id: string, input: EmployeeHistoryCreate, ip: string) {
    this.requireManager(user);
    const tenantId = this.requireTenant(user);
    const created = await this.tenantDb.withTenantTransaction(async (client) => {
      const employee = await client.query(
        "SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
        [tenantId,id],
      );
      if (!employee.rowCount) throw new NotFoundException("Employee not found.");
      const result = await client.query(
        `INSERT INTO core_employment_history(tenant_id,employee_id,change_type,effective_date,details,created_by)
         VALUES($1,$2,$3,$4,$5::jsonb,$6)
         RETURNING id,change_type,effective_date,details,created_at,created_by`,
        [tenantId,id,input.change_type,input.effective_date,JSON.stringify({note:input.details}),user.id],
      );
      return result.rows[0];
    });
    await this.audit(user,tenantId,"hrms.employee.history.created","employment_history",created.id,
      {employee_id:id,change_type:input.change_type,effective_date:input.effective_date},ip);
    return created;
  }

  private employeeColumns(input: EmployeeCreate | EmployeeUpdate) {
    const allowed = [
      "company_id","employee_code","full_name","work_email","phone","employment_type","status",
      "hire_date","job_title","department_id","designation_id","employee_category_id","skill_option_id","location_id","manager_id",
      "title","middle_name","last_name","company_email","confirmation_date","date_of_birth","gender",
      "marital_status","religion","marriage_date","nationality","country_of_birth","state_of_birth",
      "city_of_birth","blood_group","identification_mark","extra_activity","pay_group_id","tax_location_id",
      "personal_email",
      "current_address","current_city","current_state","current_postal_code","current_country_code",
      "permanent_address","permanent_city","permanent_state","permanent_postal_code","permanent_country_code",
      "permanent_same_as_current","emergency_contact_name","emergency_contact_phone",
      "emergency_contact_relationship",
    ] as const;
    return Object.fromEntries(
      allowed.filter((key)=>Object.hasOwn(input,key)).map((key)=>[key,input[key]]),
    );
  }

  private async validateEmployeeCompanyScope(
    client:PoolClient,
    tenantId:string,
    fields:Record<string,unknown>,
    validateReferences:string[],
    validateCompany:boolean,
  ) {
    const companyId=fields.company_id;
    if(companyId==null)return;
    if(typeof companyId!=="string")throw new ConflictException("Choose a valid company.");
    if(validateCompany){
      const company=await client.query(
        `SELECT 1 FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
         AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
         AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
        [tenantId,companyId],
      );
      if(!company.rowCount)throw new ConflictException("Choose an active company valid today.");
    }
    for(const [field,table,label] of [
      ["department_id","core_departments","department"],
      ["designation_id","core_designations","designation"],
      ["location_id","core_locations","location"],
      ["tax_location_id","core_locations","tax location"],
    ] as const){
      const value=fields[field];
      if(!validateReferences.includes(field)||value==null)continue;
      const reference=await client.query(
        `SELECT 1 FROM ${table} WHERE tenant_id=$1 AND id=$2 AND company_id=$3 FOR SHARE`,
        [tenantId,value,companyId],
      );
      if(!reference.rowCount)throw new ConflictException(`Choose a ${label} assigned to the employee's company.`);
    }
    const managerId=fields.manager_id;
    if(validateReferences.includes("manager_id")&&managerId!=null){
      const manager=await client.query(
        `SELECT 1 FROM core_employees WHERE tenant_id=$1 AND id=$2 AND company_id=$3 AND status='active' FOR SHARE`,
        [tenantId,managerId,companyId],
      );
      if(!manager.rowCount)throw new ConflictException("Choose an active reporting manager in the employee's company.");
    }
  }

  private copyCurrentAddress(fields:Record<string,unknown>) {
    return {
      permanent_address:fields.current_address??null,
      permanent_city:fields.current_city??null,
      permanent_state:fields.current_state??null,
      permanent_postal_code:fields.current_postal_code??null,
      permanent_country_code:fields.current_country_code??null,
      permanent_same_as_current:true,
    };
  }

  private hasDesignationExtensionFields(input:DesignationCreate|DesignationUpdate) {
    return ["company_id","code","grade_id","band_id","job_family_id","department_id","reporting_designation_id","is_managerial"]
      .some((key)=>Object.hasOwn(input,key));
  }

  private async designationExtensionSchemaReady(client:PoolClient) {
    const result=await client.query<{ready:boolean}>(
      `SELECT (SELECT count(*)=8 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='core_designations'
         AND column_name=ANY(ARRAY['code','grade_id','band_id','job_family_id','department_id','reporting_designation_id','is_managerial','is_active'])) AS ready`,
    );
    return result.rows[0]?.ready===true;
  }

  private async assertDesignationExtensionReady(client:PoolClient) {
    if(!await this.designationExtensionSchemaReady(client))
      throw new ConflictException("Structured designation fields require the approved designation migration.");
  }

  private async assertMasterPermission(client:PoolClient,user:CoreUser,action:"create"|"edit") {
    if(hasExplicitPermission(user,action==="create"?"hrms.masters.create":"hrms.masters.edit"))return;
    const result=await client.query(
      `SELECT allowed FROM core_master_action_permissions
       WHERE tenant_id=$1 AND role_code=$2 AND master_key='designations' AND action=$3`,
      [user.tenantId,user.role,action],
    );
    if(result.rows[0]?.allowed===false)throw new ForbiddenException(`You do not have permission to ${action} designations.`);
  }

  private async validateDesignationReferences(
    client:PoolClient,tenantId:string,companyId:string|null,input:DesignationCreate|DesignationUpdate,
    current?:Record<string,unknown>,
  ) {
    const referenceFields=[
      ["grade_id","core_grades","status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)","grade"],
      ["band_id","core_bands","status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)","band"],
      ["job_family_id","core_job_families","status='active' AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)","job family"],
      ["department_id","core_departments","archived_at IS NULL AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)","department"],
      ["reporting_designation_id","core_designations","archived_at IS NULL","reporting designation"],
    ] as const;
    const changed=(key:string)=>!current||(Object.hasOwn(input,key)&&input[key as keyof typeof input]!==current[key]);
    const finalValue=(key:string)=>Object.hasOwn(input,key)?input[key as keyof typeof input]:current?.[key];
    const codeValue=finalValue("code");
    const managerialValue=finalValue("is_managerial");
    const referenceValues=referenceFields.map(([key])=>finalValue(key));
    const hasStructuredData=Boolean(codeValue)||(managerialValue!==null&&managerialValue!==undefined)
      ||referenceValues.some(value=>value!==null&&value!==undefined);
    if(hasStructuredData&&!companyId)
      throw new ConflictException("Choose a company before adding designation codes or company-scoped relationships.");

    const scopeChanged=!current||["code","grade_id","band_id","job_family_id","department_id","reporting_designation_id","is_managerial"]
      .some(key=>changed(key));
    if(companyId&&scopeChanged){
      const company=await client.query(
        `SELECT 1 FROM core_legal_entities WHERE tenant_id=$1 AND id=$2 AND status='active'
         AND (effective_from IS NULL OR effective_from<=CURRENT_DATE)
         AND (effective_to IS NULL OR effective_to>=CURRENT_DATE) FOR SHARE`,
        [tenantId,companyId],
      );
      if(!company.rowCount)throw new ConflictException("Choose an active company that is valid today.");
    }

    for(const [key,table,valid,label] of referenceFields){
      const value=finalValue(key);
      if(value===null||value===undefined||value==="")continue;
      if(typeof value!=="string")throw new ConflictException(`Choose a valid ${label}.`);
      if(!changed(key))continue; // Existing archived links remain usable; new assignments must be active.
      const result=await client.query(
        `SELECT 1 FROM ${table} WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND ${valid} FOR SHARE`,
        [tenantId,companyId,value],
      );
      if(!result.rowCount)throw new ConflictException(`Choose an active ${label} in the same company.`);
    }

    const reportingId=finalValue("reporting_designation_id");
    if(typeof reportingId==="string"&&changed("reporting_designation_id")&&current?.id){
      const cycle=await client.query(
        `WITH RECURSIVE reporting_chain(id) AS (
           SELECT $3::uuid
           UNION
           SELECT d.reporting_designation_id
           FROM core_designations d JOIN reporting_chain chain ON chain.id=d.id
           WHERE d.tenant_id=$1 AND d.company_id IS NOT DISTINCT FROM $4::uuid
             AND d.reporting_designation_id IS NOT NULL
         ) SELECT EXISTS(SELECT 1 FROM reporting_chain WHERE id=$2::uuid) AS cycle`,
        [tenantId,String(current.id),reportingId,companyId],
      );
      if(cycle.rows[0]?.cycle)throw new ConflictException("Designation reporting relationships cannot contain a cycle.");
    }
  }

  private async auditMasterInTransaction(
    client:PoolClient,user:CoreUser,tenantId:string,recordId:string,action:"created"|"updated",
    fields:string[],before:Record<string,unknown>|null,after:Record<string,unknown>,
  ) {
    await client.query(
      `INSERT INTO core_master_audit(tenant_id,master_key,record_id,actor_user_id,action,changed_fields,before_value,after_value)
       VALUES($1,'designations',$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [tenantId,recordId,user.id,action,fields,before?JSON.stringify(before):null,JSON.stringify(after)],
    );
  }

  private async assertActiveMaster(
    client: PoolClient,
    tenantId: string,
    table: "core_departments" | "core_designations" | "core_locations" | "core_employee_categories",
    id: unknown,
    label: string,
  ) {
    if (id === null || id === undefined || id === "") return;
    if (typeof id !== "string") throw new ConflictException(`The selected ${label.toLowerCase()} is invalid.`);
    const condition=table==="core_employee_categories"?"status='active'":"archived_at IS NULL";
    const found=await client.query(
      `SELECT 1 FROM ${table} WHERE tenant_id=$1 AND id=$2 AND ${condition}`,
      [tenantId,id],
    );
    if(!found.rowCount)throw new ConflictException(`Choose an active ${label.toLowerCase()} from this workspace.`);
  }

  /** Everyone still employed, with the skill that decides their minimum wage. */
  employeeSkills(user:CoreUser){
    this.requireDirectory(user);
    const tenantId=this.requireTenant(user);
    return this.tenantDb.withTenantTransaction(async(client)=>{
      const employees=await client.query(
        `SELECT e.id,e.employee_code,e.full_name,e.status,d.name AS department_name,
                COALESCE(ds.name,e.job_title) AS role_name,l.name AS location_name,
                to_jsonb(e)->>'skill_option_id' AS skill_option_id
         FROM core_employees e
         LEFT JOIN core_departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
         LEFT JOIN core_designations ds ON ds.tenant_id=e.tenant_id AND ds.id=e.designation_id
         LEFT JOIN core_locations l ON l.tenant_id=e.tenant_id AND l.id=e.location_id
         WHERE e.tenant_id=$1 AND e.status<>'terminated'
         ORDER BY e.full_name,e.id`,
        [tenantId],
      );
      const skills=await client.query(
        `SELECT id,name FROM core_company_setup_option_masters
         WHERE master_key='company-setup:minimum-wages:skill' AND is_active=true AND (tenant_id IS NULL OR tenant_id=$1)
         ORDER BY sort_order,name`,
        [tenantId],
      );
      return {ready:await this.employeeSkillReady(client),items:employees.rows,skills:skills.rows};
    });
  }

  /** Saves all the choices together, or none of them. Unchanged employees are left alone. */
  async updateEmployeeSkills(user:CoreUser,input:EmployeeSkillsUpdate,ip:string){
    this.requireManager(user);
    const tenantId=this.requireTenant(user);
    const changed=await this.tenantDb.withTenantTransaction(async(client)=>{
      const skills=new Map<string,string>();
      for(const id of new Set(input.items.flatMap((item)=>item.skill_option_id??[])))
        skills.set(id,await this.employeeSkill(client,tenantId,id));
      if(!skills.size)await this.assertEmployeeSkillReady(client);
      const found=await client.query<{id:string;skill_option_id:string|null}>(
        `SELECT id,skill_option_id FROM core_employees
         WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND status<>'terminated' ORDER BY id FOR UPDATE`,
        [tenantId,input.items.map((item)=>item.id)],
      );
      const current=new Map(found.rows.map((row)=>[row.id,row.skill_option_id]));
      if(input.items.some((item)=>!current.has(item.id)))
        throw new ConflictException("Some of these employees are no longer available. Reload the page and try again.");
      const changes=input.items.map((item)=>({id:item.id,before:current.get(item.id)??null,after:item.skill_option_id?skills.get(item.skill_option_id)!:null}))
        .filter((item)=>item.before!==item.after);
      if(changes.length){
        const ids=changes.map((item)=>item.id),before=changes.map((item)=>item.before),after=changes.map((item)=>item.after);
        const saved=await client.query(
          `UPDATE core_employees e SET skill_option_id=x.skill,updated_at=now()
           FROM unnest($2::uuid[],$3::uuid[]) AS x(id,skill) WHERE e.tenant_id=$1 AND e.id=x.id`,
          [tenantId,ids,after],
        );
        if(saved.rowCount!==changes.length)throw new ConflictException("Some employees could not be changed. Reload the page and try again.");
        await client.query(
          `INSERT INTO core_employment_history(tenant_id,employee_id,change_type,effective_date,details,created_by)
           SELECT $1,x.id,'work_assignment',CURRENT_DATE,jsonb_build_object(
             'before',jsonb_build_object('skill_option_id',x.old_skill),'after',jsonb_build_object('skill_option_id',x.new_skill)),$5
           FROM unnest($2::uuid[],$3::uuid[],$4::uuid[]) AS x(id,old_skill,new_skill)`,
          [tenantId,ids,before,after,user.id],
        );
      }
      return changes.map((item)=>item.id);
    });
    for(const id of changed)await this.audit(user,tenantId,"hrms.employee.updated","employee",id,{fields:["skill_option_id"]},ip);
    return {updated:changed.length};
  }

  private async employeeSkillReady(client:PoolClient){
    const ready=await client.query(`SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='core_employees' AND column_name='skill_option_id') AS ready`);
    return ready.rows[0]?.ready===true;
  }

  private async assertEmployeeSkillReady(client:PoolClient){
    if(!await this.employeeSkillReady(client))throw new ConflictException("Skill category needs the workspace database update 056 before it can be saved.");
  }

  /** Resolves a skill given by ID, code or name to an active skill of this workspace. */
  private async employeeSkill(client:PoolClient,tenantId:string,value:unknown){
    await this.assertEmployeeSkillReady(client);
    const found=await client.query<{id:string}>(
      `SELECT id FROM core_company_setup_option_masters
       WHERE master_key='company-setup:minimum-wages:skill' AND is_active=true AND (tenant_id IS NULL OR tenant_id=$1)
         AND (id::text=$2 OR lower(code)=lower($2) OR lower(name)=lower($2))
       ORDER BY tenant_id NULLS LAST LIMIT 1`,
      [tenantId,String(value).trim()],
    );
    if(!found.rows[0])throw new ConflictException("Choose an active skill category, such as Unskilled or Skilled.");
    return found.rows[0].id;
  }

  private async employeeCategorySchemaReady(client:PoolClient){
    const result=await client.query(`SELECT to_regclass('public.core_employee_categories') IS NOT NULL
      AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='core_employees' AND column_name='employee_category_id') AS ready`);
    return result.rows[0]?.ready===true;
  }

  private async separationReasonSchemaReady(client:PoolClient){
    const result=await client.query(`SELECT to_regclass('public.core_separation_reasons') IS NOT NULL
      AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='core_offboarding_cases' AND column_name='separation_reason_id') AS ready`);
    return result.rows[0]?.ready===true;
  }

  private async audit(
    user:CoreUser,tenantId:string,action:string,entity:string,entityId:string,
    afterValue:Record<string,unknown>,ip:string,
  ) {
    await this.parentDb.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,after_value,ip_address)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,NULLIF($7,'')::inet)`,
      [user.id,tenantId,action,entity,entityId,JSON.stringify(afterValue),ip],
    );
  }

  private requireTenant(user:CoreUser) {
    if (!user.tenantId) throw new ForbiddenException("A workspace owner account is required.");
    return user.tenantId;
  }

  private requireDirectory(user:CoreUser) {
    this.requireTenant(user);
    if (!directoryRoles.has(user.role) && !hasAnyExplicitPermission(user, [
      "hrms.employees.view", "hrms.employee_details.view", "hrms.documents.view",
      "hrms.onboarding.view", "hrms.offboarding.view", "hrms.masters.view",
      "hrms.payroll.view",
    ])) throw new ForbiddenException("You do not have access to the HR directory.");
  }

  private requireManager(user:CoreUser) {
    this.requireTenant(user);
    if (!managementRoles.has(user.role) && !hasAnyExplicitPermission(user, [
      "hrms.employees.create", "hrms.employees.edit", "hrms.employees.deactivate",
      "hrms.employee_details.edit", "hrms.documents.upload", "hrms.documents.delete",
      "hrms.onboarding.manage", "hrms.offboarding.manage", "hrms.masters.create",
      "hrms.masters.edit", "hrms.masters.deactivate", "hrms.masters.import",
      "hrms.attendance.manage", "hrms.leave.manage",
    ])) throw new ForbiddenException("Only authorized workspace members can change HR records.");
  }

  private requireEmployee(user:CoreUser) {
    this.requireTenant(user);
    if(user.role!=="employee" && !hasOwnRecordPermission(user, [
      "hrms.employee_details.view", "hrms.attendance.view", "hrms.leave.request",
      "hrms.onboarding.view", "hrms.payroll.self_view",
    ])) throw new ForbiddenException("Employee self-service is not available for this account.");
  }
}
