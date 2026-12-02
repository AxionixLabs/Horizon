import type { RelayModule } from "../core/module.js";
import type { NotificationTaskRepository } from "../notifications/repository.js";
import { AssignmentNotificationService } from "./assignment-service.js";
import type { ReleaseTestingConfig } from "./config.js";
import { observeReleaseRepository } from "./observable-repository.js";
import { parseTaskNotificationDraft, TaskNotificationError } from "./notification-service.js";
import { TaskAccessDeniedError } from "./task-permissions.js";
import type { ReleaseTestingRepository } from "./types.js";

export function createAssignmentNotificationModule(source: ReleaseTestingRepository, notifications: NotificationTaskRepository,
  config: ReleaseTestingConfig["assignmentNotifications"]): RelayModule {
  const repository = observeReleaseRepository(source);
  let service: AssignmentNotificationService;
  let active: Promise<void> | undefined, timer: ReturnType<typeof setInterval> | undefined, scheduled: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = () => {
    if (stopped || active || !config?.enabled) return;
    active = service.flush().catch(() => undefined).finally(() => { active = undefined; });
  };
  return { name: "task-assignment-notifications",
    initialize() { run(); timer = setInterval(run, 5000); timer.unref(); },
    register({ http, events, capabilities }) {
      service = new AssignmentNotificationService(repository, notifications, event => events.publish(event), config?.enabled ?? false,
        id => capabilities.invoke("notifications.tasks.retry", { id }), config?.publicUrl);
      const cleanups = [repository.changes.subscribe(() => {
        if (scheduled || stopped) return;
        scheduled = setTimeout(() => { scheduled = undefined; run(); }, 50); scheduled.unref();
      }), http.register({ id: "task-assignment.config", method: "GET", access: "authenticated", requiredPermissions: ["management:read"],
        match: path => path === "/api/v1/management/assignment-notifications" ? {} : undefined,
        handle: () => ({ status: 200, body: { enabled: config?.enabled ?? false }, headers: { "cache-control": "no-store" } }),
      }), ...(["status", "preview", "send", "retry"] as const).map(action => http.register({
        id: `task-assignment.${action}`, method: action === "retry" || action === "send" ? "POST" : "GET", access: "authenticated", requiredPermissions: ["management:read"],
        match: path => { const match = /^\/api\/v1\/management\/tasks\/([^/]+)\/assignment-notifications(?:\/(preview|send|retry))?$/.exec(path);
          return match && (match[2] ?? "status") === action ? { id: decodeURIComponent(match[1]!) } : undefined; },
        async handle(request, params) {
          try {
            if (action === "status") return { status: 200, body: await service.status(params.id!), headers: { "cache-control": "no-store" } };
            if (action === "preview") return { status: 200, body: await service.preview(params.id!, request.principal!), headers: { "cache-control": "no-store" } };
            const body = request.body;
            if (action === "send") {
              if (!body || typeof body !== "object" || !("requestId" in body) || typeof body.requestId !== "string"
                || !("revision" in body) || typeof body.revision !== "string") throw new TaskNotificationError("通知确认信息无效");
              return { status: 202, body: await service.send(params.id!, { requestId: body.requestId, revision: body.revision,
                draft: parseTaskNotificationDraft("draft" in body ? body.draft : undefined) }, request.principal!) };
            }
            if (!body || typeof body !== "object" || !("id" in body) || typeof body.id !== "string") throw new TaskNotificationError("通知记录无效");
            return { status: 200, body: await service.retry(params.id!, body.id, request.principal!) };
          } catch (error) {
            return { status: error instanceof TaskAccessDeniedError ? 403 : error instanceof TaskNotificationError ? error.status : 503,
              body: { error: error instanceof TaskAccessDeniedError || error instanceof TaskNotificationError ? error.message : "通知服务暂不可用，请稍后重试" } };
          }
        },
      }))];
      return async () => { stopped = true; clearInterval(timer); clearTimeout(scheduled); cleanups.reverse().forEach(cleanup => cleanup()); await active; };
    },
  };
}
