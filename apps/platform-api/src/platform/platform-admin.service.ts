import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";

type PlatformAdminUser = { id: string; tenantId: string | null; role: string };
type ModuleRow = { code: string; name: string; depends_on: string[]; is_enabled: boolean };
type SetupOptionInput = {
  master_key: string;
  code: string;
  name: string;
  description?: string | null;
  metadata?: Record<string, unknown>;
  sort_order: number;
  is_active: boolean;
};
export type StatutoryRuleDraftInput = {
  rule_code: string;
  jurisdiction_type: "all_india" | "state" | "zone";
  state_code: string;
  zone_code: string;
  effective_from: string;
  effective_to: string | null;
  rule_data: Record<string, unknown>;
  source_title: string | null;
  source_reference: string | null;
  source_url: string | null;
  change_note: string;
};

const systemSettingKeys = new Set([
  "company-setup:pay-cycle:pay_period",
  "company-setup:pay-cycle:inputs_lock",
  "company-setup:pay-cycle:pay_day",
  "company-setup:pay-cycle:pay_day_holiday_rule",
  "company-setup:pay-cycle:work_days",
  "company-setup:pay-cycle:per_day_basis",
  "company-setup:payroll:component_type",
  "company-setup:payroll:calculation_basis",
  "company-setup:payroll:template_calculation_method",
]);
const protectedSystemOptionCodes = new Map<string, Set<string>>([
  ["company-setup:pay-cycle:work_days", new Set(["sun","mon","tue","wed","thu","fri","sat"])],
  ["company-setup:payroll:component_type", new Set(["earning","deduction","employer_contribution","reimbursement"])],
  ["company-setup:payroll:calculation_basis", new Set(["manual","fixed_amount","percent_of_gross","formula"])],
  ["company-setup:payroll:template_calculation_method", new Set(["fixed_monthly","percent_of_ctc","formula"])],
]);
const statutoryRuleCodes = new Set([
  "pf","esi","professional_tax","lwf","minimum_wage","bonus","gratuity",
]);

function requirePlatformAdmin(user: PlatformAdminUser) {
  if (user.role !== "platform_admin") {
    throw new ForbiddenException("Only the platform administrator can manage organisation features.");
  }
  if (user.tenantId) {
    throw new UnauthorizedException("A platform administrator session is required.");
  }
}

function dependencyOrder(code: string, modules: Map<string, ModuleRow>) {
  const ordered: string[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (current: string) => {
    if (visited.has(current)) return;
    if (visiting.has(current)) {
      throw new ConflictException("This feature has a circular dependency and cannot be enabled.");
    }
    const module = modules.get(current);
    if (!module || !module.is_enabled) {
      throw new ConflictException("A required feature is not available in the platform catalogue.");
    }
    visiting.add(current);
    for (const dependency of module.depends_on ?? []) visit(dependency);
    visiting.delete(current);
    visited.add(current);
    ordered.push(current);
  };
  visit(code);
  return ordered;
}

function dependsOn(code: string, target: string, modules: Map<string, ModuleRow>, visited = new Set<string>()): boolean {
  if (visited.has(code)) return false;
  visited.add(code);
  const module = modules.get(code);
  if (!module) return false;
  return (module.depends_on ?? []).some(
    (dependency) => dependency === target || dependsOn(dependency, target, modules, visited),
  );
}

function dependencyDepth(code: string, modules: Map<string, ModuleRow>, visited = new Set<string>()): number {
  if (visited.has(code)) return 0;
  visited.add(code);
  const dependencies = modules.get(code)?.depends_on ?? [];
  if (!dependencies.length) return 0;
  return 1 + Math.max(...dependencies.map((dependency) =>
    dependencyDepth(dependency, modules, new Set(visited)),
  ));
}

@Injectable()
export class PlatformAdminService {
  constructor(@Inject(PlatformDatabase) private readonly database: PlatformDatabase) {}

  async ownerOverview(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    const result = await this.database.query<{
      companies: number;
      provisioning: number;
      suspended: number;
      active_trials: number;
      past_due: number;
      payments_pending: number;
      failed_provisioning_jobs: number;
      jobs_in_progress: number;
      failed_outbox_events: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM tenants WHERE status NOT IN ('cancelled')) AS companies,
         (SELECT count(*)::int FROM tenants WHERE status='provisioning') AS provisioning,
         (SELECT count(*)::int FROM tenants WHERE status='suspended') AS suspended,
         (SELECT count(*)::int FROM subscriptions WHERE status='trial') AS active_trials,
         (SELECT count(*)::int FROM subscriptions WHERE status='past_due') AS past_due,
         (SELECT count(*)::int FROM payments WHERE status IN ('created','pending')) AS payments_pending,
         (SELECT count(*)::int FROM provisioning_jobs WHERE status='failed'
            AND created_at >= now() - interval '24 hours') AS failed_provisioning_jobs,
         (SELECT count(*)::int FROM provisioning_jobs WHERE status IN ('queued','running')) AS jobs_in_progress,
         (SELECT count(*)::int FROM outbox_events WHERE status='failed'
            AND created_at >= now() - interval '24 hours') AS failed_outbox_events`,
    );
    return { ...result.rows[0], payroll_metrics: null, uptime: null };
  }

  async ownerAuditLog(user: PlatformAdminUser, requestedLimit = 100) {
    requirePlatformAdmin(user);
    const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 500) : 100;
    const result = await this.database.query(
      `SELECT a.id,a.created_at,a.action,a.entity,a.entity_id,
              COALESCE(NULLIF(u.full_name,''),u.email,'System') AS actor_name,
              t.name AS company_name
       FROM audit_log a
       LEFT JOIN users u ON u.id=a.actor_user_id
       LEFT JOIN tenants t ON t.id=a.tenant_id
       ORDER BY a.created_at DESC,a.id DESC
       LIMIT $1`,
      [limit],
    );
    return { items: result.rows, limit };
  }

  async ownerPlans(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    const result = await this.database.query(
      `SELECT p.code,p.name,p.description,p.recommended,p.trial_days,
              p.monthly_amount_minor,p.annual_amount_minor,p.tax_basis_points,
              p.currency,p.limits,p.is_active,p.updated_at,
              COALESCE(array_agg(DISTINCT m.name) FILTER (WHERE m.code IS NOT NULL), '{}') AS modules,
              count(DISTINCT s.tenant_id)::int AS subscribed_companies,
              count(DISTINCT s.tenant_id) FILTER (WHERE s.status='trial')::int AS trials,
              count(DISTINCT s.tenant_id) FILTER (WHERE s.status='past_due')::int AS past_due
       FROM plans p
       LEFT JOIN plan_modules pm ON pm.plan_code=p.code
       LEFT JOIN modules m ON m.code=pm.module_code
       LEFT JOIN subscriptions s ON s.plan_code=p.code
       GROUP BY p.code
       ORDER BY p.is_active DESC,p.name,p.code`,
    );
    return { items: result.rows };
  }

  async ownerPayments(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    // Mock-provider payments are test records, never revenue.
    const [recent, months] = await Promise.all([
      this.database.query(
        `SELECT y.id,t.name AS company_name,y.total_minor,y.currency,y.method,y.status,y.created_at
         FROM payments y LEFT JOIN tenants t ON t.id=y.tenant_id
         WHERE y.provider<>'mock'
         ORDER BY y.created_at DESC,y.id DESC LIMIT 20`,
      ),
      this.database.query<{ month: string; total_minor: string; is_current: boolean }>(
        `WITH calendar AS (
           SELECT generate_series(
             date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata') - interval '11 months',
             date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata'),
             interval '1 month'
           ) AS month_start
         )
         SELECT to_char(calendar.month_start,'YYYY-MM') AS month,
                COALESCE(sum(p.total_minor),0)::text AS total_minor,
                calendar.month_start=date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata') AS is_current
         FROM calendar
         LEFT JOIN payments p
           ON p.provider<>'mock' AND p.status='success' AND p.currency='INR'
          AND COALESCE(p.paid_at,p.created_at) >= calendar.month_start AT TIME ZONE 'Asia/Kolkata'
          AND COALESCE(p.paid_at,p.created_at) < (calendar.month_start+interval '1 month') AT TIME ZONE 'Asia/Kolkata'
         GROUP BY calendar.month_start ORDER BY calendar.month_start`,
      ),
    ]);
    return {
      items: recent.rows,
      months: months.rows.map(({ month, total_minor }) => ({ month, total_minor })),
      collected_this_month_minor: months.rows.find((row) => row.is_current)?.total_minor ?? "0",
    };
  }

  async statutoryRuleSets(user: PlatformAdminUser, ruleCode?: string) {
    requirePlatformAdmin(user);
    if (ruleCode && !statutoryRuleCodes.has(ruleCode)) {
      throw new NotFoundException("This statutory rule family is not supported.");
    }
    try {
      const result = await this.database.query(
        `SELECT id,rule_code,jurisdiction_type,state_code,zone_code,version,
                effective_from,effective_to,status,rule_data,source_title,
                source_reference,source_url,change_note,created_by,submitted_by,
                approved_by,approved_at,published_by,published_at,created_at,updated_at
         FROM platform_statutory_rule_sets
         WHERE ($1::text IS NULL OR rule_code=$1)
         ORDER BY rule_code,jurisdiction_type,state_code,zone_code,version DESC`,
        [ruleCode ?? null],
      );
      return { items: result.rows };
    } catch (error) {
      this.mapStatutoryStorageError(error);
    }
  }

  async createStatutoryRuleDraft(user: PlatformAdminUser, input: StatutoryRuleDraftInput) {
    requirePlatformAdmin(user);
    this.validateStatutoryRuleDraft(input);
    return this.database.transaction(async (client) => {
      const identity = `${input.rule_code}:${input.jurisdiction_type}:${input.state_code}:${input.zone_code}`;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [identity]);
      const versionResult = await client.query(
        `SELECT COALESCE(max(version),0)::int+1 AS version
         FROM platform_statutory_rule_sets
         WHERE rule_code=$1 AND jurisdiction_type=$2 AND state_code=$3 AND zone_code=$4`,
        [input.rule_code,input.jurisdiction_type,input.state_code,input.zone_code],
      );
      const version = Number(versionResult.rows[0]?.version ?? 1);
      const result = await client.query(
        `INSERT INTO platform_statutory_rule_sets
          (rule_code,jurisdiction_type,state_code,zone_code,version,effective_from,effective_to,
           rule_data,source_title,source_reference,source_url,change_note,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)
         RETURNING *`,
        [input.rule_code,input.jurisdiction_type,input.state_code,input.zone_code,version,
          input.effective_from,input.effective_to,JSON.stringify(input.rule_data),
          input.source_title,input.source_reference,input.source_url,input.change_note.trim(),user.id],
      );
      const created = result.rows[0]!;
      await this.auditSystemChange(client,user.id,"draft_created","statutory_rule",created.id,null,created);
      return created;
    }).catch((error: unknown) => this.mapStatutoryStorageError(error));
  }

  async updateStatutoryRuleDraft(user: PlatformAdminUser, id: string, input: StatutoryRuleDraftInput) {
    requirePlatformAdmin(user);
    this.validateStatutoryRuleDraft(input);
    return this.database.transaction(async (client) => {
      const found = await client.query(
        "SELECT * FROM platform_statutory_rule_sets WHERE id=$1 FOR UPDATE", [id],
      );
      if (!found.rowCount) throw new NotFoundException("Statutory rule version not found.");
      const before = found.rows[0]!;
      if (before.status !== "draft") {
        throw new ConflictException("Submitted statutory versions cannot be changed. Create a new version instead.");
      }
      if (before.rule_code !== input.rule_code || before.jurisdiction_type !== input.jurisdiction_type ||
        before.state_code !== input.state_code || before.zone_code !== input.zone_code) {
        throw new ConflictException("A draft version cannot be moved to another rule family or jurisdiction.");
      }
      const updated = await client.query(
        `UPDATE platform_statutory_rule_sets
         SET effective_from=$2,effective_to=$3,rule_data=$4::jsonb,source_title=$5,
             source_reference=$6,source_url=$7,change_note=$8,updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id,input.effective_from,input.effective_to,JSON.stringify(input.rule_data),
          input.source_title,input.source_reference,input.source_url,input.change_note.trim()],
      );
      const after = updated.rows[0]!;
      await this.auditSystemChange(client,user.id,"draft_updated","statutory_rule",id,before,after);
      return after;
    }).catch((error: unknown) => this.mapStatutoryStorageError(error));
  }

  async submitStatutoryRule(user: PlatformAdminUser, id: string) {
    requirePlatformAdmin(user);
    return this.database.transaction(async (client) => {
      const row = await this.lockStatutoryRule(client,id);
      if (row.status !== "draft") throw new ConflictException("Only a saved draft can be submitted for approval.");
      this.requireStatutorySource(row);
      this.validateCompleteStatutoryRuleData(row);
      const updated = await client.query(
        `UPDATE platform_statutory_rule_sets
         SET status='pending_approval',submitted_by=$2,updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id,user.id],
      );
      const after = updated.rows[0]!;
      await this.auditSystemChange(client,user.id,"submitted_for_approval","statutory_rule",id,row,after);
      return after;
    }).catch((error: unknown) => this.mapStatutoryStorageError(error));
  }

  async approveStatutoryRule(user: PlatformAdminUser, id: string, sourceReviewed: boolean) {
    requirePlatformAdmin(user);
    if (!sourceReviewed) throw new ConflictException("Confirm that you reviewed the cited official source.");
    return this.database.transaction(async (client) => {
      const row = await this.lockStatutoryRule(client,id);
      if (row.status !== "pending_approval") throw new ConflictException("Only a submitted version can be approved.");
      if (String(row.created_by) === user.id) {
        throw new ConflictException("A different platform administrator must approve this version.");
      }
      this.requireStatutorySource(row);
      this.validateCompleteStatutoryRuleData(row);
      const updated = await client.query(
        `UPDATE platform_statutory_rule_sets
         SET status='approved',approved_by=$2,approved_at=now(),updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id,user.id],
      );
      const after = updated.rows[0]!;
      await this.auditSystemChange(client,user.id,"approved","statutory_rule",id,row,after);
      return after;
    }).catch((error: unknown) => this.mapStatutoryStorageError(error));
  }

  async publishStatutoryRule(user: PlatformAdminUser, id: string) {
    requirePlatformAdmin(user);
    return this.database.transaction(async (client) => {
      const row = await this.lockStatutoryRule(client,id);
      if (row.status !== "approved" || !row.approved_by || String(row.approved_by) === String(row.created_by)) {
        throw new ConflictException("A separately approved version is required before publication.");
      }
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`,
        [`${row.rule_code}:${row.jurisdiction_type}:${row.state_code}:${row.zone_code}`],
      );
      const overlap = await client.query(
        `SELECT id FROM platform_statutory_rule_sets
         WHERE status='published' AND id<>$1 AND rule_code=$2 AND jurisdiction_type=$3
           AND state_code=$4 AND zone_code=$5
           AND (effective_to IS NULL OR effective_to >= $6::date)
           AND ($7::date IS NULL OR effective_from <= $7::date)
         LIMIT 1`,
        [id,row.rule_code,row.jurisdiction_type,row.state_code,row.zone_code,row.effective_from,row.effective_to],
      );
      if (overlap.rowCount) {
        throw new ConflictException("A published version already covers part of these effective dates.");
      }
      const updated = await client.query(
        `UPDATE platform_statutory_rule_sets
         SET status='published',published_by=$2,published_at=now(),updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id,user.id],
      );
      const after = updated.rows[0]!;
      await this.auditSystemChange(client,user.id,"published","statutory_rule",id,row,after);
      return after;
    }).catch((error: unknown) => this.mapStatutoryStorageError(error));
  }

  private validateStatutoryRuleDraft(input: StatutoryRuleDraftInput) {
    if (!statutoryRuleCodes.has(input.rule_code) ||
      !["all_india","state","zone"].includes(input.jurisdiction_type) ||
      (input.jurisdiction_type === "all_india" && (input.state_code || input.zone_code)) ||
      (input.jurisdiction_type === "state" && (!input.state_code || input.zone_code)) ||
      (input.jurisdiction_type === "zone" && (!input.state_code || !input.zone_code)) ||
      !input.effective_from || (input.effective_to && input.effective_to < input.effective_from) ||
      !input.change_note.trim() || input.change_note.length > 500 ||
      !input.rule_data || Array.isArray(input.rule_data) ||
      JSON.stringify(input.rule_data).length > 60_000) {
      throw new ConflictException("Review the statutory rule scope, dates, values, and change note.");
    }
    const expectedScope = input.rule_code === "professional_tax" || input.rule_code === "lwf"
      ? "state"
      : input.rule_code === "minimum_wage" ? "zone" : "all_india";
    if (input.jurisdiction_type !== expectedScope) {
      throw new ConflictException("Choose the jurisdiction scope supported by this statutory rule family.");
    }
    if (input.source_url) {
      let url: URL;
      try { url = new URL(input.source_url); }
      catch { throw new ConflictException("Enter a valid official source URL."); }
      if (url.protocol !== "https:") throw new ConflictException("Official source links must use HTTPS.");
    }
  }

  private requireStatutorySource(row: Record<string, unknown>) {
    const title = String(row.source_title ?? "").trim();
    const reference = String(row.source_reference ?? "").trim();
    const urlText = String(row.source_url ?? "");
    try {
      const url = new URL(urlText);
      if (!title || !reference || url.protocol !== "https:") throw new Error("missing source");
    } catch {
      throw new ConflictException("Add an HTTPS official source, source reference, and title before approval.");
    }
  }

  private validateCompleteStatutoryRuleData(row: Record<string, unknown>) {
    const data = row.rule_data as Record<string, unknown>;
    const number = (value: unknown) => value === null || value === undefined || value === ""
      ? null : Number(value);
    const rate = (value: unknown) => {
      const parsed = number(value);
      return parsed !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100;
    };
    const nonnegative = (value: unknown) => {
      const parsed = number(value);
      return parsed !== null && Number.isFinite(parsed) && parsed >= 0;
    };
    let valid = false;
    switch (row.rule_code) {
      case "pf":
      case "esi":
        valid = rate(data.employee_rate) && rate(data.employer_rate) &&
          (data.wage_ceiling == null || nonnegative(data.wage_ceiling)) &&
          (row.rule_code !== "pf" ||
            ((data.epf_rate == null || rate(data.epf_rate)) && (data.eps_rate == null || rate(data.eps_rate))));
        break;
      case "professional_tax":
        if (!Array.isArray(data.slabs) || data.slabs.length === 0) break;
        const slabs = data.slabs.map((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
          const slab = entry as Record<string, unknown>;
          const from = number(slab.range_from);
          const to = number(slab.range_to);
          if (from === null || !Number.isFinite(from) || from < 0 || !nonnegative(slab.amount) ||
            (to !== null && (!Number.isFinite(to) || to < from))) return null;
          return { from, to };
        });
        valid = slabs.every(Boolean) && slabs
          .filter((slab): slab is { from: number; to: number | null } => slab !== false && slab !== null)
          .sort((left,right) => left.from-right.from)
          .every((slab,index,sorted) => index === 0 ||
            (sorted[index-1]!.to !== null && sorted[index-1]!.to! < slab.from));
        break;
      case "lwf":
        valid = nonnegative(data.employee_amount) && nonnegative(data.employer_amount) &&
          Array.isArray(data.contribution_months) && data.contribution_months.length > 0 &&
          data.contribution_months.every((month) => Number.isInteger(month) && Number(month) >= 1 && Number(month) <= 12) &&
          new Set(data.contribution_months).size === data.contribution_months.length;
        break;
      case "minimum_wage":
        valid = Array.isArray(data.rates) && data.rates.length > 0 && data.rates.every((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
          const wage = entry as Record<string, unknown>;
          return String(wage.zone_code ?? "").trim() === String(row.zone_code) &&
            String(wage.skill_code ?? "").trim().length > 0 &&
            number(wage.rate_amount) !== null && Number.isFinite(Number(wage.rate_amount)) && Number(wage.rate_amount) > 0 &&
            ["daily","monthly"].includes(String(wage.pay_frequency));
        });
        break;
      case "bonus":
        valid = rate(data.minimum_rate) && rate(data.maximum_rate) &&
          Number(data.maximum_rate) >= Number(data.minimum_rate) &&
          (data.eligibility_wage_ceiling == null || nonnegative(data.eligibility_wage_ceiling));
        break;
      case "gratuity":
        valid = nonnegative(data.minimum_service_years) &&
          Number(data.calculation_months_divisor) > 0 && Number.isFinite(Number(data.calculation_months_divisor)) &&
          (data.maximum_amount == null || nonnegative(data.maximum_amount));
        break;
    }
    if (!valid) {
      throw new ConflictException("Complete the rule values with valid rates, amounts, ranges, and periods before requesting approval.");
    }
  }

  private async lockStatutoryRule(client: PoolClient, id: string) {
    const result = await client.query(
      "SELECT * FROM platform_statutory_rule_sets WHERE id=$1 FOR UPDATE", [id],
    );
    if (!result.rowCount) throw new NotFoundException("Statutory rule version not found.");
    return result.rows[0]!;
  }

  private mapStatutoryStorageError(error: unknown): never {
    const code = (error as { code?: string })?.code;
    if (code === "42P01" || code === "42703") {
      throw new ServiceUnavailableException("Statutory rule sets need the approved platform database migration before they can be managed.");
    }
    if (code === "23503" || code === "23514" || code === "22007" || code === "22P02") {
      throw new ConflictException("The statutory rule version did not pass platform validation.");
    }
    throw error;
  }

  async systemOptions(user: PlatformAdminUser, masterKey?: string) {
    requirePlatformAdmin(user);
    if (masterKey && !systemSettingKeys.has(masterKey))
      throw new NotFoundException("This system setting list is not available.");
    try {
      const result = await this.database.query(
        `SELECT id,master_key,code,name,description,metadata,sort_order,is_active,created_at,updated_at
         FROM platform_company_setup_options
         WHERE ($1::text IS NULL OR master_key=$1)
         ORDER BY master_key,sort_order,name,id`,
        [masterKey ?? null],
      );
      return { items: result.rows };
    } catch (error) {
      if ((error as { code?: string }).code === "42P01") {
        throw new ServiceUnavailableException("System settings need the approved platform database update before they can be managed.");
      }
      throw error;
    }
  }

  async createSystemOption(user: PlatformAdminUser, input: SetupOptionInput) {
    requirePlatformAdmin(user);
    this.validateSystemOption(input);
    if (protectedSystemOptionCodes.has(input.master_key)) {
      throw new ConflictException("This list contains fixed options; existing labels can be reviewed but new codes cannot be added.");
    }
    return this.database.transaction(async (client) => {
      const inserted = await client.query(
        `INSERT INTO platform_company_setup_options
           (master_key,code,name,description,metadata,sort_order,is_active,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$8) RETURNING *`,
        [input.master_key,input.code,input.name.trim(),input.description?.trim() || null,
          JSON.stringify(input.metadata ?? {}),input.sort_order,input.is_active,user.id],
      );
      await this.auditSystemChange(client,user.id,"created",inserted.rows[0].master_key,
        inserted.rows[0].id,null,inserted.rows[0]);
      return inserted.rows[0];
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === "42P01") {
        throw new ServiceUnavailableException("System settings need the approved platform database update before they can be managed.");
      }
      if ((error as { code?: string }).code === "23505") {
        throw new ConflictException("An option with this code already exists in this system setting list.");
      }
      throw error;
    });
  }

  async updateSystemOption(user: PlatformAdminUser, id: string, input: Omit<SetupOptionInput,"master_key"|"code">) {
    requirePlatformAdmin(user);
    if (!input.name?.trim() || input.name.trim().length > 120 ||
      (input.description?.length ?? 0) > 500 || !Number.isInteger(input.sort_order) ||
      input.sort_order < 0 || typeof input.is_active !== "boolean" ||
      JSON.stringify(input.metadata ?? {}).length > 8_000) {
      throw new ConflictException("Review the option label, description, order, and status.");
    }
    return this.database.transaction(async (client) => {
      const found = await client.query(
        "SELECT * FROM platform_company_setup_options WHERE id=$1 FOR UPDATE", [id],
      );
      if (!found.rowCount) throw new NotFoundException("System setting option not found.");
      const before = found.rows[0]!;
      if (protectedSystemOptionCodes.get(String(before.master_key))?.has(String(before.code))) {
        if (input.is_active !== true ||
          (before.master_key === "company-setup:pay-cycle:work_days" && input.name.trim() !== before.name)) {
          throw new ConflictException("This option is fixed because payroll uses its code to interpret saved setup data.");
        }
      }
      const updated = await client.query(
        `UPDATE platform_company_setup_options
         SET name=$2,description=$3,metadata=$4::jsonb,sort_order=$5,is_active=$6,
             updated_by=$7,updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id,input.name.trim(),input.description?.trim() || null,JSON.stringify(input.metadata ?? {}),
          input.sort_order,input.is_active,user.id],
      );
      const after = updated.rows[0]!;
      await this.auditSystemChange(client,user.id,"updated",after.master_key,id,before,after);
      return after;
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === "42P01") {
        throw new ServiceUnavailableException("System settings need the approved platform database update before they can be managed.");
      }
      throw error;
    });
  }

  private validateSystemOption(input: SetupOptionInput) {
    if (!systemSettingKeys.has(input.master_key) ||
      !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(input.code) ||
      !input.name?.trim() || input.name.trim().length > 120 ||
      (input.description?.length ?? 0) > 500 || !Number.isInteger(input.sort_order) ||
      input.sort_order < 0 || typeof input.is_active !== "boolean" ||
      JSON.stringify(input.metadata ?? {}).length > 8_000) {
      throw new ConflictException("Review the system setting option and try again.");
    }
    const codes = protectedSystemOptionCodes.get(input.master_key);
    if (codes && !codes.has(input.code)) {
      throw new ConflictException("This option code is not part of the supported payroll catalogue.");
    }
  }

  private async auditSystemChange(
    client: PoolClient, actorId: string, action: string, entity: string, entityId: string,
    before: unknown, after: unknown,
  ) {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value)
       VALUES($1,NULL,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [actorId,`platform.system_setting.${action}`,entity,entityId,
        JSON.stringify(before ?? null),JSON.stringify(after)],
    );
  }

  async organisations(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    const result = await this.database.query(
      `SELECT t.id,t.name,t.slug,t.status,t.created_at,
              s.plan_code,p.name AS plan_name,s.status AS subscription_status,
              s.trial_ends_at,s.current_period_end,
              (SELECT a.owner_name FROM accounts a WHERE a.id=t.account_id) AS owner_name,
              (SELECT count(*)::int FROM users u WHERE u.tenant_id=t.id) AS user_count,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'code',m.code,'name',m.name,'enabled',COALESCE(tm.enabled,false),
                  'depends_on',m.depends_on
                ) ORDER BY m.name,m.code)
                FROM modules m
                LEFT JOIN tenant_modules tm ON tm.tenant_id=t.id AND tm.module_code=m.code
                WHERE m.is_enabled=true
              ),'[]'::jsonb) AS modules
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id=t.id
       LEFT JOIN plans p ON p.code=s.plan_code
       ORDER BY t.name,t.created_at DESC,t.id`,
    );
    return { items: result.rows };
  }

  async websiteOrganisations() {
    const [result, plans] = await Promise.all([
      this.database.query(
      `SELECT t.id,t.name,t.slug,t.status,s.plan_code,p.name AS plan_name,
              s.status AS subscription_status,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'code',m.code,'name',m.name,'enabled',COALESCE(tm.enabled,false),
                  'depends_on',m.depends_on
                ) ORDER BY m.name,m.code)
                FROM modules m
                LEFT JOIN tenant_modules tm ON tm.tenant_id=t.id AND tm.module_code=m.code
                WHERE m.is_enabled=true
              ),'[]'::jsonb) AS modules
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id=t.id
       LEFT JOIN plans p ON p.code=s.plan_code
       ORDER BY t.name,t.id`,
      ),
      this.database.query(
        "SELECT code,name,is_active FROM plans ORDER BY name,code",
      ),
    ]);
    return { items: result.rows, plans: plans.rows };
  }

  async organisationModules(tenantId: string) {
    const result = await this.database.query(
      `SELECT t.id,t.name,t.slug,t.status,s.plan_code,p.name AS plan_name,
              s.status AS subscription_status,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'code',m.code,'name',m.name,'enabled',COALESCE(tm.enabled,false),
                  'depends_on',m.depends_on
                ) ORDER BY m.name,m.code)
                FROM modules m
                LEFT JOIN tenant_modules tm ON tm.tenant_id=t.id AND tm.module_code=m.code
                WHERE m.is_enabled=true
              ),'[]'::jsonb) AS modules
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id=t.id
       LEFT JOIN plans p ON p.code=s.plan_code
       WHERE t.id=$1`,
      [tenantId],
    );
    const organisation = result.rows[0];
    if (!organisation) throw new NotFoundException("Organisation not found.");
    return { organisation };
  }

  async setModule(user: PlatformAdminUser, tenantId: string, moduleCode: string, enabled: boolean) {
    requirePlatformAdmin(user);
    return this.applyModuleChange(tenantId, moduleCode, enabled, {
      actorId: user.id,
      source: "platform_admin",
    });
  }

  async setModuleFromWebsite(
    actorEmail: string,
    tenantId: string,
    moduleCode: string,
    enabled: boolean,
  ) {
    return this.applyModuleChange(tenantId, moduleCode, enabled, {
      actorId: null,
      actorEmail,
      source: "website_super_admin",
    });
  }

  async setPlanFromWebsite(actorEmail: string, tenantId: string, planCode: string) {
    return this.database.transaction(async (client) => {
      const tenant = await client.query(
        "SELECT id FROM tenants WHERE id=$1 FOR UPDATE",
        [tenantId],
      );
      if (!tenant.rowCount) throw new NotFoundException("Organisation not found.");

      const subscription = await client.query<{ plan_code: string; status: string }>(
        "SELECT plan_code,status FROM subscriptions WHERE tenant_id=$1 FOR UPDATE",
        [tenantId],
      );
      if (!subscription.rowCount) {
        throw new ConflictException("This organisation does not have an HRMS subscription to change.");
      }
      const plan = await client.query<{ code: string; name: string }>(
        "SELECT code,name FROM plans WHERE code=$1",
        [planCode],
      );
      if (!plan.rowCount) throw new NotFoundException("The selected plan is not available.");

      const before = subscription.rows[0];
      if (before.plan_code === planCode) {
        return { success: true, plan_code: planCode, plan_name: plan.rows[0].name, changed: false };
      }
      await client.query(
        "UPDATE subscriptions SET plan_code=$1,updated_at=now() WHERE tenant_id=$2",
        [planCode, tenantId],
      );
      await this.auditOrganisationChange(client, {
        tenantId,
        action: "platform.organisation.plan_changed",
        entity: "subscription",
        actorEmail,
        before: { plan_code: before.plan_code, status: before.status },
        after: { plan_code: planCode, plan_name: plan.rows[0].name, status: before.status },
      });
      return { success: true, plan_code: planCode, plan_name: plan.rows[0].name, changed: true };
    });
  }

  async setAccessFromWebsite(actorEmail: string, tenantId: string, enabled: boolean) {
    return this.database.transaction(async (client) => {
      const tenant = await client.query<{ id: string; status: string }>(
        "SELECT id,status FROM tenants WHERE id=$1 FOR UPDATE",
        [tenantId],
      );
      if (!tenant.rowCount) throw new NotFoundException("Organisation not found.");
      const before = tenant.rows[0].status;
      const wasEnabled = ["active", "read_only"].includes(before);
      if (enabled === wasEnabled) return { success: true, enabled, status: before, changed: false };
      if (!["active", "read_only", "suspended"].includes(before)) {
        throw new ConflictException("Only active or suspended organisations can have access changed.");
      }
      const status = enabled ? "active" : "suspended";
      await client.query("UPDATE tenants SET status=$1,updated_at=now() WHERE id=$2", [status, tenantId]);
      await this.auditOrganisationChange(client, {
        tenantId,
        action: enabled
          ? "platform.organisation.access_enabled"
          : "platform.organisation.access_disabled",
        entity: "tenant_access",
        actorEmail,
        before: { status: before },
        after: { status },
      });
      return { success: true, enabled, status, changed: true };
    });
  }

  private async applyModuleChange(
    tenantId: string,
    moduleCode: string,
    enabled: boolean,
    actor: { actorId: string | null; actorEmail?: string; source: string },
  ) {
    return this.database.transaction(async (client) => {
      const tenant = await client.query(
        "SELECT id FROM tenants WHERE id=$1 FOR UPDATE",
        [tenantId],
      );
      if (!tenant.rowCount) throw new NotFoundException("Organisation not found.");

      const moduleResult = await client.query<ModuleRow>(
        "SELECT code,name,depends_on,is_enabled FROM modules WHERE is_enabled=true",
      );
      const modules = new Map(moduleResult.rows.map((module) => [module.code, module]));
      const requested = modules.get(moduleCode);
      if (!requested) throw new NotFoundException("Feature not found or unavailable.");

      const currentResult = await client.query<{ module_code: string; enabled: boolean }>(
        "SELECT module_code,enabled FROM tenant_modules WHERE tenant_id=$1",
        [tenantId],
      );
      const current = new Map(currentResult.rows.map((row) => [row.module_code, row.enabled]));
      const changes: Array<{ code: string; name: string; before: boolean; after: boolean }> = [];

      if (enabled) {
        for (const code of dependencyOrder(moduleCode, modules)) {
          if (current.get(code) === true) continue;
          changes.push({
            code,
            name: modules.get(code)!.name,
            before: false,
            after: true,
          });
        }
      } else {
        if (current.get(moduleCode) !== true) return { success: true, changed: [] };
        const dependentModules = [...modules.values()]
          .filter((module) => module.code !== moduleCode && current.get(module.code) === true &&
            dependsOn(module.code, moduleCode, modules))
          .sort((left, right) =>
            dependencyDepth(right.code, modules) - dependencyDepth(left.code, modules),
          );
        for (const module of dependentModules) {
          changes.push({ code: module.code, name: module.name, before: true, after: false });
        }
        changes.push({ code: moduleCode, name: requested.name, before: true, after: false });
      }

      for (const change of changes) {
        await client.query(
          `INSERT INTO tenant_modules(tenant_id,module_code,enabled,enabled_at)
           VALUES($1,$2,$3,CASE WHEN $3 THEN now() ELSE NULL END)
           ON CONFLICT(tenant_id,module_code) DO UPDATE SET
             enabled=EXCLUDED.enabled,enabled_at=EXCLUDED.enabled_at`,
          [tenantId, change.code, change.after],
        );
        await this.auditChange(client, actor, tenantId, change);
      }
      return { success: true, changed: changes.map(({ code, name, after }) => ({ code, name, enabled: after })) };
    });
  }

  private async auditOrganisationChange(
    client: PoolClient,
    input: {
      tenantId: string;
      action: string;
      entity: string;
      actorEmail: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    },
  ) {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value)
       VALUES(NULL,$1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [
        input.tenantId,
        input.action,
        input.entity,
        input.tenantId,
        JSON.stringify({ ...input.before, source: "website_super_admin" }),
        JSON.stringify({
          ...input.after,
          source: "website_super_admin",
          actor_email: input.actorEmail,
        }),
      ],
    );
  }

  private async auditChange(
    client: PoolClient,
    actor: { actorId: string | null; actorEmail?: string; source: string },
    tenantId: string,
    change: { code: string; name: string; before: boolean; after: boolean },
  ) {
    await client.query(
      `INSERT INTO audit_log(actor_user_id,tenant_id,action,entity,entity_id,before_value,after_value)
       VALUES($1,$2,$3,'tenant_module',$4,$5::jsonb,$6::jsonb)`,
      [
        actor.actorId,
        tenantId,
        change.after ? "platform.organisation.feature_enabled" : "platform.organisation.feature_disabled",
        change.code,
        JSON.stringify({ enabled: change.before, name: change.name, source: actor.source }),
        JSON.stringify({
          enabled: change.after,
          name: change.name,
          source: actor.source,
          ...(actor.actorEmail ? { actor_email: actor.actorEmail } : {}),
        }),
      ],
    );
  }
}
