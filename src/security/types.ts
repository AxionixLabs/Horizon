import type { ApiPrincipal } from "../core/http-routes.js";

export const ROLE_KEYS = ["super_admin", "admin", "member"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PERMISSION_KEYS = [
  "management:read", "task:create", "task:delete", "task:progress:write", "task:stage:correct", "task:status:write", "task:assignees:write",
  "task:content:write", "task:evidence:upload", "task:reorder", "project:manage",
  "settings:read", "settings:write", "report:read", "report:generate", "report:sign", "report:delete", "report:rules:write",
  "weekly-report:read", "weekly-report:operate", "identity:manage", "group:manage", "audit:read",
  "notification:manage",
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const RESTRICTED_ROLE_PERMISSIONS = new Set<PermissionKey>([
  "task:create", "task:delete", "task:progress:write", "task:assignees:write", "project:manage", "settings:read", "settings:write", "notification:manage", "report:sign", "report:rules:write",
]);

const memberPermissions: readonly PermissionKey[] = ["management:read", "report:read", "task:status:write"];
const adminPermissions: readonly PermissionKey[] = [
  ...memberPermissions, "task:create", "task:delete", "task:progress:write", "task:assignees:write", "task:reorder", "task:content:write", "task:evidence:upload",
  "project:manage", "settings:read", "settings:write", "report:generate", "report:sign", "report:rules:write", "notification:manage",
];

export function rolePermissions(roles: readonly string[]): PermissionKey[] {
  const values = new Set<PermissionKey>();
  const source = roles.includes("super_admin") ? PERMISSION_KEYS
    : roles.includes("admin") ? adminPermissions : roles.includes("member") ? memberPermissions : [];
  for (const permission of source) values.add(permission);
  return [...values];
}

export function hasPermission(principal: ApiPrincipal | undefined, permission: string): boolean {
  if (!principal) return false;
  if (["identity:manage", "group:manage", "task:stage:correct", "report:delete"].includes(permission) && !principal.roles.includes("super_admin")) return false;
  if (RESTRICTED_ROLE_PERMISSIONS.has(permission as PermissionKey)
    && !principal.roles.some(role => role === "admin" || role === "super_admin")) return false;
  return principal.permissions.includes(permission);
}

/** Role administration and exceptional stage corrections cannot be delegated through a group. */
export const GROUP_PERMISSION_KEYS = PERMISSION_KEYS.filter(value => !["identity:manage", "group:manage", "task:stage:correct", "report:delete"].includes(value));

export function isRole(value: unknown): value is RoleKey {
  return typeof value === "string" && (ROLE_KEYS as readonly string[]).includes(value);
}

export function isPermission(value: unknown): value is PermissionKey {
  return typeof value === "string" && (PERMISSION_KEYS as readonly string[]).includes(value);
}
