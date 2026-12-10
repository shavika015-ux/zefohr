import { createHash } from "node:crypto";

export const legalEntityMigration = "013_hrms_legal_entity_boundaries";
export const companyLinkedTables = [
  "core_departments", "core_designations", "core_locations", "core_employees",
] as const;

/** Counts only: do not export employee details, registration numbers or addresses. */
export function buildLegalEntityPreview(input: {
  migrationSql: string;
  migrationApplied: boolean;
  companyCount: number;
  rowCounts: Record<typeof companyLinkedTables[number], { total: number; assigned: number }>;
}) {
  return {
    migration: legalEntityMigration,
    migration_sha256: createHash("sha256").update(input.migrationSql).digest("hex"),
    migration_applied: input.migrationApplied,
    existing_legal_entities: input.companyCount,
    existing_records: input.rowCounts,
    proposed_legacy_assignments: [],
    company_seed_writes: 0,
    shared_database_writes: 0,
    seed_policy: input.companyCount > 0
      ? "Skip draft company seeds because legal entities already exist."
      : "Future company seeding may offer two unassigned draft slots only after approval; no legal names, registrations or subsidiary relationship will be inferred.",
    requires_approval: !input.migrationApplied,
    compatibility: "Retain tenant-wide codes and names; mapped sources require same-company mapped targets. Unassigned legacy records remain unchanged.",
  };
}
