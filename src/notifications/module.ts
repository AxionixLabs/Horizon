import type { Config } from "../config.js";
import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import { formatGitPush } from "../git-push-formatter.js";
import { createDefaultNotificationService } from "./defaults.js";
import { InMemoryNotificationTaskRepository, type NotificationTaskRepository } from "./repository.js";
import { NotificationTaskNotFoundError, NotificationTaskStateError } from "./queue.js";

function payloadFrom(input: unknown): unknown {
  if (input === null || typeof input !== "object" || !("payload" in input)) {
    throw new Error("notifications.preview-push requires a payload");
  }
  return input.payload;
}

function limit(value: unknown): number {
  const result = value === undefined ? 20 : Number(value);
  if (!Number.isInteger(result) || result < 1 || result > 100) throw new Error("limit must be an integer between 1 and 100");
  return result;
}

function optionalChannel(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new Error("channel must be a string");
  return value;
}

function inputObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("input must be an object");
  return value as Record<string, unknown>;
}

export function createNotificationModule(
  config: Config,
  repository: NotificationTaskRepository = new InMemoryNotificationTaskRepository(),
): RelayModule {
  const notificationService = createDefaultNotificationService(config, repository);
  return {
    name: "notifications",
    register({ events, capabilities, http }) {
      const unsubscribe = events.subscribe("push", (event) => notificationService.handle(event).then(() => undefined));
      const unsubscribeRelease = events.subscribe("release", (event) => notificationService.handle(event).then(() => undefined));
      const unsubscribePipeline = events.subscribe("pipeline", (event) => notificationService.handle(event).then(() => undefined));
      const unsubscribeQa = events.subscribe("qa_digest", (event) => notificationService.handle(event).then(() => undefined));
      const unsubscribeWebQa = events.subscribe("qa_web_digest", (event) => notificationService.handle(event).then(() => undefined));
      const unsubscribeWebTasks = events.subscribe("web_tasks", (event) => notificationService.handle(event).then(() => undefined));
      const unsubscribeReview = events.subscribe("publication_review", (event) => notificationService.handle(event).then(() => undefined));
      const unregisterPreview = capabilities.register({
        name: "notifications.preview-push",
        description: "Render a push event as a notification without sending it.",
        access: "read",
        inputSchema: {
          type: "object",
          properties: { payload: { type: "object" } },
          required: ["payload"],
          additionalProperties: false,
        },
        execute: (input) => formatGitPush(payloadFrom(input)),
      });
      const unregisterChannels = capabilities.register({
        name: "notifications.channels.list",
        description: "List notification channels configured in this RelayHub instance.",
        access: "read",
        inputSchema: { type: "object", additionalProperties: false },
        execute: () => [{ name: "dingtalk" }, ...(config.dingTalkApp ? [{ name: "dingtalk-astra-qa-app" }] : []),
          ...(config.dingTalkWeb ? [{ name: "dingtalk-astra-qa-web" }] : [])],
      });
      const unregisterQueueStatus = capabilities.register({
        name: "notifications.queue.status",
        description: "Read notification queue readiness and job counts.",
        access: "read",
        inputSchema: { type: "object", additionalProperties: false },
        execute: () => notificationService.status(),
      });
      const unregisterTaskGet = capabilities.register({
        name: "notifications.tasks.get",
        description: "Get a notification task and its delivery attempts.",
        access: "read",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
        async execute(input) {
          const id = inputObject(input).id;
          if (typeof id !== "string" || !id) throw new Error("id is required");
          const task = await notificationService.task(id);
          if (!task) throw new NotificationTaskNotFoundError(`notification task '${id}' was not found`);
          return task;
        },
      });
      const unregisterFailureList = capabilities.register({
        name: "notifications.failures.list",
        description: "List notification tasks that exhausted automatic retries.",
        access: "read",
        inputSchema: { type: "object", properties: { channel: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: false },
        execute(input) {
          const value = inputObject(input);
          return notificationService.failures(optionalChannel(value.channel), limit(value.limit));
        },
      });
      const unregisterRetry = capabilities.register({
        name: "notifications.tasks.retry",
        description: "Retry one failed notification task.",
        access: "action",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
        execute(input) {
          const id = inputObject(input).id;
          if (typeof id !== "string" || !id) throw new Error("id is required");
          return notificationService.retry(id);
        },
      });
      const unregisterCancel = capabilities.register({
        name: "notifications.tasks.cancel",
        description: "Cancel a queued or failed notification task.",
        access: "action",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
        execute(input) {
          const id = inputObject(input).id;
          if (typeof id !== "string" || !id) throw new Error("id is required");
          return notificationService.cancel(id);
        },
      });
      const unregisterBulkRetry = capabilities.register({
        name: "notifications.failures.retry",
        description: "Retry a bounded batch of failed notification tasks.",
        access: "action",
        inputSchema: { type: "object", properties: { channel: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: false },
        execute(input) {
          const value = inputObject(input);
          return notificationService.retryFailures(optionalChannel(value.channel), limit(value.limit));
        },
      });
      const unregisterMetrics = capabilities.register({
        name: "notifications.metrics",
        description: "Read persisted notification task outcome metrics.",
        access: "read",
        inputSchema: { type: "object", additionalProperties: false },
        execute: () => notificationService.metrics(),
      });
      const unregisterQueueRoute = http.register({
        id: "notifications.queue.status",
        method: "GET",
        match: exactPath("/api/v1/notifications/queue"),
        async handle() {
          return { status: 200, body: await notificationService.status() };
        },
      });
      const api = async (operation: () => Promise<unknown>, successStatus = 200) => {
        try { return { status: successStatus, body: await operation() }; }
        catch (error) {
          const message = error instanceof Error ? error.message : "notification request failed";
          if (error instanceof NotificationTaskNotFoundError) return { status: 404, body: { error: message } };
          if (error instanceof NotificationTaskStateError || /cannot be|was not found/.test(message)) {
            return { status: 409, body: { error: message } };
          }
          if (/limit|channel|id is required|input must/.test(message)) return { status: 400, body: { error: message } };
          throw error;
        }
      };
      const unregisterFailuresRoute = http.register({
        id: "notifications.failures.list",
        method: "GET",
        match: exactPath("/api/v1/notifications/failures"),
        handle: (request) => api(() => notificationService.failures(
          optionalChannel(request.url.searchParams.get("channel")),
          limit(request.url.searchParams.has("limit") ? request.url.searchParams.get("limit") : undefined),
        )),
      });
      const unregisterMetricsRoute = http.register({
        id: "notifications.metrics",
        method: "GET",
        match: exactPath("/api/v1/notifications/metrics"),
        handle: () => api(() => notificationService.metrics()),
      });
      const unregisterTaskRoute = http.register({
        id: "notifications.tasks.get",
        method: "GET",
        match(pathname) {
          const match = /^\/api\/v1\/notifications\/tasks\/([^/]+)$/.exec(pathname);
          return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined;
        },
        handle: (_request, params) => api(async () => {
          const task = await notificationService.task(params.id!);
          if (!task) throw new NotificationTaskNotFoundError(`notification task '${params.id}' was not found`);
          return task;
        }),
      });
      const taskAction = (action: "retry" | "cancel") => http.register({
        id: `notifications.tasks.${action}`,
        method: "POST",
        match(pathname: string) {
          const match = new RegExp(`^/api/v1/notifications/tasks/([^/]+)/${action}$`).exec(pathname);
          return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined;
        },
        handle: (_request, params) => api(
          () => action === "retry" ? notificationService.retry(params.id!) : notificationService.cancel(params.id!),
          action === "retry" ? 202 : 200,
        ),
      });
      const unregisterRetryRoute = taskAction("retry");
      const unregisterCancelRoute = taskAction("cancel");
      const unregisterBulkRetryRoute = http.register({
        id: "notifications.failures.retry",
        method: "POST",
        match: exactPath("/api/v1/notifications/failures/retry"),
        handle: (request) => api(() => {
          const value = inputObject(request.body);
          return notificationService.retryFailures(optionalChannel(value.channel), limit(value.limit));
        }, 202),
      });

      return async () => {
        unsubscribe();
        unsubscribeRelease();
        unsubscribePipeline();
        unsubscribeQa();
        unsubscribeWebQa();
        unsubscribeWebTasks();
        unsubscribeReview();
        unregisterPreview();
        unregisterChannels();
        unregisterQueueStatus();
        unregisterTaskGet();
        unregisterFailureList();
        unregisterRetry();
        unregisterCancel();
        unregisterBulkRetry();
        unregisterMetrics();
        unregisterQueueRoute();
        unregisterFailuresRoute();
        unregisterMetricsRoute();
        unregisterTaskRoute();
        unregisterRetryRoute();
        unregisterCancelRoute();
        unregisterBulkRetryRoute();
        await notificationService.close();
      };
    },
  };
}
