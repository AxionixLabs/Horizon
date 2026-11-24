import type { Config } from "../config.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { McpQueryError } from "./mcp.js";
import { InMemoryWebTaskSyncRepository, type WebTaskSyncRepository } from "./repository.js";
import { WebTaskPoller } from "./scheduler.js";
import { WebTaskSyncService } from "./service.js";
import { DingTalkWebTaskSource, type WebTaskSource } from "./tasks.js";
import { AiSummaryGenerator } from "../ai/summary.js";
import type { AiTextResult } from "../ai/types.js";
import { summarizeWebTasks } from "./insights.js";

export function createWebTaskSyncModule(config: Config,
  repository: WebTaskSyncRepository = new InMemoryWebTaskSyncRepository(), source?: WebTaskSource): RelayModule {
  const settings = config.webTaskSync;
  const abort = new AbortController();
  let service: WebTaskSyncService | undefined;
  let poller: WebTaskPoller | undefined;
  let summaries: AiSummaryGenerator;
  const previews = new Set<Promise<unknown>>();
  const status = async () => ({ configured: Boolean(settings), enabled: settings?.enabled ?? false,
    channel: "dingtalk-astra-qa-web", robot: "AstraQA Web", atAll: false, intervalMs: settings?.intervalMs ?? 300_000,
    ...(service ? await service.status() : {}), ...(poller?.status() ?? { running: false }), aiSummaryEnabled: summaries.enabled("webTasks") });
  const preview = async (includeAi = false) => {
    if (!service) throw new Error("DINGTALK_AI_TABLE_MCP_URL is not configured");
    const pending = service.preview(abort.signal, includeAi);
    previews.add(pending);
    try { return await pending; }
    finally { previews.delete(pending); }
  };
  return {
    name: "web-task-sync",
    initialize() { if (settings?.enabled) poller!.start(); },
    register({ events, http, capabilities }) {
      summaries = new AiSummaryGenerator(config.ai, async (input, signal) =>
        await capabilities.invoke("ai.text.generate", input, { signal }) as AiTextResult);
      if (settings) {
        service = new WebTaskSyncService(settings, source ?? new DingTalkWebTaskSource(settings), repository, event => events.publish(event),
          (batch, signal) => summarizeWebTasks(batch, summaries, signal));
        poller = new WebTaskPoller(signal => service!.poll(signal), settings.intervalMs);
      }
      const cleanup = [
        capabilities.register({ name: "sync.web-tasks.status", description: "Read Web task sync progress and schedule.", access: "read",
          inputSchema: { type: "object", additionalProperties: false }, execute: status }),
        capabilities.register({ name: "sync.web-tasks.preview", description: "Preview Web task notifications without sending or changing the baseline.", access: "read",
          inputSchema: { type: "object", additionalProperties: false }, execute: () => preview() }),
        capabilities.register({ name: "sync.web-tasks.preview-ai", description: "Preview Web task AI summaries without sending or changing the baseline; may incur model charges.", access: "action",
          inputSchema: { type: "object", additionalProperties: false }, execute: () => preview(true) }),
        http.register({ id: "sync.web-tasks.status", method: "GET", access: "authenticated", requiredPermissions: ["management:read"], match: exactPath("/api/v1/sync/web-tasks/status"),
          handle: async () => ({ status: 200, body: await status() }) }),
        http.register({ id: "sync.web-tasks.preview", method: "GET", access: "authenticated", requiredPermissions: ["management:read"], match: exactPath("/api/v1/sync/web-tasks/preview"),
          async handle() {
            try { return { status: 200, body: await preview() }; }
            catch (error) { return { status: service ? 502 : 503, body: { error: error instanceof McpQueryError
              ? error.message : service ? "Web task preview failed" : "DINGTALK_AI_TABLE_MCP_URL is not configured" } }; }
          } }),
        http.register({ id: "sync.web-tasks.preview-ai", method: "POST", access: "admin", match: exactPath("/api/v1/sync/web-tasks/preview-ai"),
          async handle() {
            try { return { status: 200, body: await preview(true) }; }
            catch { return { status: service ? 502 : 503, body: { error: "Web task preview unavailable" } }; }
          } }),
      ];
      return async () => {
        abort.abort();
        await poller?.close();
        await Promise.allSettled(previews);
        cleanup.forEach(unregister => unregister());
      };
    },
  };
}
