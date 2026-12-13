import type { ApiRequest, ApiResponse, ApiRoute } from "../core/http-routes.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { PlantError } from "./model.js";
import type { PlantRepository } from "./repository.js";
import { PlantAccessError, PlantService } from "./service.js";

const base = "/api/v1/plants";
const actorHeader = "x-platform-actor-id";
function routePath(suffix: string): ApiRoute["match"] {
  const pattern = new RegExp("^" + base + "/([0-9a-f-]{36})" + suffix + "$", "i");
  return pathname => {
    const match = pattern.exec(pathname);
    return match ? { id: match[1]!, ...(match[2] ? { kind: match[2] } : {}) } : undefined;
  };
}
export function createPlantModule(repository: PlantRepository): RelayModule {
  const service = new PlantService(repository);
  return { name: "plants", register({ http }) {
    const route = (id: string, method: string, match: ApiRoute["match"], permission: "plants:read" | "plants:care" | "plants:manage", handler: (request: ApiRequest, params: Record<string, string>) => Promise<unknown>, success = 200) =>
      http.register({ id: "plants." + id, method, match, access: "authenticated", requiredPermissions: permission === "plants:read" ? [permission] : ["plants:read", permission],
        async handle(request, params): Promise<ApiResponse> {
          const headers = { "cache-control": "no-store" };
          try {
            if ((method !== "GET" || request.headers[actorHeader] !== undefined) && (request.principal?.kind !== "user" || request.headers[actorHeader] !== request.principal.id)) throw new PlantError(409, "登录账号已变化，请刷新页面后操作");
            return { status: success, body: await handler(request, params), headers };
          } catch (error) {
            const known = error instanceof PlantError || error instanceof PlantAccessError;
            return { status: known ? error.status : 503, body: { error: known ? error.message : "植物数据暂时无法读取或保存，请重新读取确认" }, headers };
          }
        } });
    const close = [
      route("list", "GET", exactPath(base), "plants:read", r => service.list(r.principal, r.url.searchParams.get("archived") === "true")),
      route("create", "POST", exactPath(base), "plants:manage", r => service.create(r.principal, r.body), 201),
      route("configure", "PATCH", routePath(""), "plants:manage", (r,p) => service.configure(r.principal, p.id!, r.body)),
      route("archive", "POST", routePath("/archive"), "plants:manage", (r,p) => service.archive(r.principal, p.id!, r.body)),
      route("plan", "PUT", routePath("/plans/([a-z]+)"), "plants:care", (r,p) => service.plan(r.principal, p.id!, p.kind!, r.body)),
      route("care", "POST", routePath("/care-records"), "plants:care", (r,p) => service.care(r.principal, p.id!, r.body)),
      route("records", "GET", routePath("/care-records"), "plants:read", (r,p) => service.records(r.principal, p.id!, Number(r.url.searchParams.get("limit") ?? 50), Number(r.url.searchParams.get("offset") ?? 0))),
    ];
    return () => { close.reverse().forEach(dispose => dispose()); };
  } };
}
