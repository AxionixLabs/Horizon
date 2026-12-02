import type { ApiRequest, ApiResponse } from "../core/http-routes.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { InMemoryOvertimeRepository, type OvertimeRepository } from "./repository.js";
import { OvertimeError, OvertimeService } from "./service.js";
import { registerOvertimeDrafts, type OvertimeDraftOptions } from "./draft-module.js";
import { matchesOvertimeActor, OVERTIME_ACCOUNT_CHANGED } from "./http-identity.js";

const base = "/api/v1/overtime";
const recordPath = (pathname: string) => {
  const match = /^\/api\/v1\/overtime\/records\/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.exec(pathname);
  return match ? { id: match[1]! } : undefined;
};
export function createOvertimeModule(repository: OvertimeRepository = new InMemoryOvertimeRepository(), drafts?: OvertimeDraftOptions): RelayModule {
  const service = new OvertimeService(repository);
  return { name: "overtime", register(context) {
    const { http } = context, closeDrafts = registerOvertimeDrafts(context, drafts);
    const run = (handler: (request: ApiRequest, params: Record<string, string>) => Promise<ApiResponse>) => async (request: ApiRequest, params: Record<string, string>): Promise<ApiResponse> => {
      try {
        if (["PUT", "DELETE"].includes(request.method) && !matchesOvertimeActor(request)) throw new OvertimeError(409, OVERTIME_ACCOUNT_CHANGED);
        return { ...await handler(request, params), headers: { "cache-control": "no-store" } };
      }
      catch (error) { return { status: error instanceof OvertimeError ? error.status : 503, body: { error: error instanceof OvertimeError ? error.message : "加班记录暂时无法保存或读取，请稍后重新读取确认" }, headers: { "cache-control": "no-store" } }; }
    };
    const access = { access: "authenticated" as const, requiredPermissions: ["overtime:read"] };
    const disposers = [
      http.register({ ...access, id: "overtime.years", method: "GET", match: exactPath(`${base}/years`), handle: run(async request => ({ status: 200, body: { years: await service.years(request.principal) } })) }),
      http.register({ ...access, id: "overtime.list", method: "GET", match: exactPath(`${base}/records`), handle: run(async request => ({ status: 200, body: await service.list(request.principal, Number(request.url.searchParams.get("year"))) })) }),
      http.register({ ...access, id: "overtime.save", method: "PUT", match: recordPath, handle: run(async (request, params) => ({ status: 200, body: await service.save(request.principal, params.id!, request.body) })) }),
      http.register({ ...access, id: "overtime.delete", method: "DELETE", match: recordPath, handle: run(async (request, params) => { await service.remove(request.principal, params.id!, Number(request.url.searchParams.get("revision"))); return { status: 204, body: null }; }) }),
    ];
    return async () => { await closeDrafts(); disposers.reverse().forEach(dispose => dispose()); };
  } };
}
