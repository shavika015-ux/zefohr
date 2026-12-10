import { BadRequestException } from "@nestjs/common";
import type { PoolClient } from "pg";

/** Server-owned identifiers only. NULL denotes the unassigned scope, never all companies. */
export const referenceResources = {
  departments: { table: "core_departments", label: "name", active: "archived_at IS NULL", dated: true },
  employees: { table: "core_employees", label: "full_name", active: "status='active'", dated: false },
  "business-units": { table: "core_business_units", label: "name", active: "status='active'", dated: true },
  "cost-centers": { table: "core_cost_centers", label: "name", active: "status='active'", dated: true },
} as const;
export type ReferenceResource = keyof typeof referenceResources;
export type CompanyReference = { field: string; resource: ReferenceResource; label: string };
export async function validateReferenceLinks(
  client: PoolClient, tenantId: string, input: Record<string, unknown>,
  references: readonly CompanyReference[], previous?: Record<string, unknown>,
) {
  for (const link of references) {
    const id = input[link.field];
    if (id == null) continue;
    // Historical assignments survive target archival. New/changed/reactivated assignments do not.
    if (previous && previous[link.field] === id &&
        !(previous.status !== "active" && input.status === "active")) continue;
    const resource = referenceResources[link.resource];
    const found = await client.query(
      `SELECT id FROM ${resource.table} WHERE tenant_id=$1 AND id=$2
       AND company_id IS NOT DISTINCT FROM $3::uuid AND ${resource.active}
       ${resource.dated ? "AND (effective_from IS NULL OR effective_from<=CURRENT_DATE) AND (effective_to IS NULL OR effective_to>=CURRENT_DATE)" : ""}
       FOR SHARE`, [tenantId, id, input.company_id ?? null],
    );
    if (!found.rowCount) throw new BadRequestException(`Choose an active, currently valid ${link.label} in the same company or unassigned scope.`);
  }
}
