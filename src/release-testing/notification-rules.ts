import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { taskNotificationActions, taskNotificationLines, type TaskNotificationContent } from "./notification-model.js";
import { TASK_NOTIFICATION_DESTINATIONS } from "./notification-destinations.js";
import type { ProjectBusiness } from "./project-business.js";

export const TASK_NOTIFICATION_RULE = "task-progress-notification";
export const taskNotificationRuleId = (business: ProjectBusiness) => `${TASK_NOTIFICATION_RULE}-${business}`;
const escape = (value: string) => value.replace(/[\\`*_{}\[\]()#+.!<>@~-]/g, "\\$&");

export function renderTaskNotification(content: TaskNotificationContent): RenderedMessage {
  const ids = content.atAll ? [] : [...new Set(content.recipients.map(person => person.userId).filter(Boolean))];
  const mentions = content.atAll ? "@所有人" : ids.map(id => `@${id}`).join(" ");
  const lines = taskNotificationLines(content);
  // DingTalk collapses plain single newlines; give each preview line its own paragraph.
  const body = lines.slice(1).flatMap(value => value.split(/\r\n?|\n/)).filter(line => line.trim());
  return { title: `${content.project}｜任务进度通知`,
    markdown: [`### ${escape(lines[0]!)}`, "---", ...body.map(escape), ...(mentions ? ["---", mentions] : [])].join("\n\n"),
    atAll: content.atAll === true, atUserIds: ids,
    actions: taskNotificationActions(content) };
}

export function taskNotificationRules(): NotificationRule[] {
  return Object.entries(TASK_NOTIFICATION_DESTINATIONS).map(([business, destination]) => ({
    id: taskNotificationRuleId(business as ProjectBusiness), name: "任务进度通知", sources: ["api"], eventTypes: ["task_notification"],
    channels: [destination.channel], matches: event => (event.payload as { business: ProjectBusiness }).business === business,
    render: event => renderTaskNotification((event.payload as { content: TaskNotificationContent }).content),
  }));
}
