import PgBoss from "pg-boss";

export function queueConstructionSql() {
  const sql = PgBoss.getConstructionPlans("pgboss");
  const createSchema = /CREATE SCHEMA IF NOT EXISTS pgboss\s*;/;
  if (!createSchema.test(sql)) {
    throw new Error("pg-boss construction SQL changed. Review queue bootstrap before proceeding.");
  }
  // PostgreSQL checks database CREATE even when IF NOT EXISTS finds a schema.
  // Operators pre-create pgboss for the app role; it needs only schema-level
  // CREATE, not the ability to create arbitrary database schemas.
  return sql.replace(createSchema, "");
}
