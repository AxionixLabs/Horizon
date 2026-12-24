import type { ApiPrincipal } from "../core/http-routes.js";

export const ROLE_KEYS = ["super_admin", "admin", "member", "guest"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PERMISSION_KEYS = [
  "management:read", "task:create", "task:delete", "task:progress:write", "task:stage:correct", "task:status:write", "task:assignees:write",
  "task:content:write", "task:evidence:upload", "task:reorder", "project:manage",
  "settings:read", "settings:write", "report:read", "report:generate", "report:sign", "report:delete", "report:rules:write",
  "identity:manage", "group:manage", "audit:read",
  "notification:manage", "plants:read", "plants:care", "plants:manage", "overtime:read",
  "assets:read", "assets:borrow", "assets:return", "assets:export", "assets:manage",
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const SUPER_ADMIN_PERMISSIONS = new Set<PermissionKey>([
  "identity:manage", "group:manage", "task:stage:correct", "task:delete", "report:delete",
  "project:manage", "settings:read", "settings:write", "report:rules:write",
]);

export const RESTRICTED_ROLE_PERMISSIONS = new Set<PermissionKey>([
  "task:create", "task:progress:write", "task:assignees:write", "notification:manage", "report:sign",
]);

const guestPermissions: readonly PermissionKey[] = ["assets:read", "assets:borrow", "assets:export"];
const memberPermissions: readonly PermissionKey[] = ["management:read", "report:read", "task:status:write", ...guestPermissions];
const adminPermissions: readonly PermissionKey[] = [
  ...memberPermissions, "assets:return", "assets:manage", "task:create", "task:progress:write", "task:assignees:write", "task:reorder", "task:content:write", "task:evidence:upload",
  "report:generate", "report:sign", "notification:manage",
];

export function rolePermissions(roles: readonly string[]): PermissionKey[] {
  const values = new Set<PermissionKey>();
  if (roles.includes("guest")) return [...guestPermissions];
  const source: readonly PermissionKey[] = roles.includes("super_admin") ? PERMISSION_KEYS
    : roles.includes("admin") ? adminPermissions : roles.includes("member") ? memberPermissions : [];
  for (const permission of source) values.add(permission);
  return [...values];
}

export function hasPermission(principal: ApiPrincipal | undefined, permission: string): boolean {
  if (!principal) return false;
  if (principal.roles.includes("guest") && !guestPermissions.includes(permission as PermissionKey)) return false;
  if (SUPER_ADMIN_PERMISSIONS.has(permission as PermissionKey) && !principal.roles.includes("super_admin")) return false;
  if (RESTRICTED_ROLE_PERMISSIONS.has(permission as PermissionKey)
    && !principal.roles.some(role => role === "admin" || role === "super_admin")) return false;
  return principal.permissions.includes(permission);
}

/** Independent additions only; role and task-ownership rules cannot be reconfigured by groups. */
export const GROUP_PERMISSION_KEYS: readonly PermissionKey[] = ["plants:read", "plants:care", "plants:manage", "overtime:read", "task:reorder", "audit:read", "assets:return", "assets:manage"];

export function isRole(value: unknown): value is RoleKey {
  return typeof value === "string" && (ROLE_KEYS as readonly string[]).includes(value);
}

export function isPermission(value: unknown): value is PermissionKey {
  return typeof value === "string" && (PERMISSION_KEYS as readonly string[]).includes(value);
}
