import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, ServiceUnavailableException, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { AuthGuard } from "../auth/auth.guard.js";
import { forgetPortalRules } from "../security/portal-access.js";
import { TenantDbService } from "../database/tenant-db.service.js";
import { AllowDuringReadOnly, RequireModule, RequireModuleGuard, RequirePermission, RequirePermissionGuard, SubscriptionStateGuard } from "../security/authorization.js";
import type { CoreUser } from "./core/core.service.js";
import { parseSetupData, parseSetupStep } from "./company-setup.schema.js";
import { encryptCompanySetupSecret } from "./company-setup-sensitive-crypto.js";
import { CompanySetupOptionsService } from "./company-setup-options.service.js";
import { companySetupOptionSchema } from "./company-setup-options.schema.js";
import { calculateSalaryBreakdown } from "./payroll/salary-structure-calculator.js";
import { MinimumWageRatesService } from "./minimum-wage-rates.service.js";
import { minimumWageRateLookupSchema, minimumWageRateSchema, minimumWageRateSetSchema } from "./minimum-wage-rates.schema.js";

type Request = FastifyRequest & { user: CoreUser };
const missingTable = (error: unknown) => (error as { code?: string })?.code === "42P01";

/** Months since year 0 for a saved month choice, or null when it is not a month. */
function monthNumber(value: unknown) {
  const text = String(value ?? "");
  const code = /^(?:generated-)?(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (code) return Number(code[1]) * 12 + Number(code[2]) - 1;
  const label = /^([A-Za-z]+) (\d{4})$/.exec(text);
  const month = label ? ["january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december"].indexOf(label[1]!.toLowerCase()) : -1;
  return month < 0 ? null : Number(label![2]) * 12 + month;
}

@Controller("hrms/company-setup")
@RequireModule("hrms_core")
@UseGuards(AuthGuard, RequireModuleGuard, RequirePermissionGuard, SubscriptionStateGuard)
export class CompanySetupController {
  constructor(
    @Inject(TenantDbService) private readonly db: TenantDbService,
    @Inject(CompanySetupOptionsService) private readonly options: CompanySetupOptionsService,
    @Inject(MinimumWageRatesService) private readonly minimumWageRates: MinimumWageRatesService,
  ) {}

  @Get("options")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  listOptions(@Req() request: Request) {
    return this.options.options(request.user);
  }

  @Get("options/:step/:field")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  listOptionGroup(@Req() request: Request, @Param("step") step: string, @Param("field") field: string) {
    return this.options.list(request.user, step, field);
  }

  @Post("options/:step/:field")
  @RequirePermission("hrms.masters.create")
  createOption(@Req() request: Request, @Param("step") step: string, @Param("field") field: string, @Body() body: unknown) {
    const parsed = companySetupOptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the Company Setup option and try again.");
    return this.options.create(request.user, step, field, parsed.data);
  }

  @Patch("options/:id")
  @RequirePermission("hrms.masters.edit")
  updateOption(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    const parsed = companySetupOptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the Company Setup option and try again.");
    return this.options.update(request.user, id, parsed.data);
  }

  @Post("options/:id/deactivate")
  @RequirePermission("hrms.masters.deactivate")
  deactivateOption(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.options.deactivate(request.user, id);
  }

  @Get("minimum-wage-rates")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  listMinimumWageRates(@Req() request: Request) {
    return this.minimumWageRates.list(request.user);
  }

  @Get("minimum-wage-rates/effective")
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  effectiveMinimumWageRate(@Req() request: Request, @Query() query: unknown) {
    const parsed = minimumWageRateLookupSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException("Choose a state, zone, skill, and valid effective date.");
    return this.minimumWageRates.effective(request.user,parsed.data);
  }

  @Post("minimum-wage-rates")
  @RequirePermission("hrms.masters.create")
  createMinimumWageRate(@Req() request: Request, @Body() body: unknown) {
    const parsed = minimumWageRateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the minimum-wage rate, source, and effective dates.");
    return this.minimumWageRates.create(request.user, parsed.data);
  }

  @Post("minimum-wage-rates/set")
  @RequirePermission("hrms.masters.create")
  createMinimumWageRateSet(@Req() request: Request, @Body() body: unknown) {
    const parsed = minimumWageRateSetSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.find((issue) => issue.code === "custom")?.message
      ?? "Review the minimum-wage amounts, zone, source, and effective dates.");
    return this.minimumWageRates.createSet(request.user, parsed.data);
  }

  @Put("minimum-wage-rates/:id")
  @RequirePermission("hrms.masters.edit")
  updateMinimumWageRate(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    const parsed = minimumWageRateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Review the minimum-wage rate, source, and effective dates.");
    return this.minimumWageRates.update(request.user, id, parsed.data);
  }

  @Post("minimum-wage-rates/:id/deactivate")
  @RequirePermission("hrms.masters.deactivate")
  deactivateMinimumWageRate(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.minimumWageRates.deactivate(request.user, id);
  }

  @Get()
  @RequirePermission("hrms.masters.view")
  @AllowDuringReadOnly()
  async list(@Req() request: Request) {
    try {
      return await this.db.withTenantTransaction(async (client) => {
        const result = await client.query<{ step_key: string; data: Record<string, unknown>; validated_at: Date | null }>(
          "SELECT step_key,data,validated_at FROM core_company_setup_settings WHERE tenant_id=$1", [request.user.tenantId]);
        const wageRates = await client.query<{ state_name: string }>(
          `SELECT DISTINCT s.name AS state_name FROM core_minimum_wage_rates r
           JOIN core_hr_states s ON s.tenant_id=r.tenant_id AND s.id=r.state_id
           WHERE r.tenant_id=$1 AND r.status='active' AND r.is_verified=true
             AND r.effective_from<=(now() AT TIME ZONE 'Asia/Kolkata')::date
             AND (r.effective_to IS NULL OR r.effective_to>=(now() AT TIME ZONE 'Asia/Kolkata')::date)`,
          [request.user.tenantId],
        );
        let responsiblePersonPanSaved = false;
        let sensitiveStorageReady = true;
        try {
          const secrets = await client.query(
            "SELECT 1 FROM core_company_setup_secrets WHERE tenant_id=$1 AND secret_key='responsible_person_pan'",
            [request.user.tenantId]);
          responsiblePersonPanSaved = Boolean(secrets.rowCount);
        } catch (error) {
          if (!missingTable(error)) throw error;
          sensitiveStorageReady = false;
        }
        return {
          ready: true,
          items: Object.fromEntries(result.rows.map((row) => [row.step_key, row.data])),
          validatedSteps: result.rows.filter((row) => row.validated_at !== null).map((row) => row.step_key),
          domainCounts: { minimumWageStates: wageRates.rows.map((row) => row.state_name) },
          sensitive: { responsible_person_pan: responsiblePersonPanSaved },
          sensitiveStorageReady,
        };
      });
    } catch (error) {
      if (missingTable(error)) return { ready: false, items: {} };
      throw error;
    }
  }

  @Put("responsible-person-pan")
  @RequirePermission("hrms.masters.edit")
  async saveResponsiblePersonPan(@Req() request: Request, @Body() body: unknown) {
    const tenantId = request.user.tenantId;
    if (!tenantId) throw new ForbiddenException("A workspace account is required.");
    if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !("pan" in body) ||
      typeof (body as { pan?: unknown }).pan !== "string" ||
      !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test((body as { pan: string }).pan.toUpperCase())) {
      throw new BadRequestException("Enter a valid personal PAN.");
    }
    const pan = (body as { pan: string }).pan.toUpperCase();
    const encrypted = encryptCompanySetupSecret(tenantId, "responsible_person_pan", pan);
    try {
      await this.db.withTenantTransaction(async (client) => {
        await client.query(
          `INSERT INTO core_company_setup_secrets
             (tenant_id,secret_key,encrypted_data,encryption_nonce,encryption_tag,encryption_key_id,updated_by)
           VALUES($1,'responsible_person_pan',$2,$3,$4,$5,$6)
           ON CONFLICT(tenant_id,secret_key) DO UPDATE SET
             encrypted_data=EXCLUDED.encrypted_data,encryption_nonce=EXCLUDED.encryption_nonce,
             encryption_tag=EXCLUDED.encryption_tag,encryption_key_id=EXCLUDED.encryption_key_id,
             updated_by=EXCLUDED.updated_by,updated_at=now()`,
          [tenantId, encrypted.ciphertext, encrypted.nonce, encrypted.tag, encrypted.key_id, request.user.id]);
      });
      return { saved: true };
    } catch (error) {
      if (missingTable(error)) throw new ServiceUnavailableException("Company setup storage needs its workspace database update.");
      throw error;
    }
  }

  @Put(":step")
  @RequirePermission("hrms.masters.edit")
  async save(@Req() request: Request, @Param("step") step: string, @Body() body: unknown) {
    const key = parseSetupStep(step);
    const data = parseSetupData(body);
    if (!key || !data) throw new BadRequestException("Review the setup values and try again.");
    try {
      const saved = await this.db.withTenantTransaction(async (client) => {
        await this.options.validateSelections(client, request.user.tenantId!, key, data);
        if (key === "pay-cycle") await this.validatePayCycle(client, request.user.tenantId!, data);
        if (key === "locations") await this.validateLocations(client, request.user.tenantId!, data);
        if (key === "ytd-import") await this.validateYtdImport(client, request.user.tenantId!, data);
        if (key === "components" && data.salary_template_id)
          await this.validateSalaryTemplateWages(client, request.user.tenantId!, data);
        await client.query(
          `INSERT INTO core_company_setup_settings(tenant_id,step_key,data,updated_by,validated_at)
           VALUES($1,$2,$3::jsonb,$4,now())
           ON CONFLICT (tenant_id,step_key) DO UPDATE
           SET data=EXCLUDED.data,updated_by=EXCLUDED.updated_by,updated_at=now(),validated_at=now()`,
          [request.user.tenantId, key, JSON.stringify(data), request.user.id]);
        return { step: key, data };
      });
      if (key === "portal") forgetPortalRules(request.user.tenantId!);
      return saved;
    } catch (error) {
      if (missingTable(error)) throw new ServiceUnavailableException("Company setup storage needs its workspace database update.");
      throw error;
    }
  }

  private async validatePayCycle(client: import("pg").PoolClient, tenant: string, data: Record<string, unknown>) {
    const days = data.work_days;
    if (!Array.isArray(days) || days.length === 0) throw new BadRequestException("Choose at least one working day.");
    const lockValue = await this.options.selectedName(client, tenant, "pay-cycle", "inputs_lock", data.inputs_lock);
    const payValue = await this.options.selectedName(client, tenant, "pay-cycle", "pay_day", data.pay_day);
    const periodValue = await this.options.selectedName(client, tenant, "pay-cycle", "pay_period", data.pay_period);
    const lockDay = Number.parseInt(String(lockValue), 10);
    if (!Number.isInteger(lockDay) || lockDay < 1 || lockDay > 31)
      throw new BadRequestException("Choose a valid input lock day.");
    if (!String(periodValue).trim())
      throw new BadRequestException("Choose a pay period.");
    const firstRun = String(data.first_pay_run ?? "");
    const generated = /^generated-(\d{4})-(0[1-9]|1[0-2])$/.exec(firstRun);
    const legacyIsoMonth = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(firstRun);
    const legacyMonth = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})$/i.exec(firstRun);
    if (!generated && !legacyIsoMonth && !legacyMonth) throw new BadRequestException("Choose a valid first pay-run month.");
    const month = generated ? Number(generated[2]) : legacyIsoMonth ? Number(legacyIsoMonth[2]) :
      new Date(`${legacyMonth![1]} 1, ${legacyMonth![2]}`).getMonth() + 1;
    const year = generated ? Number(generated[1]) : legacyIsoMonth ? Number(legacyIsoMonth[1]) : Number(legacyMonth![2]);
    const monthEnd = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (lockDay > monthEnd) throw new BadRequestException("The input lock day falls outside the selected pay period.");
    const payDayMatch = /^(\d{1,2})(?:st|nd|rd|th) of next month$/i.exec(String(payValue));
    if (payValue !== "Last working day" && (!payDayMatch || Number(payDayMatch[1]) < 1 || Number(payDayMatch[1]) > 31))
      throw new BadRequestException("Choose a pay day from the active pay-day options.");
    if (payDayMatch && Number(payDayMatch[1]) > new Date(Date.UTC(year, month + 1, 0)).getUTCDate())
      throw new BadRequestException("The selected pay day falls outside the next month.");
    const weekdays = new Set(await Promise.all(days.map(async (day) =>
      String(await this.options.selectedName(client,tenant,"pay-cycle","work_days",day)).slice(0,3).toUpperCase())));
    const lockDate = Date.UTC(year,month-1,lockDay);
    let payDate: number;
    if (payValue === "Last working day") {
      const lastWorkDay = Array.from({length:monthEnd},(_,index)=>new Date(Date.UTC(year,month-1,index+1)))
        .filter((date)=>weekdays.has(["SUN","MON","TUE","WED","THU","FRI","SAT"][date.getUTCDay()]!))
        .at(-1);
      if (!lastWorkDay) throw new BadRequestException("Choose a valid work-week before setting the last working day as pay day.");
      payDate = lastWorkDay.getTime();
    } else {
      const payDayNumber = Number(payDayMatch![1]);
      payDate = Date.UTC(year,month,payDayNumber);
    }
    if (payDate < lockDate)
      throw new BadRequestException("The pay day must be on or after the selected input lock day.");
  }

  private async validateYtdImport(client: import("pg").PoolClient, tenant: string, data: Record<string, unknown>) {
    const stored = await client.query<{ data: Record<string, unknown> }>(
      "SELECT data FROM core_company_setup_settings WHERE tenant_id=$1 AND step_key='details'", [tenant]);
    const details = stored.rows[0]?.data ?? {};
    const history = await this.options.selectedName(client, tenant, "details", "payroll_history", details.payroll_history);
    if (history === "First payroll will be on ZefoHR") return;
    const lastMonth = monthNumber(details.last_month_paid);
    if (lastMonth === null)
      throw new BadRequestException("Choose the last month paid elsewhere in Company details first.");
    const firstMonth = monthNumber(data.covered_from);
    if (firstMonth === null) throw new BadRequestException("Choose the first month covered.");
    // The tax year runs from April to March.
    const yearStart = lastMonth - ((lastMonth % 12) + 9) % 12;
    if (firstMonth < yearStart || firstMonth > lastMonth)
      throw new BadRequestException("The first month covered must be in the same tax year as the last month paid, and not after it.");
    const active = await client.query<{ id: string; master_key: string }>(
      `SELECT id,master_key FROM core_company_setup_option_masters
       WHERE master_key LIKE 'company-setup:ytd-import:%' AND is_active=true
         AND (tenant_id IS NULL OR tenant_id=$1)`, [tenant]);
    const allowed = (field: string, value: unknown) => active.rows.some((row) =>
      row.id === value && row.master_key === `company-setup:ytd-import:${field}`);
    if (!allowed("source", data.source)) throw new BadRequestException("Choose where the year-to-date figures come from.");
    if (!Array.isArray(data.figures) || !data.figures.length || !data.figures.every((figure) => allowed("figures", figure)))
      throw new BadRequestException("Choose at least one year-to-date figure from the list.");
    if (!allowed("mismatch_rule", data.mismatch_rule))
      throw new BadRequestException("Choose what happens when the totals do not match.");
  }

  private async validateLocations(client: import("pg").PoolClient, tenant: string, data: Record<string, unknown>) {
    const locations = await client.query<{ id: string; state: string | null }>(
      "SELECT id,state FROM core_locations WHERE tenant_id=$1 AND archived_at IS NULL ORDER BY id",
      [tenant],
    );
    if (!locations.rowCount) throw new BadRequestException("Add at least one work location before saving location setup.");
    const extras = data.by_location;
    if (extras && typeof extras === "object" && !Array.isArray(extras)) {
      const known = new Set(locations.rows.map((location) => location.id));
      for (const id of Object.keys(extras)) if (!known.has(id))
        throw new BadRequestException("A location selection is no longer available. Reload the step and try again.");
    }
    if (locations.rows.some((location) => !location.state?.trim()))
      throw new BadRequestException("Set a state for every active work location before saving.");
  }

  private async validateSalaryTemplateWages(client: import("pg").PoolClient, tenant: string, data: Record<string, unknown>) {
    const id = String(data.salary_template_id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
      throw new BadRequestException("Select a salary template from the active salary-template master.");
    const structure = await client.query(
      `SELECT id,company_id,status,effective_from,effective_to
       FROM core_salary_structures WHERE tenant_id=$1 AND id=$2 AND status='active'
         AND (effective_from IS NULL OR effective_from<=current_date)
         AND (effective_to IS NULL OR effective_to>=current_date)`,
      [tenant, id],
    );
    if (!structure.rowCount) throw new BadRequestException("Choose an active, currently effective salary template.");
    if (data.salary_company_id && String(structure.rows[0]!.company_id) !== String(data.salary_company_id))
      throw new BadRequestException("The selected salary template belongs to a different company.");
    const annualCtc = Number(data.test_annual_ctc);
    if (!Number.isFinite(annualCtc) || annualCtc <= 0)
      throw new BadRequestException("Enter an annual CTC to check this salary template against the 50% wage rule.");
    const lines = await client.query(
      `SELECT c.code AS component_code,c.name AS component_name,c.component_type,
              c.counts_as_wages,l.calculation_method,l.fixed_monthly_amount,
              l.percent_of_ctc,l.formula,c.rounding_rule
       FROM core_salary_structure_lines l
       JOIN core_pay_components c ON c.tenant_id=l.tenant_id AND c.id=l.pay_component_id
       WHERE l.tenant_id=$1 AND l.salary_structure_id=$2
       ORDER BY l.display_order`,
      [tenant, id],
    );
    if (!lines.rowCount) throw new BadRequestException("The selected salary template has no components to validate.");
    let breakdown: ReturnType<typeof calculateSalaryBreakdown>;
    try {
      breakdown = calculateSalaryBreakdown(annualCtc, lines.rows as Parameters<typeof calculateSalaryBreakdown>[1]);
    } catch {
      throw new BadRequestException("The selected salary template cannot be calculated. Review its component formulas.");
    }
    if (breakdown.over_allocated)
      throw new BadRequestException("The selected salary template allocates more than its annual CTC.");
    const byCode = new Map(lines.rows.map((line) => [String(line.component_code).toLowerCase(), line]));
    const earnings = breakdown.lines.filter((line) => line.component_type === "earning");
    const total = earnings.reduce((sum, line) => sum + Number(line.monthly_amount), 0);
    const excluded = earnings.reduce((sum, line) =>
      byCode.get(line.component_code.toLowerCase())?.counts_as_wages === true ? sum : sum + Number(line.monthly_amount), 0);
    if (total > 0 && excluded / total > 0.5 + 1e-9)
      throw new BadRequestException("Excluded components exceed 50% of this salary template’s earnings. Review the wage classifications.");
  }
}
