import type { NotificationTask } from "../../src/notifications/types.js";

export function notificationTask(id = "task-1"): NotificationTask {
  return { id, ruleId: "test-rule", channel: "test", message: { title: "Task", markdown: "Frozen content" },
    event: { id: `event-${id}`, type: "push", source: "gitlab", occurredAt: "2026-09-22T01:00:00Z", dedupKey: id, payload: {} },
    dedupKey: id, dedupWindowMs: 60_000, createdAt: "2026-09-22T01:00:00Z" };
}
