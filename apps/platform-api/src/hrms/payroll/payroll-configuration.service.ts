import {
  ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException,
} from "@nestjs/common";
import { TenantDbService } from "../../database/tenant-db.service.js";
import { PlatformDatabase } from "../../database/platform-database.js";
import type { CoreUser } from "../core/core.service.js";
import { hasExplicitPermission } from "../../security/user-permissions.js";
import type {
  PayrollConfigurationMasterInput, PayrollConfigurationType, PayrollPeriodInput,
} from "./payroll-configuration.schema.js";

type TenantClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number }>;
};
type AuditAction = "created" | "updated";
const payrollRoles = new Set(["owner", "admin", "hr_admin", "payroll_admin"]);
const masterKey = "payroll-configuration";
const masterColumns = [
  "master_type", "code", "name", "description", "state_code", "regime", "effective_from", "effective_to", "status",
  "wage_ceiling", "employee_rate", "employer_rate", "epf_rate", "eps_rate", "standard_deduction",
  "minimum_service_years", "calculation_months_divisor", "maximum_amount", "eligibility_wage_ceiling",
  "minimum_bonus_rate", "maximum_bonus_rate", "annual_limit", "requires_bank", "contribution_months",
] as const;
// Added by tenant migration 055. Other payroll masters keep working until it is applied.
const levyColumns = [
  "employee_amount", "employer_amount", "employee_maximum", "employer_maximum", "wage_period", "special_month", "locality",
] as const;
// Dates are read as text: a JavaScript date would move them to the previous day in India's time zone.
const periodDates = "period_start::text,period_end::text,cutoff_date::text";
const masterRow = "m.*,m.effective_from::text AS effective_from,m.effective_to::text AS effective_to";
const slabObject = `jsonb_build_object(
             'id',s.id,'display_order',s.display_order,'range_from',s.range_from,
             'range_to',s.range_to,'fixed_amount',s.fixed_amount,'rate_percent',s.rate_percent,
             'gender',to_jsonb(s)->'gender','special_amount',to_jsonb(s)->'special_amount'
           )`;
const salaryMasterLabels = [
  ["company-setup:payroll:component_type","earning","Earning"],
  ["company-setup:payroll:component_type","deduction","Deduction"],
  ["company-setup:payroll:component_type","employer_contribution","Employer contribution"],
  ["company-setup:payroll:component_type","reimbursement","Reimbursement"],
  ["company-setup:payroll:calculation_basis","manual","Not configured"],
  ["company-setup:payroll:calculation_basis","fixed_amount","Fixed amount"],
  ["company-setup:payroll:calculation_basis","percent_of_gross","Percentage of gross"],
  ["company-setup:payroll:calculation_basis","formula","Formula (configured on template)"],
  ["company-setup:payroll:template_calculation_method","fixed_monthly","Fixed monthly amount"],
  ["company-setup:payroll:template_calculation_method","percent_of_ctc","% of monthly CTC"],
  ["company-setup:payroll:template_calculation_method","formula","Formula"],
] as const;

@Injectable()
export class PayrollConfigurationService {
  constructor(
    @Inject(TenantDbService) private readonly db: TenantDbService,
    @Optional() @Inject(PlatformDatabase) private readonly platform?: PlatformDatabase,
  ) {}

  async periods(user: CoreUser) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client, user, "view");
      const result = await client.query(
        `SELECT p.id,p.pay_group_id,p.period_code,p.name,p.period_start::text,p.period_end::text,p.cutoff_date::text,
                p.status,p.created_at,p.updated_at,g.code AS pay_group_code,g.name AS pay_group_name
         FROM core_payroll_periods p
         JOIN core_pay_groups g ON g.tenant_id=p.tenant_id AND g.id=p.pay_group_id
         WHERE p.tenant_id=$1
         ORDER BY p.period_start DESC,g.name,p.name,p.id`,
        [tenantId],
      );
      return { items: result.rows };
    });
  }

  async createPeriod(user: CoreUser, input: PayrollPeriodInput) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client, user, "create");
      await this.assertPayGroup(client, tenantId, input.pay_group_id);
      await this.assertPeriodAvailable(client, tenantId, input);
      const result = await client.query(
        `INSERT INTO core_payroll_periods
          (tenant_id,pay_group_id,period_code,name,period_start,period_end,cutoff_date,status,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
         RETURNING id,pay_group_id,period_code,name,${periodDates},status,created_at,updated_at`,
        [tenantId,input.pay_group_id,input.period_code,input.name,input.period_start,input.period_end,
          input.cutoff_date,input.status,user.id],
      );
      const created = result.rows[0]!;
      await this.writeAudit(client,user,tenantId,String(created.id),"payroll-periods","created",null,created);
      return created;
    }).catch(error => this.mapError(error));
  }

  async updatePeriod(user: CoreUser, id: string, input: PayrollPeriodInput) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      const before = await this.period(client,tenantId,id,true);
      await this.allow(client,user,"edit");
      if (before.pay_group_id !== input.pay_group_id) {
        throw new ConflictException("A payroll period cannot be moved to a different pay group.");
      }
      await this.assertPayGroup(client,tenantId,input.pay_group_id);
      await this.assertPeriodAvailable(client,tenantId,input,id);
      const result = await client.query(
        `UPDATE core_payroll_periods
         SET period_code=$3,name=$4,period_start=$5,period_end=$6,cutoff_date=$7,status=$8,
             updated_by=$9,updated_at=now()
         WHERE tenant_id=$1 AND id=$2
         RETURNING id,pay_group_id,period_code,name,${periodDates},status,created_at,updated_at`,
        [tenantId,id,input.period_code,input.name,input.period_start,input.period_end,
          input.cutoff_date,input.status,user.id],
      );
      const updated = result.rows[0]!;
      await this.writeAudit(client,user,tenantId,id,"payroll-periods","updated",before,updated);
      return updated;
    }).catch(error => this.mapError(error));
  }

  async listMasters(user: CoreUser, type: PayrollConfigurationType) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client,user,"view");
      const result = await client.query(
        `SELECT ${masterRow},COALESCE(
           jsonb_agg(${slabObject} ORDER BY s.display_order) FILTER (WHERE s.id IS NOT NULL),'[]'::jsonb
         ) AS slabs
         FROM core_payroll_configuration_masters m
         LEFT JOIN core_payroll_configuration_slabs s
           ON s.tenant_id=m.tenant_id AND s.master_id=m.id
         WHERE m.tenant_id=$1 AND m.master_type=$2
         GROUP BY m.tenant_id,m.id
         ORDER BY m.status,m.state_code NULLS FIRST,m.regime NULLS FIRST,m.effective_from DESC NULLS LAST,m.name,m.id`,
        [tenantId,type],
      );
      return { items: result.rows };
    });
  }

  async salaryMasterOptions(user: CoreUser) {
    this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client,user,"view");
      let systemSettingsReady = false;
      let current = new Map<string,string>();
      if (this.platform?.isConfigured) {
        const table = await this.platform.query<{ ready: boolean }>(
          "SELECT to_regclass('public.platform_company_setup_options') IS NOT NULL AS ready",
        );
        if (table.rows[0]?.ready) {
          const result = await this.platform.query<{
            master_key: string; code: string; name: string; is_active: boolean;
          }>(
            `SELECT master_key,code,name,is_active
             FROM platform_company_setup_options
             WHERE master_key=ANY($1::text[])`,
            [[...new Set(salaryMasterLabels.map(([key]) => key))]],
          );
          current = new Map(result.rows.filter(row => row.is_active).map(row => [`${row.master_key}:${row.code}`,row.name]));
          systemSettingsReady = true;
        }
      }
      const items = salaryMasterLabels.map(([master_key,code,name]) => ({
        master_key,code,name:current.get(`${master_key}:${code}`)??name,
      }));
      return { items, systemSettingsReady };
    });
  }

  async publishedStatutoryRuleSets(user: CoreUser, date: string, stateCode?: string) {
    this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client,user,"view");
      if (!this.platform?.isConfigured) return { items: [], ready: false, date };
      const table = await this.platform.query<{ ready: boolean }>(
        "SELECT to_regclass('public.platform_statutory_rule_sets') IS NOT NULL AS ready",
      );
      if (!table.rows[0]?.ready) return { items: [], ready: false, date };
      const result = await this.platform.query(
        `SELECT id,rule_code,jurisdiction_type,state_code,zone_code,version,
                effective_from,effective_to,rule_data,source_title,source_reference,source_url
         FROM platform_statutory_rule_sets
         WHERE status='published' AND effective_from<=$1::date
           AND (effective_to IS NULL OR effective_to >= $1::date)
           AND (jurisdiction_type='all_india' OR ($2::text IS NOT NULL AND state_code=$2))
         ORDER BY rule_code,jurisdiction_type,zone_code,version DESC`,
        [date,stateCode ?? null],
      );
      return { items: result.rows, ready: true, date, state_code: stateCode ?? null };
    });
  }

  async createMaster(user: CoreUser, input: PayrollConfigurationMasterInput) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client,user,"create");
      await this.assertMasterAvailable(client,tenantId,input);
      const columns = await this.writableColumns(client,input);
      const values = columns.map(column => input[column] ?? null);
      const placeholders = values.map((_,index) => `$${index+2}`);
      const result = await client.query(
        `INSERT INTO core_payroll_configuration_masters
          (tenant_id,${columns.join(",")},created_by,updated_by)
         VALUES($1,${placeholders.join(",")},$${values.length+2},$${values.length+2})
         RETURNING id`,
        [tenantId,...values,user.id],
      );
      const id = String(result.rows[0]!.id);
      await this.replaceSlabs(client,tenantId,id,input.slabs);
      const created = await this.master(client,tenantId,id);
      await this.writeAudit(client,user,tenantId,id,masterKey,"created",null,created);
      return created;
    }).catch(error => this.mapError(error));
  }

  async updateMaster(user: CoreUser, type: PayrollConfigurationType, id: string, input: PayrollConfigurationMasterInput) {
    const tenantId = this.tenant(user);
    if (input.master_type !== type) throw new ConflictException("The selected Payroll master type cannot be changed.");
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      const before = await this.master(client,tenantId,id,true);
      if (before.master_type !== type) throw new NotFoundException("Payroll configuration record not found.");
      await this.allow(client,user,"edit");
      await this.assertMasterAvailable(client,tenantId,input,id);
      const columns = await this.writableColumns(client,input);
      const assignments = columns.map((column,index) => `${column}=$${index+3}`);
      await client.query(
        `UPDATE core_payroll_configuration_masters
         SET ${assignments.join(",")},updated_by=$${columns.length+3},updated_at=now()
         WHERE tenant_id=$1 AND id=$2`,
        [tenantId,id,...columns.map(column=>input[column] ?? null),user.id],
      );
      await this.replaceSlabs(client,tenantId,id,input.slabs);
      const updated = await this.master(client,tenantId,id);
      await this.writeAudit(client,user,tenantId,id,masterKey,"updated",before,updated);
      return updated;
    }).catch(error => this.mapError(error));
  }

  async auditMaster(user: CoreUser, id: string) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client,user,"view");
      await this.master(client,tenantId,id);
      const result = await client.query(
        `SELECT id,action,actor_user_id,changed_fields,before_value,after_value,created_at
         FROM core_master_audit WHERE tenant_id=$1 AND master_key=$2 AND record_id=$3
         ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId,masterKey,id],
      );
      return { items: result.rows };
    });
  }

  async auditPeriod(user: CoreUser, id: string) {
    const tenantId = this.tenant(user);
    return this.db.withTenantTransaction(async client => {
      await this.ready(client);
      await this.allow(client,user,"view");
      await this.period(client,tenantId,id);
      const result = await client.query(
        `SELECT id,action,actor_user_id,changed_fields,before_value,after_value,created_at
         FROM core_master_audit WHERE tenant_id=$1 AND master_key='payroll-periods' AND record_id=$2
         ORDER BY created_at DESC,id DESC LIMIT 100`,
        [tenantId,id],
      );
      return { items: result.rows };
    });
  }

  private tenant(user: CoreUser) {
    if (!user.tenantId || (!payrollRoles.has(user.role) && !hasExplicitPermission(user,"hrms.payroll.setup"))) {
      throw new ForbiddenException("You do not have access to Payroll setup.");
    }
    return user.tenantId;
  }

  private async ready(client: TenantClient) {
    const result = await client.query(
      `SELECT to_regclass('public.core_payroll_periods') IS NOT NULL
        AND to_regclass('public.core_payroll_configuration_masters') IS NOT NULL
        AND to_regclass('public.core_payroll_configuration_slabs') IS NOT NULL
        AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                   AND table_name='core_pay_components' AND column_name='taxable')
        AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                   AND table_name='core_salary_structures' AND column_name='employment_type') AS ready`,
    );
    if (!result.rows[0]?.ready) {
      throw new ServiceUnavailableException({
        code: "PAYROLL_SETUP_SCHEMA_PENDING",
        message: "The additional Payroll setup masters are awaiting approval of the workspace database migration.",
      });
    }
  }

  private async allow(client: TenantClient, user: CoreUser, action: "view"|"create"|"edit") {
    if (hasExplicitPermission(user,"hrms.payroll.setup")) return;
    const result = await client.query(
      `SELECT allowed FROM core_master_action_permissions
       WHERE tenant_id=$1 AND master_key=$2 AND role_code=$3 AND action=$4`,
      [user.tenantId,masterKey,user.role,action],
    );
    if (result.rows[0]?.allowed === false) {
      throw new ForbiddenException("You do not have permission to manage these Payroll settings.");
    }
  }

  private async assertPayGroup(client: TenantClient, tenantId: string, id: string) {
    const result = await client.query(
      "SELECT 1 FROM core_pay_groups WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL",
      [tenantId,id],
    );
    if (!result.rowCount) throw new ConflictException("Choose an active pay group in this workspace.");
  }

  private async assertPeriodAvailable(client: TenantClient, tenantId: string, input: PayrollPeriodInput, excludeId?: string) {
    if (input.status !== "active") return;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[
      `${tenantId}:payroll-period:${input.pay_group_id}`,
    ]);
    const conflict = await client.query(
      `SELECT id FROM core_payroll_periods
       WHERE tenant_id=$1 AND pay_group_id=$2 AND status='active' AND id IS DISTINCT FROM $5::uuid
         AND period_start<=$4::date AND period_end>=$3::date
       LIMIT 1`,
      [tenantId,input.pay_group_id,input.period_start,input.period_end,excludeId??null],
    );
    if (conflict.rowCount) throw new ConflictException("An active payroll period already overlaps these dates for this pay group.");
  }

  private async period(client: TenantClient, tenantId: string, id: string, lock = false) {
    const result = await client.query(
      `SELECT id,pay_group_id,period_code,name,${periodDates},status,created_at,updated_at
       FROM core_payroll_periods WHERE tenant_id=$1 AND id=$2${lock?" FOR UPDATE":""}`,
      [tenantId,id],
    );
    if (!result.rowCount) throw new NotFoundException("Payroll period not found.");
    return result.rows[0]!;
  }

  private async writableColumns(client: TenantClient, input: PayrollConfigurationMasterInput) {
    const result = await client.query(
      `SELECT count(*)=2 AS ready FROM information_schema.columns WHERE table_schema='public'
         AND ((table_name='core_payroll_configuration_masters' AND column_name='locality')
           OR (table_name='core_payroll_configuration_slabs' AND column_name='special_amount'))`,
    );
    if (result.rows[0]?.ready) return [...masterColumns,...levyColumns];
    if (levyColumns.some(column => input[column] != null) || input.slabs.some(slab => slab.gender || slab.special_amount != null)) {
      throw new ServiceUnavailableException("State levy amounts need the workspace database update 055 before they can be saved.");
    }
    return [...masterColumns];
  }

  private async assertMasterAvailable(client: TenantClient, tenantId: string, input: PayrollConfigurationMasterInput, excludeId?: string) {
    if (input.status !== "active") return;
    // One state levy applies at a time for a state or local body, whatever the record is called.
    const levy = input.master_type === "professional_tax" || input.master_type === "lwf";
    // The company follows one bonus rule and one gratuity rule at a time.
    const single = levy || input.master_type === "bonus" || input.master_type === "gratuity";
    const identity = `${input.master_type}:${input.state_code??""}:${input.regime??""}:${single?"":input.code}`;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`${tenantId}:payroll-master:${identity}`]);
    const conflict = await client.query(
      `SELECT m.id FROM core_payroll_configuration_masters m
       WHERE tenant_id=$1 AND master_type=$2
         AND CASE WHEN $9::boolean THEN lower(COALESCE(to_jsonb(m)->>'locality',''))=lower($10) ELSE code=$3 END
         AND COALESCE(state_code,'')=COALESCE($4::text,'')
         AND COALESCE(regime,'')=COALESCE($5::text,'')
         AND status='active' AND id IS DISTINCT FROM $8::uuid
         AND (effective_to IS NULL OR $6::date IS NULL OR effective_to >= $6::date)
         AND ($7::date IS NULL OR effective_from IS NULL OR effective_from <= $7::date)
       LIMIT 1`,
      [tenantId,input.master_type,input.code,input.state_code,input.regime,
        input.effective_from,input.effective_to,excludeId??null,single,input.locality??""],
    );
    if (conflict.rowCount) {
      throw new ConflictException(levy
        ? "An active rule for this state already covers part of these dates. Edit it, or give it an end date first."
        : single ? "An active rule already covers part of these dates. Edit it, or give it an end date first."
        : "An active Payroll rule with this code already overlaps the selected jurisdiction and effective dates.");
    }
  }

  private async replaceSlabs(client: TenantClient, tenantId: string, masterId: string, slabs: PayrollConfigurationMasterInput["slabs"]) {
    await client.query("DELETE FROM core_payroll_configuration_slabs WHERE tenant_id=$1 AND master_id=$2",[tenantId,masterId]);
    for (const [index,slab] of slabs.entries()) {
      const levy = slab.gender || slab.special_amount != null;
      await client.query(
        `INSERT INTO core_payroll_configuration_slabs
          (tenant_id,master_id,display_order,range_from,range_to,fixed_amount,rate_percent${levy ? ",gender,special_amount" : ""})
         VALUES($1,$2,$3,$4,$5,$6,$7${levy ? ",$8,$9" : ""})`,
        [tenantId,masterId,index+1,slab.range_from,slab.range_to,slab.fixed_amount,slab.rate_percent,
          ...(levy ? [slab.gender ?? null,slab.special_amount ?? null] : [])],
      );
    }
  }

  private async master(client: TenantClient, tenantId: string, id: string, lock = false) {
    const result = await client.query(
      `SELECT ${masterRow},
         COALESCE((SELECT jsonb_agg(${slabObject} ORDER BY s.display_order) FROM core_payroll_configuration_slabs s
           WHERE s.tenant_id=m.tenant_id AND s.master_id=m.id),'[]'::jsonb) AS slabs
       FROM core_payroll_configuration_masters m
       WHERE m.tenant_id=$1 AND m.id=$2${lock?" FOR UPDATE OF m":""}`,
      [tenantId,id],
    );
    if (!result.rowCount) throw new NotFoundException("Payroll configuration record not found.");
    return result.rows[0]!;
  }

  private async writeAudit(
    client: TenantClient, user: CoreUser, tenantId: string, id: string, key: string,
    action: AuditAction, before: Record<string, unknown>|null, after: Record<string, unknown>,
  ) {
    const fields = Object.keys(after).filter(field =>
      !["id","tenant_id","created_at","updated_at","created_by","updated_by"].includes(field));
    const changed = fields.filter(field => before
      ? JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null)
      : after[field] !== null && after[field] !== undefined);
    await client.query(
      `INSERT INTO core_master_audit
        (tenant_id,master_key,record_id,actor_user_id,action,before_value,after_value,changed_fields)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::text[])`,
      [tenantId,key,id,user.id,action,before?JSON.stringify(before):null,JSON.stringify(after),changed],
    );
  }

  private mapError(error: unknown): never {
    const code = (error as {code?:string})?.code;
    if (code === "23505") throw new ConflictException("A Payroll setup record with this code already exists.");
    if (code === "23503" || code === "23514") throw new ConflictException("The Payroll setup record did not pass workspace validation.");
    if (code === "42P01" || code === "42703") {
      throw new ServiceUnavailableException("The Payroll setup schema is not ready; apply its approved workspace migration first.");
    }
    throw error;
  }
}
