import { exactPath, ApiRequestBodyError, type ApiResponse } from "../core/http-routes.js";
import type { IrisLab } from "./iris-lab.js";
import type { RelayModule } from "../core/module.js";
import { AiSettingsError, type AiSettingsService } from "./service.js";
import type { IrisSettingsService } from "./iris-service.js";

export function createAiSettingsModule(service: AiSettingsService, iris?: IrisSettingsService, lab?: IrisLab): RelayModule {
  return { name: "ai-settings", register({ http }) {
    const respond = async (operation: () => Promise<unknown>): Promise<ApiResponse> => {
      try { return { status: 200, body: await operation(), headers: { "cache-control": "no-store" } }; }
      catch (error) { return { status: error instanceof AiSettingsError ? error.status : 503,
        body: { error: error instanceof AiSettingsError ? error.message : "AI 能力配置暂时无法读取或保存，请稍后重试" }, headers: { "cache-control": "no-store" } }; }
    };
    const dispose = [
      http.register({ id: "ai-settings.list", method: "GET", access: "authenticated", requiredPermissions: ["settings:read"],
        match: exactPath("/api/v1/ai-capabilities"), handle: () => respond(async () => ({ capabilities: await service.list() })) }),
      http.register({ id: "ai-settings.update", method: "PATCH", access: "authenticated", requiredPermissions: ["settings:write"],
        match: pathname => { const match = /^\/api\/v1\/ai-capabilities\/([a-z][a-z0-9.-]{0,79})$/.exec(pathname); return match ? { id: match[1]! } : undefined; },
        handle: (request, params) => respond(() => service.update(params.id!, request.body)) }),
    ];
    if (iris) {
      const match = exactPath("/api/v1/iris/ai-settings");
      dispose.push(
        http.register({ id: "iris.ai.read", method: "GET", access: "authenticated", match,
          handle: request => respond(async () => {
            const writable = request.principal?.roles.some(role => role === "admin" || role === "super_admin") ?? false;
            const { ticketTemplates, ...view } = await iris.read();
            return { ...view, writable, ...(writable ? { ticketTemplates } : {}) };
          }) }),
        http.register({ id: "iris.ai.save", method: "PUT", access: "admin", match,
          handle: request => respond(() => iris.update(request.body)) }),
      );
    }
    if (lab) dispose.push(
      http.register({ id: "iris.ai.history", method: "GET", access: "admin", match: exactPath("/api/v1/iris/submissions"),
        handle: request => respond(() => lab.history(request.url.searchParams)) }),
      http.register({ id: "iris.ai.lab", method: "POST", access: "admin", match: exactPath("/api/v1/iris/ai-lab"),
        bodyParser: { maxBytes: 18 * 1024 * 1024, parse(bytes) {
          try { return JSON.parse(bytes.toString("utf8")) as unknown; }
          catch { throw new ApiRequestBodyError(400, "调试请求格式错误。"); }
        } },
        handle: request => respond(() => lab.run(request.body, request.signal)) }),
    );
    return () => dispose.reverse().forEach(cleanup => cleanup());
  } };
}
