import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { taskNotificationLines, type TaskNotificationContent } from "./notification-model.js";

export const TASK_NOTIFICATION_RULE = "task-progress-notification";
export const TASK_NOTIFICATION_CHANNEL = "dingtalk-zentao-test";
const escape = (value: string) => value.replace(/[\\`*_{}\[\]()#+.!<>@~-]/g, "\\$&");

export function renderTaskNotification(content: TaskNotificationContent): RenderedMessage {
  const ids = content.atAll ? [] : [...new Set(content.recipients.map(person => person.userId).filter(Boolean))];
  const mentions = content.atAll ? "@所有人" : ids.map(id => `@${id}`).join(" ");
  const lines = taskNotificationLines(content);
  return { title: `${content.project}｜任务进度通知`,
    markdown: [`### ${escape(lines[0]!)}`, "---", ...lines.slice(1).map(escape), ...(mentions ? ["---", mentions] : [])].join("\n\n"),
    atAll: content.atAll === true, atUserIds: ids,
    actions: [{ title: "查看任务", url: content.taskUrl, openIn: "browser" }] };
}

export function taskNotificationRules(): NotificationRule[] {
  return [{ id: TASK_NOTIFICATION_RULE, name: "测试任务进度通知", sources: ["api"], eventTypes: ["task_notification"],
    channels: [TASK_NOTIFICATION_CHANNEL], render: event => renderTaskNotification((event.payload as { content: TaskNotificationContent }).content) }];
}
