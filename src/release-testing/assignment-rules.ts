import { TASK_NOTIFICATION_DESTINATIONS } from "./notification-destinations.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { assignmentText, type AssignmentContent } from "./assignment-model.js";

export const ASSIGNMENT_RULE = "task-assignment";
const escape = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]()#+.!<>@~-]/g, "\\$&");
export function renderAssignment(content: AssignmentContent): RenderedMessage {
  const text = assignmentText(content);
  return { title: text.title,
    markdown: [`### ${escape(text.title)}`, text.body.split("\n").filter(Boolean).map(escape).join("\n\n"), "---", `主责：@${content.userId}`].join("\n\n"),
    atAll: false, atUserIds: [content.userId], actions: [{ title: "查看任务", url: content.taskUrl, openIn: "browser" }] };
}
export function assignmentNotificationRules(): NotificationRule[] {
  return Object.entries(TASK_NOTIFICATION_DESTINATIONS).map(([business, destination]) => ({
    id: `${ASSIGNMENT_RULE}-${business}`, name: "任务派发通知", sources: ["api"], eventTypes: ["task_assignment"],
    channels: [destination.channel], matches: event => (event.payload as AssignmentContent).business === business,
    render: event => renderAssignment(event.payload as AssignmentContent),
  }));
}
