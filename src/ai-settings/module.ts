import { exactPath, type ApiResponse } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { AiSettingsError, type AiSettingsService } from "./service.js";

export function createAiSettingsModule(service: AiSettingsService): RelayModule {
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
    return () => dispose.reverse().forEach(cleanup => cleanup());
  } };
}
