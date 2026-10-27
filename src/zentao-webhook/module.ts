import { timingSafeEqual } from "node:crypto";
import { AiSummaryGenerator } from "../ai/summary.js";
import type { AiTextResult } from "../ai/types.js";
import type { Config } from "../config.js";
import { exactPath, type ApiRequest } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { InvalidZentaoWebhook, parseBugWebhook } from "./payload.js";
import { InMemoryZentaoWebhookRepository, type ZentaoWebhookRepository } from "./repository.js";
import { ZentaoWebhookService } from "./service.js";
import { parseTaskOpenedHook, type TaskCreatedPayload, type TaskOpenedHook } from "./task-payload.js";
import { ZentaoTaskWebhookService } from "./task-service.js";

export function createZentaoWebhookModule(config: Config, repository: ZentaoWebhookRepository = new InMemoryZentaoWebhookRepository(),
  taskRepository: ZentaoWebhookRepository<TaskCreatedPayload, TaskOpenedHook> = new InMemoryZentaoWebhookRepository()): RelayModule {
  const settings = config.zentaoWebhook;
  let service: ZentaoWebhookService;
  let taskService: ZentaoTaskWebhookService;
  let taskActive: Promise<void> | undefined;
  let lastTaskError: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void> | undefined;
  let lastError: string | undefined;
  const abort = new AbortController();
  const tick = () => {
    if (active || abort.signal.aborted) return;
    active = service.drain(abort.signal).then(() => { lastError = undefined; })
      .catch(() => { lastError = "ZenTao webhook storage unavailable; retrying"; })
      .finally(() => { active = undefined; });
  };
  const tickTasks = () => {
    if (!settings?.tasks || taskActive || abort.signal.aborted) return;
    taskActive = taskService.drain(abort.signal).then(() => { lastTaskError = undefined; })
      .catch(() => { lastTaskError = "ZenTao task storage unavailable; retrying"; }).finally(() => { taskActive = undefined; });
  };
  const authorized = (request: ApiRequest) => {
    if (!settings) return false;
    if (settings.token) {
      if (typeof request.headers.authorization !== "string") return false;
      const actual = Buffer.from(request.headers.authorization), expected = Buffer.from(`Bearer ${settings.token}`);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    }
    return Boolean(request.remoteAddress && settings.trustedIps.includes(request.remoteAddress.replace(/^::ffff:/, "")));
  };
  return { name: "zentao-webhook",
    initialize() { if (settings) { tick(); tickTasks(); timer = setInterval(() => { tick(); tickTasks(); }, 1000); timer.unref(); } },
    register({ events, capabilities, http }) {
      const summaries = new AiSummaryGenerator(config.ai, async (input, signal) =>
        await capabilities.invoke("ai.text.generate", input, { signal }) as AiTextResult);
      if (settings) service = new ZentaoWebhookService(settings, repository, event => events.publish(event), undefined, summaries);
      if (settings) taskService = new ZentaoTaskWebhookService(settings, taskRepository, event => events.publish(event), undefined, summaries);
      const cleanup = [
        http.register({ id: "zentao-webhook.accept", method: "POST", match: exactPath("/webhook"),
          async handle(request) {
            if (!settings) return { status: 503, body: { error: "ZenTao webhook disabled" } };
            if (!authorized(request)) return { status: 401, body: { error: "Unauthorized" } };
            try {
              const hook = parseBugWebhook(request.body);
              if (hook) return { status: 202, body: await service.accept(hook) };
              const task = parseTaskOpenedHook(request.body);
              if (task && settings.tasks) return { status: 202, body: await taskService.accept(task) };
              return { status: 200, body: { ignored: true, reason: "not an enabled BUG or task creation" } };
            } catch (error) {
              return { status: error instanceof InvalidZentaoWebhook ? 400 : 503,
                body: { error: error instanceof InvalidZentaoWebhook ? "Require objectType, objectID and action; optional actor/date must be valid" : "ZenTao webhook could not be stored" } };
            }
          } }),
        http.register({ id: "zentao-webhook.status", method: "GET", match: exactPath("/api/v1/zentao-webhook/status"),
          async handle() {
            try { return { status: 200, body: { enabled: Boolean(settings), running: Boolean(timer), channel: "dingtalk-zentao-test",
              aiSummaryEnabled: Boolean(settings) && summaries.enabled("zentaoBugSummary"), aiReviewEnabled: false,
              connectorEnabled: Boolean(settings?.connectorUrl),
              connectorChannel: settings?.connectorUrl ? "dingtalk-zentao-connector" : undefined,
              taskNotificationsEnabled: Boolean(settings?.tasks), taskSummaryEnabled: Boolean(settings?.tasks) && summaries.enabled("zentaoTask"),
              taskProjects: settings?.tasks?.projects ?? [], taskOcrEnabled: Boolean(settings?.tasks?.ocr),
              taskPending: settings?.tasks ? await taskRepository.pendingCount() : 0, lastTaskError,
              groups: settings?.groups ?? [], authentication: settings?.token ? "token" : "socket-ip", pending: await repository.pendingCount(), lastError } }; }
            catch { return { status: 503, body: { error: "ZenTao webhook status unavailable" } }; }
          } }),
        http.register({ id: "zentao-webhook.detail", method: "GET",
          match(path) { const match = /^\/api\/v1\/zentao-webhook\/events\/([a-f0-9]{64})$/.exec(path); return match ? { id: match[1]! } : undefined; },
          async handle(_request, params) {
            try { const state = await repository.read(params.id!) ?? await taskRepository.read(params.id!); return { status: state ? 200 : 404, body: state ?? { error: "Event not found" } }; }
            catch { return { status: 503, body: { error: "ZenTao webhook event unavailable" } }; }
          } }),
      ];
      return async () => { abort.abort(); if (timer) clearInterval(timer); await Promise.all([active, taskActive]); cleanup.forEach(remove => remove()); };
    } };
}
