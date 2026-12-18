import { exactPath, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { AiSettingsError, type AiSettingsService } from "./service.js";
import type { IrisSettingsService } from "./iris-service.js";

export function createAiSettingsModule(service: AiSettingsService, iris?: IrisSettingsService): RelayModule {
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
          handle: request => respond(async () => ({ ...await iris.read(),
            writable: request.principal?.roles.some(role => role === "admin" || role === "super_admin") })) }),
        http.register({ id: "iris.ai.save", method: "PUT", access: "admin", match,
          handle: request => respond(() => iris.update(request.body)) }),
      );
    }
    return () => dispose.reverse().forEach(cleanup => cleanup());
  } };
}
