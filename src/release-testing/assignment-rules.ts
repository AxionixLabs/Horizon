import { TASK_NOTIFICATION_DESTINATIONS } from "./notification-destinations.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import type { AssignmentContent } from "./assignment-model.js";

export const ASSIGNMENT_RULE = "task-assignment";
const escape = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]()#+.!<>@~-]/g, "\\$&");
export function renderAssignment(content: AssignmentContent): RenderedMessage {
  return { title: `任务派发｜${content.project}`,
    markdown: [`### 任务派发｜${escape(content.project)}`, escape(content.title), "---",
      `主责：@${content.userId}`, `${escape(content.taskType)} · ${escape(content.priority)}`,
      ...(content.platforms.length ? [`平台：${content.platforms.map(escape).join(" / ")}`] : []),
      ...(content.pausedPlatforms ?? []).map(item => `${escape(item.platform)} · 已暂停：${item.reasons.map(escape).join("；")}`), "---",
      content.previousOwner ? `${escape(content.sender)}将主责由${escape(content.previousOwner)}调整为${escape(content.ownerName)}` : `${escape(content.sender)}分配了此任务`].join("\n\n"),
    atAll: false, atUserIds: [content.userId], actions: [{ title: "查看任务", url: content.taskUrl, openIn: "browser" }] };
}
export function assignmentNotificationRules(): NotificationRule[] {
  return Object.entries(TASK_NOTIFICATION_DESTINATIONS).map(([business, destination]) => ({
    id: `${ASSIGNMENT_RULE}-${business}`, name: "任务派发通知", sources: ["api"], eventTypes: ["task_assignment"],
    channels: [destination.channel], matches: event => (event.payload as AssignmentContent).business === business,
    render: event => renderAssignment(event.payload as AssignmentContent),
  }));
}
