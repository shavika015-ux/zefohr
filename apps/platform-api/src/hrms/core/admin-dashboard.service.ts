import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { PlatformDatabase } from "../../database/platform-database.js";
import { TenantDbService } from "../../database/tenant-db.service.js";

type Actor = { id: string; tenantId: string | null; role: string };
type Settings = Record<string, Record<string, unknown>>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const filled = (value: unknown) => typeof value === "string" && value.trim().length > 0;

/** Read-only company-health figures for the Super Admin dashboard. */
@Injectable()
export class AdminDashboardService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PlatformDatabase) private readonly parentDb: PlatformDatabase,
  ) {}

  async summary(actor: Actor) {
    const tenantId = actor.tenantId;
    if (actor.role !== "owner" || !tenantId) {
      throw new ForbiddenException("Only the Super Admin can view the admin dashboard.");
    }
    const [accounts, workspace] = await Promise.all([this.accounts(tenantId), this.workspace(tenantId)]);
    return { ...accounts, ...workspace };
  }

  private async accounts(tenantId: string) {
    const roles = await this.parentDb.query<{ role: string; total: number }>(
      `SELECT role,count(*)::int AS total FROM users
       WHERE tenant_id=$1 AND role<>'platform_admin' AND status<>'disabled'
       GROUP BY role`,
      [tenantId],
    );
    // An invite exists only once a password-setup link was issued; imported accounts have none.
    const invites = await this.parentDb.query<{ role: string; sent_at: Date | string }>(
      `SELECT u.role,max(o.created_at) AS sent_at
       FROM users u JOIN otp_codes o ON o.user_id=u.id AND o.purpose='password_setup'
       WHERE u.tenant_id=$1 AND u.status='pending'
       GROUP BY u.id,u.role`,
      [tenantId],
    );
    const total = (...codes: string[]) => roles.rows
      .filter((row) => codes.includes(row.role))
      .reduce((sum, row) => sum + Number(row.total), 0);
    const ages = invites.rows.map((row) =>
      Math.max(0, Math.floor((Date.now() - new Date(row.sent_at).getTime()) / 86_400_000)));
    return {
      role_counts: {
        super_admin: total("owner", "admin"),
        hr: total("hr_admin"),
        payroll: total("payroll_admin"),
        managers: total("manager"),
        employees: total("employee"),
      },
      invites: {
        count: invites.rows.length,
        roles: [...new Set(invites.rows.map((row) => row.role))].sort(),
        oldest_days: ages.length ? Math.max(...ages) : null,
      },
    };
  }

  private workspace(tenantId: string) {
    return this.tenantDb.withTenantTransaction(async (client) => {
      const tables = (await client.query<Record<string, boolean>>(
        `SELECT to_regclass('public.core_company_setup_settings') IS NOT NULL AS settings,
                to_regclass('public.core_holiday_calendar_locations') IS NOT NULL AS calendars,
                to_regclass('public.core_salary_structures') IS NOT NULL AS salary,
                to_regclass('public.attendance_correction_requests') IS NOT NULL AS corrections`,
      )).rows[0];

      const settings: Settings = {};
      if (tables?.settings) {
        const saved = await client.query<{ step_key: string; data: unknown }>(
          `SELECT step_key,data FROM core_company_setup_settings
           WHERE tenant_id=$1 AND step_key IN ('locations','esi','pt-lwf')`,
          [tenantId],
        );
        for (const row of saved.rows) settings[row.step_key] = record(row.data);
      }

      const locations = (await client.query<{
        id: string; name: string; state: string | null; professional_tax_applicable: boolean | null;
        staff: number; has_calendar: boolean;
      }>(
        `SELECT l.id,l.name,l.state,l.professional_tax_applicable,
                (SELECT count(*)::int FROM core_employees e
                  WHERE e.tenant_id=l.tenant_id AND e.location_id=l.id AND e.status IN ('active','on_leave')) AS staff,
                ${tables?.calendars ? `(l.holiday_calendar_id IS NOT NULL OR EXISTS (
                  SELECT 1 FROM core_holiday_calendar_locations cl
                  JOIN core_holiday_calendars c ON c.tenant_id=cl.tenant_id AND c.id=cl.calendar_id
                  WHERE cl.tenant_id=l.tenant_id AND cl.location_id=l.id AND c.status='active'
                    AND c.calendar_year=extract(year FROM current_date)))` : "true"} AS has_calendar
         FROM core_locations l
         WHERE l.tenant_id=$1 AND l.archived_at IS NULL
         ORDER BY l.name`,
        [tenantId],
      )).rows;

      const numbers = record(settings.locations?.by_location);
      const esi = record(settings.esi?.by_location);
      const ptStates = record(settings["pt-lwf"]?.by_state);
      const named = (row: { name: string; staff: number }) => ({ name: row.name, staff: Number(row.staff) });
      const missingPtrc = locations.filter((location) => {
        const stateKey = (location.state?.trim() ?? "").replace(/[^A-Za-z0-9]+/g, "_").slice(0, 80);
        return location.professional_tax_applicable !== false
          && record(ptStates[stateKey]).pt_deducted !== "not_levied"
          && !filled(record(numbers[location.id]).ptrc_number);
      }).map(named);
      const missingEsi = locations.filter((location) => {
        const coverage = record(esi[location.id]);
        const outside = String(coverage.implemented ?? "").trim().toLowerCase() === "no";
        return !outside && !filled(coverage.branch_code) && !filled(record(numbers[location.id]).esi_branch_code);
      }).map(named);

      // A request is stuck when its employee has no reporting manager to approve it.
      const stuck = (await client.query<{ requests: number; staff: number }>(
        `SELECT count(*)::int AS requests,count(DISTINCT pending.employee_id)::int AS staff
         FROM (
           SELECT employee_id FROM leave_requests WHERE tenant_id=$1 AND status='pending'
           ${tables?.corrections ? "UNION ALL SELECT employee_id FROM attendance_correction_requests WHERE tenant_id=$1 AND status='pending'" : ""}
         ) pending
         JOIN core_employees e ON e.tenant_id=$1 AND e.id=pending.employee_id
         WHERE e.manager_id IS NULL`,
        [tenantId],
      )).rows[0];

      let salaryPending: number | null = null;
      if (tables?.salary) {
        const result = await client.query<{ total: number }>(
          `SELECT count(*)::int AS total FROM core_employees
           WHERE tenant_id=$1 AND status IN ('active','on_leave') AND salary_structure_id IS NULL`,
          [tenantId],
        );
        salaryPending = Number(result.rows[0]?.total ?? 0);
      }

      return {
        locations: locations.length,
        missing_ptrc: missingPtrc,
        missing_esi: missingEsi,
        missing_calendar: locations.filter((location) => !location.has_calendar).map(named),
        no_approver: { requests: Number(stuck?.requests ?? 0), staff: Number(stuck?.staff ?? 0) },
        salary_pending: salaryPending,
      };
    });
  }
}
