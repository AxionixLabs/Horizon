import { timingSafeEqual } from "node:crypto";
import type { Config } from "../config.js";
import type { RelayModule } from "../core/module.js";
import { exactPath } from "../core/http-routes.js";
import { AiSummaryGenerator } from "../ai/summary.js";
import type { AiTextResult } from "../ai/types.js";
import { normalizePipelineFailure } from "../events/pipeline.js";
import { InvalidEvidenceError, parseFailureEvidence } from "./evidence.js";
import { InMemoryPipelineRepository, type PipelineRepository } from "./repository.js";
import { PipelineEvidenceService, pipelineKey } from "./service.js";

export function createPipelineEvidenceModule(config: Config, repository: PipelineRepository = new InMemoryPipelineRepository()): RelayModule {
  const settings = config.pipelineEvidence;
  const abort = new AbortController();
  let service: PipelineEvidenceService;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void> | undefined;
  let lastError: string | undefined;
  const tick = () => {
    if (active || abort.signal.aborted) return;
    active = service.drain(abort.signal).then(() => { lastError = undefined; })
      .catch(() => { lastError = "Pipeline evidence processing unavailable; retrying"; })
      .finally(() => { active = undefined; });
  };
  const authorized = (header: string | string[] | undefined) => {
    if (!settings || typeof header !== "string") return false;
    const actual = Buffer.from(header), expected = Buffer.from(`Bearer ${settings.token}`);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  return {
    name: "pipeline-evidence",
    initialize() { if (settings) { tick(); timer = setInterval(tick, 1000); timer.unref(); } },
    register({ events, capabilities, http }) {
      const summaries = new AiSummaryGenerator(config.ai, async (input, signal) =>
        await capabilities.invoke("ai.text.generate", input, { signal }) as AiTextResult);
      service = new PipelineEvidenceService(repository, event => events.publish(event), summaries, settings?.waitMs ?? 0);
      const cleanup = [
        capabilities.register({ name: "pipelines.failures.accept", access: "action", description: "Accept a native GitLab pipeline failure; evidence is joined before notification.",
          inputSchema: { type: "object" }, async execute(input) {
            const event = normalizePipelineFailure(input);
            if (!event) return { ignored: true, reason: "not a failed pipeline" };
            if (settings?.projects.includes(event.payload.repository)) event.id = await service.accept(event);
            else await events.publish(event);
            return { success: true, queued: Boolean(settings?.projects.includes(event.payload.repository)) || config.notificationQueue.driver === "redis", eventId: event.id, type: "pipeline" };
          } }),
        http.register({ id: "pipelines.evidence.status", method: "GET", match: exactPath("/api/v1/pipelines/status"),
          async handle() {
            try { return { status: 200, body: { configured: Boolean(settings), running: Boolean(timer), waitMs: settings?.waitMs ?? 0,
              aiSummaryEnabled: summaries.enabled("pipelineFailure"), pending: await repository.pendingCount(), lastError } }; }
            catch { return { status: 503, body: { error: "Pipeline evidence status unavailable" } }; }
          } }),
        http.register({ id: "pipelines.evidence.ingest", method: "POST", match: exactPath("/api/v1/pipelines/evidence"),
          async handle(request) {
            if (!authorized(request.headers.authorization)) return { status: 401, body: { error: "Unauthorized" } };
            try {
              await service.ingest(parseFailureEvidence(request.body, settings!.projects));
              return { status: 200, body: { stored: true, sendsMessage: false } };
            } catch (error) { return { status: error instanceof InvalidEvidenceError ? 400 : 503, body: { error: "Pipeline evidence could not be stored" } }; }
          } }),
        http.register({ id: "pipelines.evidence.detail", method: "GET", match: exactPath("/api/v1/pipelines/evidence"),
          async handle(request) {
            if (!authorized(request.headers.authorization)) return { status: 401, body: { error: "Unauthorized" } };
            const project = request.url.searchParams.get("repository") ?? "";
            const id = Number(request.url.searchParams.get("pipelineId"));
            if (!settings!.projects.includes(project) || !Number.isSafeInteger(id) || id < 1) return { status: 400, body: { error: "Invalid pipeline identity" } };
            try {
              const state = await repository.read(pipelineKey(project, id));
              return { status: state ? 200 : 404, body: state ?? { error: "Evidence not found" } };
            } catch { return { status: 503, body: { error: "Pipeline evidence detail unavailable" } }; }
          } }),
      ];
      return async () => { abort.abort(); if (timer) clearInterval(timer); await active; cleanup.forEach(remove => remove()); };
    },
  };
}
