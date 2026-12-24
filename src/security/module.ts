import { exactPath, ApiRequestBodyError, type ApiRequest, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { LoginRejectedError, SecurityValidationError, SecurityOperationError, type SecurityService } from "./service.js";
import { GROUP_PERMISSION_KEYS } from "./types.js";

const noCache = { "cache-control": "no-store" };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SecurityValidationError("请求内容必须是对象");
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 160, empty = false): string {
  if (typeof value !== "string" || (!empty && !value.trim()) || value.length > max) throw new SecurityValidationError("字段内容无效");
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 500) throw new SecurityValidationError("字段必须是列表，最多 500 项");
  return value;
}
async function api(run: () => Promise<unknown>, status = 200): Promise<ApiResponse> {
  try { return { status, headers: noCache, body: await run() }; }
  catch (error) {
    if (error instanceof SecurityOperationError) return { status: error.status, headers: noCache, body: { error: error.message, code: error.code } };
    if (error instanceof LoginRejectedError) return { status: error.limited ? 429 : 401, headers: noCache, body: { error: error.message } };
    if (error instanceof SecurityValidationError) return { status: 400, headers: noCache, body: { error: error.message } };
    return { status: 503, headers: noCache, body: { error: "认证服务暂不可用，请稍后重试" } };
  }
}
const jsonParser = { maxBytes: 64 * 1024, parse(body: Buffer): unknown {
  try { return JSON.parse(body.toString("utf8")); }
  catch { throw new ApiRequestBodyError(400, "请求内容不是有效 JSON"); }
} };
const matchId = (pattern: RegExp) => (pathname: string) => {
  const match = pattern.exec(pathname);
  return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined;
};
export function createSecurityModule(service: SecurityService): RelayModule {
  return {
    name: "security",
    initialize: () => service.initialize(),
    register({ http }) {
      const cleanups = [
        http.register({ id: "auth.me", method: "GET", match: exactPath("/api/v1/auth/me"), handle: request => ({
          status: 200, headers: noCache, body: request.principal ? {
            user: { id: request.principal.id, username: request.principal.username, displayName: request.principal.displayName, roles: request.principal.roles, ...(request.principal.personnelUserId ? { personnelUserId: request.principal.personnelUserId } : {}), passwordChangeRequired: request.principal.passwordChangeRequired === true },
            permissions: request.principal.permissions, groups: request.principal.groups,
          } : { user: null, permissions: [], groups: [] },
        }) }),
        http.register({ id: "auth.login", method: "POST", bodyParser: jsonParser, match: exactPath("/api/v1/auth/login"), handle: async request => {
          try {
            const value = object(request.body);
            const result = await service.login(text(value.username, 80), text(value.password, 512), request.remoteAddress);
            return { status: 200, headers: { ...noCache, "set-cookie": result.cookie }, body: { user: result.user, permissions: result.principal.permissions, groups: result.principal.groups } };
          } catch (error) {
            if (error instanceof LoginRejectedError) return { status: error.limited ? 429 : 401, headers: noCache, body: { error: error.message } };
            return { status: error instanceof SecurityValidationError ? 400 : 503, headers: noCache, body: { error: error instanceof SecurityValidationError ? error.message : "认证服务暂不可用" } };
          }
        } }),
        http.register({ id: "auth.guest", method: "POST", match: exactPath("/api/v1/auth/guest"), handle: async _request => {
          try {
            const result = await service.guestLogin(_request.remoteAddress);
            return { status: 200, headers: { ...noCache, "set-cookie": result.cookie }, body: { user: result.user, permissions: result.principal.permissions, groups: result.principal.groups } };
          } catch (error) {
            return error instanceof LoginRejectedError
              ? { status: 429, headers: noCache, body: { error: error.message, code: "RATE_LIMITED" } }
              : error instanceof SecurityOperationError
              ? { status: error.status, headers: noCache, body: { error: error.message, code: error.code } }
              : { status: 503, headers: noCache, body: { error: "访客入口暂不可用，请稍后重试" } };
          }
        } }),
        http.register({ id: "auth.logout", method: "POST", access: "authenticated", guestAllowed: true, allowPasswordChangeRequired: true, match: exactPath("/api/v1/auth/logout"), handle: async request => ({ status: 204, headers: { ...noCache, "set-cookie": await service.logout(request) }, body: undefined }) }),
        http.register({ id: "auth.password.change", method: "POST", access: "authenticated", allowPasswordChangeRequired: true, bodyParser: jsonParser, match: exactPath("/api/v1/auth/password"), handle: async request => {
          let cookie: string | undefined;
          const response = await api(async () => {
            const value = object(request.body);
            cookie = await service.changePassword(request.principal!.id, text(value.currentPassword, 512), text(value.newPassword, 512), request.remoteAddress);
          }, 204);
          return cookie ? { ...response, headers: { ...response.headers, "set-cookie": cookie } } : response;
        } }),
        http.register({ id: "auth.groups.list", method: "GET", access: "authenticated", requiredPermissions: ["group:manage"], match: exactPath("/api/v1/auth/groups"), handle: () => api(async () => ({ groups: await service.listGroups(), users: await service.listUsers(), permissions: GROUP_PERMISSION_KEYS })) }),
        http.register({ id: "auth.groups.create", method: "POST", access: "authenticated", requiredPermissions: ["group:manage"], bodyParser: jsonParser, match: exactPath("/api/v1/auth/groups"), handle: request => api(() => {
          const value = object(request.body);
          return service.createGroup(text(value.name, 80), value.description === undefined ? "" : text(value.description, 500, true), list(value.permissions));
        }, 201) }),
        http.register({ id: "auth.groups.update", method: "PATCH", access: "authenticated", requiredPermissions: ["group:manage"], bodyParser: jsonParser, match: matchId(/^\/api\/v1\/auth\/groups\/([^/]+)$/), handle: (request, params) => api(() => {
          const value = object(request.body);
          return service.updateGroup(params.id!, {
            ...(value.name === undefined ? {} : { name: text(value.name, 80) }),
            ...(value.description === undefined ? {} : { description: text(value.description, 500, true) }),
            ...(value.permissions === undefined ? {} : { permissions: list(value.permissions) }),
            ...(value.memberIds === undefined ? {} : { memberIds: list(value.memberIds).map(item => text(item, 80)) }),
          });
        }) }),
        http.register({ id: "auth.groups.delete", method: "DELETE", access: "authenticated", requiredPermissions: ["group:manage"], match: matchId(/^\/api\/v1\/auth\/groups\/([^/]+)$/), handle: (_request, params) => api(() => service.deleteGroup(params.id!), 204) }),
        http.register({ id: "auth.users.list", method: "GET", access: "authenticated", requiredPermissions: ["identity:manage"], match: exactPath("/api/v1/auth/users"), handle: () => api(() => service.listUsers()) }),
        http.register({ id: "auth.users.password.reset", method: "POST", access: "authenticated", requiredPermissions: ["identity:manage"], bodyParser: jsonParser, match: matchId(/^\/api\/v1\/auth\/users\/([^/]+)\/password-reset$/), handle: (request, params) => api(async () => {
          const value = object(request.body);
          if (Object.keys(value).some(key => !["operationId", "expectedVersion"].includes(key)) || typeof value.expectedVersion !== "number") throw new SecurityValidationError("重置请求无效");
          return service.resetPassword(request.principal!.id, params.id!, { operationId: text(value.operationId, 80), expectedVersion: value.expectedVersion });
        }) }),
        http.register({ id: "auth.users.password.reset.status", method: "GET", access: "authenticated", requiredPermissions: ["identity:manage"], match: pathname => {
          const match = /^\/api\/v1\/auth\/users\/([^/]+)\/password-reset\/([a-zA-Z0-9_-]{16,80})$/.exec(pathname);
          return match ? { id: decodeURIComponent(match[1]!), operationId: match[2]! } : undefined;
        }, handle: (request, params) => api(() => service.passwordResetStatus(request.principal!.id, params.id!, params.operationId!)) }),
        http.register({ id: "auth.users.create", method: "POST", access: "authenticated", requiredPermissions: ["identity:manage"], bodyParser: jsonParser, match: exactPath("/api/v1/auth/users"), handle: request => api(() => {
          const value = object(request.body);
          if (value.password !== undefined) throw new SecurityValidationError("初始密码由系统自动生成，无需填写");
          if (Object.keys(value).some(key => !["personnelId", "roles"].includes(key))) throw new SecurityValidationError("账号只能从人员记录创建，登录账号由系统自动生成");
          return service.createUser({ personnelId: text(value.personnelId, 160), roles: list(value.roles) });
        }, 201) }),
        http.register({ id: "auth.users.roles", method: "PATCH", access: "authenticated", requiredPermissions: ["identity:manage"], bodyParser: jsonParser, match: matchId(/^\/api\/v1\/auth\/users\/([^/]+)\/roles$/), handle: (request, params) => api(() => service.updateUserRoles(params.id!, list(object(request.body).roles))) }),
      ];
      return () => { for (const cleanup of cleanups.reverse()) cleanup(); };
    },
  };
}

/** Reject browser cross-origin writes, including login CSRF, without trusting proxy headers. */
export function rejectCrossOriginWrite(request: Pick<ApiRequest, "method" | "headers">): ApiResponse | undefined {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return undefined;
  const origin = request.headers.origin;
  let rejected = request.headers["sec-fetch-site"] === "cross-site";
  if (origin !== undefined) {
    try { rejected ||= typeof origin !== "string" || new URL(origin).host !== request.headers.host || !/^https?:/.test(origin); }
    catch { rejected = true; }
  }
  return rejected ? { status: 403, body: { error: "不允许跨站操作", code: "CROSS_ORIGIN_DENIED" } } : undefined;
}
