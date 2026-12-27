import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const connectionString = process.env.TRIAL_MIGRATION_DATABASE_URL;
if (!connectionString) {
  throw new Error("TRIAL_MIGRATION_DATABASE_URL must be set to run tenant migrations.");
}
const runtimeConnectionString = process.env.TRIAL_DATABASE_URL;
if (!runtimeConnectionString) {
  throw new Error("TRIAL_DATABASE_URL must be set to validate the tenant migration target.");
}
const appRole = process.env.TRIAL_APP_ROLE;
if (!appRole || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(appRole)) {
  throw new Error("TRIAL_APP_ROLE must name the non-owner trial application database role.");
}
function endpointKey(value: string) {
  const parsed = new URL(value);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error();
  return [
    parsed.hostname.toLowerCase().replace(/-pooler(?=\.|$)/, ""),
    parsed.port || "5432",
    decodeURIComponent(parsed.pathname),
  ].join("|");
}
try {
  if (endpointKey(connectionString) !== endpointKey(runtimeConnectionString)) {
    throw new Error("Tenant migration and runtime URLs target different databases.");
  }
} catch {
  throw new Error("Tenant database URL format or target could not be safely validated.");
}
const migrationDir = join(dirname(fileURLToPath(import.meta.url)), "tenant-migrations");
const migrationFiles = (await readdir(migrationDir))
  .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
  .sort();
if (!migrationFiles.length) throw new Error("No tenant migrations were found.");
const pool = new Pool({
  connectionString,
  max: 1,
  application_name: "zefohr-tenant-migrator",
});
const runtimePool = new Pool({
  connectionString: runtimeConnectionString,
  max: 1,
  application_name: "zefohr-tenant-runtime-validation",
});

try {
  const client = await pool.connect();
  let currentStep = "validate_connection_identity";
  try {
    const [migrationIdentity, runtimeIdentity] = await Promise.all([
      client.query<{ database_name: string; role_name: string }>(
        "SELECT current_database() AS database_name,current_user AS role_name",
      ),
      runtimePool.query<{ database_name: string; role_name: string }>(
        "SELECT current_database() AS database_name,current_user AS role_name",
      ),
    ]);
    if (
      migrationIdentity.rows[0]?.database_name !== runtimeIdentity.rows[0]?.database_name ||
      runtimeIdentity.rows[0]?.role_name !== appRole ||
      migrationIdentity.rows[0]?.role_name === runtimeIdentity.rows[0]?.role_name
    ) {
      throw new Error("Tenant migration and runtime connection identities are not safely separated.");
    }
    await client.query("BEGIN");
    for (const file of migrationFiles) {
      currentStep = `apply_${file.replace(/\.sql$/, "")}`;
      await client.query(await readFile(join(migrationDir, file), "utf8"));
    }
    currentStep = "verify_runtime_role";
    const role = await client.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      owns_table: boolean;
    }>(
      `SELECT r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,
        EXISTS(
          SELECT 1 FROM pg_class c
          JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p')
              AND (c.relname LIKE 'core_%' OR c.relname LIKE 'attendance_%' OR c.relname LIKE 'leave_%' OR c.relname LIKE 'payroll_%' OR c.relname LIKE 'recruitment_%')
            AND pg_has_role(r.oid,c.relowner,'USAGE')
        ) AS owns_table
       FROM pg_roles r WHERE r.rolname=$1`,
      [appRole],
    );
    if (
      !role.rowCount ||
      role.rows[0].rolsuper ||
      role.rows[0].rolbypassrls ||
      role.rows[0].rolcreatedb ||
      role.rows[0].rolcreaterole ||
      role.rows[0].owns_table
    ) {
      throw new Error("Trial app role must be a non-superuser, non-owner, and must not BYPASSRLS.");
    }
    currentStep = "grant_runtime_access";
    await client.query(`GRANT USAGE ON SCHEMA public TO "${appRole}"`);
    await client.query(`GRANT SELECT ON platform_tenant_schema_migrations TO "${appRole}"`);
    await client.query(
      `GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE
        core_departments,core_designations,core_locations,core_employees,
        core_employment_history,core_employee_documents,core_employee_pay_ctc,
        core_employee_payroll_adjustments,core_onboarding_tasks,
        core_offboarding_cases,core_offboarding_tasks,core_work_settings,core_holidays,core_shifts,
        core_leave_types,core_employee_leave_balances,core_leave_balance_adjustments,
        core_leave_request_events,
        core_pay_groups,core_pay_components,
         attendance_records,attendance_correction_requests,leave_requests,core_employee_detail_sections,
         core_document_types,
          core_hr_countries,core_hr_states,core_hr_cities,core_hr_banks,core_approval_workflows,
          payroll_runs,payroll_entries,recruitment_candidates,
          core_attendance_requests,core_attendance_daily_results,
          core_attendance_month_closures,core_attendance_month_employee_totals
       TO "${appRole}"`,
    );
    await client.query(
      `GRANT SELECT,INSERT,UPDATE ON TABLE
        core_employee_tax_declarations,core_hrms_notifications
       TO "${appRole}"`,
    );
    await client.query(
      `REVOKE DELETE ON TABLE core_payroll_periods,core_payroll_configuration_masters FROM "${appRole}"`,
    );
    await client.query(`REVOKE DELETE ON TABLE core_employee_detail_sections FROM "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_document_types FROM "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_hr_countries,core_hr_states,core_hr_cities,core_hr_banks,core_approval_workflows FROM "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE recruitment_candidates FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_reporting_types,core_employee_reporting_relationships TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_locations,core_reporting_types,core_employee_reporting_relationships FROM "${appRole}"`);
    // Keep the trial role's existing column restrictions intact while exposing
    // only the new designation fields needed by the approved extension.
    await client.query(
      `GRANT SELECT (company_id,code,grade_id,band_id,job_family_id,department_id,reporting_designation_id,is_managerial,is_active)
       ON core_designations TO "${appRole}"`,
    );
    await client.query(
      `GRANT INSERT (company_id,code,grade_id,band_id,job_family_id,department_id,reporting_designation_id,is_managerial)
       ON core_designations TO "${appRole}"`,
    );
    await client.query(
      `GRANT UPDATE (code,grade_id,band_id,job_family_id,department_id,reporting_designation_id,is_managerial)
       ON core_designations TO "${appRole}"`,
    );
    await client.query(
      `REVOKE UPDATE,DELETE ON TABLE core_leave_request_events FROM "${appRole}"`,
    );
    await client.query(`REVOKE ALL ON TABLE
      core_attendance_requests,core_attendance_daily_results,
      core_attendance_month_closures,core_attendance_month_employee_totals
      FROM "${appRole}"`);
    // Legal entities are soft-deactivated, never deleted by the application.
    await client.query(
      `GRANT SELECT,INSERT,UPDATE ON TABLE core_legal_entities TO "${appRole}"`,
    );
    await client.query(`REVOKE DELETE ON TABLE core_legal_entities FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_company_setup_settings TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_company_setup_secrets TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_company_setup_option_masters TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_company_setup_option_masters FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_minimum_wage_rates TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_minimum_wage_rates FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE core_master_audit TO "${appRole}"`);
    await client.query(`REVOKE UPDATE,DELETE ON TABLE core_master_audit FROM "${appRole}"`);
    await client.query(`GRANT SELECT ON TABLE core_master_action_permissions TO "${appRole}"`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE ON TABLE core_master_action_permissions FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_business_units,core_job_families,core_grades,core_bands TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_business_units,core_job_families,core_grades,core_bands FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_cost_centers TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_cost_centers FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE core_master_seed_claims TO "${appRole}"`);
    await client.query(`REVOKE UPDATE,DELETE ON TABLE core_master_seed_claims FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE core_designation_catalogue_entries TO "${appRole}"`);
    await client.query(`REVOKE UPDATE,DELETE ON TABLE core_designation_catalogue_entries FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE core_document_type_seed_claims TO "${appRole}"`);
    await client.query(`REVOKE UPDATE,DELETE ON TABLE core_document_type_seed_claims FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE
      core_employee_categories,core_education_levels,core_qualifications,
      core_specializations,core_institutions,core_skills,
      core_employee_relationship_types,core_separation_reasons,core_asset_types,
      core_document_checklist_templates,core_holiday_calendars
      TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE core_tenant_master_seed_claims TO "${appRole}"`);
    await client.query(`REVOKE UPDATE,DELETE ON TABLE core_tenant_master_seed_claims FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,DELETE ON TABLE core_holiday_calendar_locations TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_weekly_off_policies,core_shift_rosters TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,DELETE ON TABLE core_weekly_off_policy_locations TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE core_leave_type_scopes TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_attendance_requests TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE attendance_punch_events TO "${appRole}"`);
    await client.query(`REVOKE UPDATE,DELETE ON TABLE attendance_punch_events FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE core_attendance_daily_results TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT ON TABLE core_attendance_month_closures,core_attendance_month_employee_totals TO "${appRole}"`);
    await client.query(`GRANT EXECUTE ON FUNCTION ensure_attendance_month_open(jsonb) TO "${appRole}"`);
    await client.query(`GRANT EXECUTE ON FUNCTION guard_locked_attendance_month() TO "${appRole}"`);
    await client.query(`GRANT EXECUTE ON FUNCTION invalidate_attendance_results_for(jsonb) TO "${appRole}"`);
    await client.query(`GRANT EXECUTE ON FUNCTION invalidate_changed_attendance_sources() TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE
      core_employee_profile_extras,core_workspace_posts,core_projects,core_timesheets,recruitment_openings
      TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE
      core_employee_profile_extras,core_workspace_posts,core_projects,core_timesheets,recruitment_openings
      FROM "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,DELETE ON TABLE core_time_entries,recruitment_saved_openings TO "${appRole}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON TABLE core_profile_change_requests TO "${appRole}"`);
    await client.query(`REVOKE DELETE ON TABLE core_profile_change_requests FROM "${appRole}"`);
    currentStep = "commit";
    await client.query("COMMIT");
    console.log(`Applied ${migrationFiles.length} tenant migrations through ${migrationFiles.at(-1)}.`);
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Preserve the original failure. */ }
    (error as { migrationStep?: string }).migrationStep = currentStep;
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  const code = (error as { code?: string })?.code;
  const step = (error as { migrationStep?: string })?.migrationStep ?? "connect_or_validate";
  console.error(`Tenant migrations failed at ${step} (${code && /^[A-Z0-9]+$/.test(code) ? code : "configuration_or_migration_error"}).`);
  process.exitCode = 1;
} finally {
  await Promise.all([pool.end(), runtimePool.end()]);
}
