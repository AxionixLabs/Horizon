import type { NotificationRule } from "../notifications/types.js";
import { formatWebTasks, type WebTaskBatch } from "./tasks.js";

export function webTaskNotificationRules(): NotificationRule[] {
  return [{ id: "web-tasks-to-astra-qa", name: "Web任务新增及变更通知", eventTypes: ["web_tasks"], sources: ["dingtalk_table"],
    channels: ["dingtalk-astra-qa-web"], dedupWindowMs: 30 * 24 * 60 * 60 * 1000,
    render: event => formatWebTasks(event.payload as WebTaskBatch) }];
}
