import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.PARENT_MIGRATION_DATABASE_URL;
if (!connectionString) {
  throw new Error("Set PARENT_MIGRATION_DATABASE_URL before seeding platform data.");
}

const enableMockPlanCatalog = process.env.ENABLE_MOCK_PLAN_CATALOG === "true";
if (enableMockPlanCatalog && process.env.NODE_ENV === "production") {
  throw new Error("The mock plan catalog cannot be enabled in production.");
}

const pool = new Pool({ connectionString, max: 1, application_name: "zefohr-platform-seed" });
const modules = [
  { code: "hrms_core", name: "HRMS Core", dependsOn: [] },
  { code: "attendance", name: "Attendance", dependsOn: ["hrms_core"] },
  { code: "leave", name: "Leave", dependsOn: ["hrms_core"] },
  { code: "payroll", name: "Payroll", dependsOn: ["hrms_core", "attendance"] },
  { code: "recruitment", name: "Recruitment", dependsOn: ["hrms_core"] },
];

try {
  await pool.query("BEGIN");
  for (const module of modules) {
    await pool.query(
      `INSERT INTO modules(code,name,depends_on,manifest)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(code) DO UPDATE SET
         name=EXCLUDED.name,
         depends_on=EXCLUDED.depends_on,
         manifest=modules.manifest || EXCLUDED.manifest`,
      [module.code, module.name, module.dependsOn, JSON.stringify({ seeded: true })],
    );
  }

  // Development snapshot of the website pricing master. Marketing suite codes
  // beyond the three enabled platform modules are not granted by this catalog.
  const plans = [
    {
      code: "trial",
      name: "Trial",
      description: "A 14-day trial with all current HRMS modules for up to 20 employees.",
      days: 14,
      recommended: false,
      monthlyAmountMinor: null,
      annualAmountMinor: null,
      taxBasisPoints: 0,
      modules: ["hrms_core", "attendance", "leave", "payroll", "recruitment"],
      limits: { user_limit: null, employee_limit: 20 },
    },
    {
      code: "starter",
      name: "Starter",
      description: "The essentials to get your HR in order.",
      days: 0,
      recommended: false,
      monthlyAmountMinor: 4_900,
      annualAmountMinor: 46_800,
      taxBasisPoints: 0,
      modules: ["hrms_core", "attendance", "leave", "payroll", "recruitment"],
      limits: { user_limit: null },
    },
    {
      code: "growth",
      name: "Growth",
      description: "More possibilities for ambitious teams.",
      days: 0,
      recommended: true,
      monthlyAmountMinor: 9_900,
      annualAmountMinor: 94_800,
      taxBasisPoints: 0,
      modules: ["hrms_core", "attendance", "leave", "payroll", "recruitment"],
      limits: { user_limit: null },
    },
    {
      code: "enterprise",
      name: "Enterprise",
      description: "The complete platform, tailored to you.",
      days: 0,
      recommended: false,
      monthlyAmountMinor: null,
      annualAmountMinor: null,
      taxBasisPoints: 0,
      modules: ["hrms_core", "attendance", "leave", "payroll", "recruitment"],
      limits: { user_limit: null },
    },
  ];
  for (const plan of plans) {
    const values = [
      plan.code,
      plan.name,
      plan.description,
      plan.days,
      plan.recommended,
      plan.monthlyAmountMinor,
      plan.annualAmountMinor,
      plan.taxBasisPoints,
      JSON.stringify(plan.limits),
    ];
    if (enableMockPlanCatalog) {
      await pool.query(
        `INSERT INTO plans
          (code,name,description,trial_days,recommended,monthly_amount_minor,
           annual_amount_minor,tax_basis_points,currency,limits,is_active)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,'INR',$9::jsonb,true)
         ON CONFLICT(code) DO UPDATE SET
           name=EXCLUDED.name,
           description=EXCLUDED.description,
           trial_days=EXCLUDED.trial_days,
           recommended=EXCLUDED.recommended,
           monthly_amount_minor=EXCLUDED.monthly_amount_minor,
           annual_amount_minor=EXCLUDED.annual_amount_minor,
           tax_basis_points=EXCLUDED.tax_basis_points,
           currency=EXCLUDED.currency,
           limits=EXCLUDED.limits,
           is_active=true,
           updated_at=now()`,
        values,
      );
    } else {
      await pool.query(
        `INSERT INTO plans
          (code,name,description,trial_days,recommended,monthly_amount_minor,
           annual_amount_minor,tax_basis_points,currency,limits,is_active)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,'INR',$9::jsonb,false)
         ON CONFLICT(code) DO NOTHING`,
        values,
      );
    }
  }

  for (const plan of plans) {
    for (const moduleCode of plan.modules) {
      await pool.query(
        `INSERT INTO plan_modules(plan_code,module_code)
         VALUES($1,$2) ON CONFLICT DO NOTHING`,
        [plan.code, moduleCode],
      );
    }
  }
  await pool.query("COMMIT");
  console.log(enableMockPlanCatalog
    ? "Development mock plan catalog enabled; no real payments are collected."
    : "Platform module and plan catalog seeded inactive; use the explicit development mock-plan command to enable test plans.");
} catch (error) {
  await pool.query("ROLLBACK");
  throw error;
} finally {
  await pool.end();
}
