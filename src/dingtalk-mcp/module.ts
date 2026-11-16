import type { RelayModule } from "../core/module.js";
import { exactPath } from "../core/http-routes.js";
import type { DingTalkMcpSessionConfig } from "./config.js";
import { DingTalkMcpSessionError } from "./session.js";
import { DingTalkMcpSessionService } from "./service.js";

export function createDingTalkMcpSessionModule(config: DingTalkMcpSessionConfig,
  service = new DingTalkMcpSessionService(config)): RelayModule {
  const root = "/api/v1/integrations/dingtalk-mcp";
  return {
    name: "dingtalk-mcp-session",
    register({ http, capabilities }) {
      const cleanup = [
        capabilities.register({ name: "integrations.dingtalk-mcp.status", access: "read",
          description: "Read DingTalk MCP session health without exposing credentials or contacting DingTalk.",
          inputSchema: { type: "object", additionalProperties: false }, execute: () => service.status() }),
        http.register({ id: "dingtalk-mcp.status", method: "GET", access: "admin", match: exactPath(`${root}/status`),
          handle: () => ({ status: 200, body: service.status(), headers: { "cache-control": "no-store" } }) }),
      ];
      for (const [method, action] of [["GET", "endpoint"], ["POST", "refresh"]] as const) {
        cleanup.push(http.register({ id: `dingtalk-mcp.${action}`, method, access: "admin", match: exactPath(`${root}/${action}`),
          async handle() {
            const headers = { "cache-control": "no-store" };
            try {
              const endpoint = await service.refresh();
              return { status: 200, body: action === "endpoint" ? endpoint : service.status(), headers };
            } catch (error) {
              const code = error instanceof DingTalkMcpSessionError ? error.code : "upstream_unavailable";
              return { status: code === "login_required" ? 409 : 503, body: { error: code, ...service.status() }, headers };
            }
          } }));
      }
      return async () => { await service.close(); cleanup.reverse().forEach(remove => remove()); };
    },
  };
}
