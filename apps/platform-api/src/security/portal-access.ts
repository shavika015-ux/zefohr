import type { TenantPoolManager } from "../database/tenant-pool-manager.js";
import { loadPortalRules, type PortalRules } from "../hrms/payroll/portal-rules.js";

type Person = { role: string; activeRoleCode: string | null; permissionCodes: string[] };
export type PortalAccess = {
  /** The company turned the employee portal off and this login has no other work here. */
  closed: boolean;
  leave_attendance: boolean;
};

const requestCodes = new Set(["hrms.attendance.punch", "hrms.attendance.correct", "hrms.leave.request"]);
export const PORTAL_CLOSED_MESSAGE = "Your company has turned off the employee portal. Contact HR.";

/** HR, payroll and owner roles keep their access; only employee and manager logins follow the switches. */
export const followsPortalSwitches = (role: string) => role === "employee" || role === "manager";

/** Applies company setup step 11 to one signed-in person. */
export function applyPortalRules(rules: Pick<PortalRules, "portal_enabled" | "leave_attendance">, person: Person): { permissionCodes: string[]; portal: PortalAccess } {
  // An employee-type role that also has the directory does HR work, so it is not only self-service.
  const selfServiceOnly = person.role === "employee" &&
    (person.activeRoleCode === "employee" || !person.permissionCodes.includes("hrms.employees.view"));
  const closed = !rules.portal_enabled && selfServiceOnly;
  const leaveAttendance = rules.portal_enabled && rules.leave_attendance;
  return {
    permissionCodes: closed ? [] : person.permissionCodes.filter((code) =>
      (leaveAttendance || !requestCodes.has(code)) && (rules.portal_enabled || code !== "hrms.payroll.self_view")),
    portal: { closed, leave_attendance: leaveAttendance },
  };
}

/** Signing in, signing out and the person's own login details stay available on a closed portal. */
export const allowedWhenClosed = (url: string) => /^\/(?:api\/v1\/)?auth\//.test(url.split("?")[0]!);

const kept = new Map<string, { until: number; rules: PortalRules }>();
const KEEP_MS = 5_000;
export const forgetPortalRules = (tenantId: string) => { kept.delete(tenantId); };

/** Every employee request needs these, so they are kept for a few seconds. */
export async function portalRulesFor(pools: Pick<TenantPoolManager, "poolForTenant">, tenantId: string): Promise<PortalRules> {
  const saved = kept.get(tenantId);
  if (saved && saved.until > Date.now()) return saved.rules;
  const { pool } = await pools.poolForTenant(tenantId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
    const rules = await loadPortalRules(client, tenantId);
    await client.query("COMMIT");
    if (kept.size >= 1000) kept.clear();
    kept.set(tenantId, { until: Date.now() + KEEP_MS, rules });
    return rules;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
