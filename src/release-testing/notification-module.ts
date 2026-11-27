import type { RelayModule } from "../core/module.js";
import { ApiRequestBodyError } from "../core/http-routes.js";
import type { NotificationTaskRepository } from "../notifications/repository.js";
import type { TestReportRepository } from "../test-reports/types.js";
import type { ReleaseTestingRepository } from "./types.js";
import { parseTaskNotificationDraft, TaskNotificationError, TaskNotificationService } from "./notification-service.js";
import { canOperateStoredTask, requireTaskOperator, TaskAccessDeniedError } from "./task-permissions.js";

export function createTaskNotificationModule(repository: ReleaseTestingRepository, notifications: NotificationTaskRepository,
  config: { enabled: boolean; publicUrl?: string }, reports: Pick<TestReportRepository, "findReport">): RelayModule {
  return { name: "task-notifications", register({ http, events, capabilities }) {
    const service = new TaskNotificationService(repository, notifications, event => events.publish(event), config, reports);
    const cleanups = (["preview", "send", "history", "retry"] as const).map(action => http.register({
      id: `task-notifications.${action}`, method: action === "send" || action === "retry" ? "POST" : "GET", access: "authenticated", requiredPermissions: ["management:read"],
      match: path => { const match = new RegExp(`^/api/v1/management/tasks/([^/]+)/notifications/${action}$`).exec(path); return match?.[1] ? { id: decodeURIComponent(match[1]) } : undefined; },
      ...(action === "send" || action === "retry" ? { bodyParser: { maxBytes: 32 * 1024, parse(body: Buffer): unknown {
        try { return JSON.parse(body.toString("utf8")); } catch { throw new ApiRequestBodyError(400, "通知内容格式无效"); }
      } } } : {}),
      async handle(request, params) {
        try {
          if (action === "preview") return { status: 200, body: { ...await service.preview(params.id!), canSend: await canOperateStoredTask(repository, params.id!, request.principal!) }, headers: { "cache-control": "no-store" } };
          if (action === "history") return { status: 200, body: await service.history(params.id!), headers: { "cache-control": "no-store" } };
          return await repository.withCandidateLock(params.id!, async lockedRepository => {
            await requireTaskOperator(lockedRepository, params.id!, request.principal!);
            const value = request.body;
            if (!value || typeof value !== "object" || Array.isArray(value)) throw new TaskNotificationError("通知内容格式无效");
            const data = value as Record<string, unknown>;
            const text = (key: string) => { if (typeof data[key] !== "string") throw new TaskNotificationError("通知内容格式无效"); return data[key]; };
            if (action === "retry") return { status: 200, body: await service.retry(params.id!, text("id"), id => capabilities.invoke("notifications.tasks.retry", { id })) };
            const list = (key: string) => { const items = data[key]; if (!Array.isArray(items) || !items.every(item => typeof item === "string")) throw new TaskNotificationError("通知名单格式无效"); return items as string[]; };
            if (data.atAll !== undefined && typeof data.atAll !== "boolean") throw new TaskNotificationError("提醒所有人的选项必须为布尔值");
            const result = await service.send(params.id!, { requestId: text("requestId"), revision: text("revision"), note: text("note"), personIds: list("personIds"), atAll: data.atAll === true, platformIds: list("platformIds"), draft: parseTaskNotificationDraft(data.draft) },
              { id: request.principal!.id, name: request.principal!.displayName ?? request.principal!.username ?? "管理员" });
            return { status: 200, body: result };
          });
        } catch (error) {
          if (error instanceof TaskAccessDeniedError) return { status: 403, body: { error: "只有管理员和当前任务主责可以发送或重试通知" } };
          return { status: error instanceof TaskNotificationError ? error.status : 503,
            body: { error: error instanceof TaskNotificationError ? error.message : "通知服务暂不可用，请稍后重试" } };
        }
      },
    }));
    return () => { cleanups.reverse().forEach(cleanup => cleanup()); };
  } };
}
