import {
  bigint,
  boolean,
  char,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const modules = pgTable("modules", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  version: text("version").notNull(),
  dependsOn: text("depends_on").array().notNull(),
  manifest: jsonb("manifest").$type<Record<string, unknown>>().notNull(),
  isEnabled: boolean("is_enabled").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const plans = pgTable("plans", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  recommended: boolean("recommended").notNull(),
  trialDays: integer("trial_days").notNull(),
  monthlyAmountMinor: bigint("monthly_amount_minor", { mode: "number" }),
  annualAmountMinor: bigint("annual_amount_minor", { mode: "number" }),
  taxBasisPoints: integer("tax_basis_points"),
  currency: char("currency", { length: 3 }).notNull(),
  limits: jsonb("limits").$type<Record<string, unknown>>().notNull(),
  isActive: boolean("is_active").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const planModules = pgTable(
  "plan_modules",
  {
    planCode: text("plan_code").notNull().references(() => plans.code),
    moduleCode: text("module_code").notNull().references(() => modules.code),
  },
  (table) => [primaryKey({ columns: [table.planCode, table.moduleCode] })],
);

export const platformSchema = { modules, plans, planModules };
