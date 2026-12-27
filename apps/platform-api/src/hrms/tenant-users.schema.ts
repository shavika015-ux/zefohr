import { z } from "zod";
import { HRMS_PERMISSIONS } from "../security/hrms-role-catalog.js";

export const tenantUsersListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(512).optional(),
  search: z.string().trim().max(100).optional(),
}).strict();

const assignableRole = z.enum(["hr_admin", "payroll_admin", "manager", "employee"]);
const roleCode = z.string().trim().min(3).max(120).regex(/^[a-z0-9_-]+$/);
const assignableRoleCodes = z.array(roleCode)
  .min(1).max(20)
  .refine((codes) => new Set(codes).size === codes.length, "Choose each role only once.");
const assignablePermissionCodes = new Set(
  HRMS_PERMISSIONS
    .map((permission) => permission.code)
    .filter((code) => code !== "hrms.users.manage" && code !== "hrms.roles.manage"),
);
const userPermissionCodes = z.array(z.string().trim().min(3).max(120)).max(100)
  .refine((codes) => new Set(codes).size === codes.length, "Choose each permission only once.")
  .refine((codes) => codes.every((code) => assignablePermissionCodes.has(code)),
    "User assignments cannot include system user or role administration.");

export const tenantUserInviteSchema = z.object({
  full_name: z.string().trim().min(1).max(160),
  email: z.string().trim().email().max(254),
  role: assignableRole.optional(),
  role_codes: assignableRoleCodes.optional(),
  permission_codes: userPermissionCodes.optional(),
  // Omitted means every location.
  location_ids: z.array(z.string().uuid()).min(1).max(200)
    .refine((ids) => new Set(ids).size === ids.length, "Choose each location only once.").optional(),
}).strict().refine((value) => Boolean(value.role || value.role_codes?.length),
  "Choose at least one assignable role.");

export const tenantUserUpdateSchema = z.object({
  // "admin" remains editable for existing accounts, but new invitations use
  // explicit HR or Payroll administrator roles.
  role: z.enum(["admin", "hr_admin", "payroll_admin", "manager", "employee"]).optional(),
  role_codes: assignableRoleCodes.optional(),
  status: z.enum(["active", "disabled"]).optional(),
}).strict().refine(
  (value) => Object.keys(value).length > 0,
  "Provide a role or status change.",
).refine(
  (value) => !(value.role && value.role_codes),
  "Choose either a single legacy role or multiple role assignments, not both.",
);

const recordScope = z.enum(["own", "team", "all"]);

export const tenantRolePermissionsSchema = z.object({
  record_scope: recordScope.optional(),
  permission_codes: z.array(z.string().trim().min(3).max(120)).max(100),
}).strict();

export const customRoleCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  record_scope: recordScope.optional(),
  base_role: z.enum(["hr_admin", "payroll_admin", "manager", "employee"]),
  permission_codes: z.array(z.string().trim().min(3).max(120)).max(100),
}).strict();

export const customRoleUpdateSchema = customRoleCreateSchema;

export const tenantUserAccessSchema = z.object({
  permission_codes: userPermissionCodes,
}).strict();

export type TenantUsersListQuery = z.infer<typeof tenantUsersListSchema>;
export type TenantUserInvite = z.infer<typeof tenantUserInviteSchema>;
export type TenantUserUpdate = z.infer<typeof tenantUserUpdateSchema>;
export type TenantRolePermissions = z.infer<typeof tenantRolePermissionsSchema>;
export type CustomRoleCreate = z.infer<typeof customRoleCreateSchema>;
export type CustomRoleUpdate = z.infer<typeof customRoleUpdateSchema>;
export type TenantUserAccess = z.infer<typeof tenantUserAccessSchema>;
