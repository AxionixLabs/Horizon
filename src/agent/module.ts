import type { Config } from "../config.js";
import type { ApiRequest, ApiResponse, ApiRoute } from "../core/http-routes.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { matchesSecret } from "../security/http.js";
import type { AgentRepository } from "./repository.js";
import { AgentService } from "./service.js";
import { AgentError } from "./types.js";

export function createAgentModule(config: Pick<Config, "agent" | "ai">, repository: AgentRepository): RelayModule {
  const settings = config.agent!;
  let service: AgentService;
  return {
    name: "agent",
    initialize() { if (settings.enabled) service.start(); },
    register({ capabilities, http }) {
      service = new AgentService(settings, repository, capabilities, config.ai!.maxInputChars);
      const client = (headers: ApiRequest["headers"]) => settings.clients.find(value => matchesSecret(headers.authorization, `Bearer ${value.token}`));
      const authorize = (headers: ApiRequest["headers"]): ApiResponse | undefined => !settings.enabled
        ? { status: 503, body: { error: "agent_disabled" } }
        : !client(headers) ? { status: 401, body: { error: "unauthorized" } } : undefined;
      const safely = async (run: () => Promise<ApiResponse>): Promise<ApiResponse> => {
        try { return await run(); }
        catch (error) { return { status: error instanceof AgentError ? error.status : 503,
          body: { error: error instanceof AgentError ? error.code : "agent_unavailable" } }; }
      };
      const routes: ApiRoute[] = [
        { id: "agent.runs.create", method: "POST", match: exactPath("/api/v1/agent/runs"), authorize,
          handle: request => safely(async () => {
            const result = await service.create(client(request.headers)!, request.body, request.headers["idempotency-key"]);
            return { status: result.created ? 202 : 200, body: { ...result.run, replayed: !result.created } };
          }) },
        ...(["get", "cancel"] as const).map(action => ({ id: `agent.runs.${action}`, method: action === "get" ? "GET" : "POST", authorize,
          match(pathname: string) {
            const match = new RegExp(`^/api/v1/agent/runs/([a-f0-9-]{36})${action === "cancel" ? "/cancel" : ""}$`).exec(pathname);
            return match ? { id: match[1]! } : undefined;
          },
          handle: (request: ApiRequest, params: Record<string, string>) => safely(async () => ({ status: 200,
            body: await service[action](client(request.headers)!, params.id!) })),
        })),
      ];
      const cleanup = routes.map(route => http.register(route));
      return async () => { await service.close(); cleanup.forEach(remove => remove()); };
    },
  };
}
