import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { PlatformDatabase } from "../database/platform-database.js";

type PlatformAdminUser = { id: string; tenantId: string | null; role: string };
type ModuleRow = { code: string; name: string; depends_on: string[]; is_enabled: boolean };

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

  async organisations(user: PlatformAdminUser) {
    requirePlatformAdmin(user);
    const result = await this.database.query(
      `SELECT t.id,t.name,t.slug,t.status,t.created_at,
              s.plan_code,p.name AS plan_name,s.status AS subscription_status,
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
