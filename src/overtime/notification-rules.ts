import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { validDate } from "./model.js";

interface ReminderPayload { date: string; publicUrl: string }
export function overtimeReminderEvent(date: string, publicUrl: string): DomainEvent<ReminderPayload> {
  if (!validDate(date)) throw new Error("Invalid overtime reminder date");
  const url = new URL(publicUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search) throw new Error("Invalid overtime reminder URL");
  url.hash = "overtime";
  const key = `overtime-reminder:astraqa:${date}`, scheduledAt = `${date}T17:15:00+08:00`;
  return { id: createHash("sha256").update(key).digest("hex"), type: "overtime_reminder", source: "api",
    occurredAt: new Date(scheduledAt).toISOString(), dedupKey: key, payload: { date, publicUrl: url.href } };
}
export function formatOvertimeReminder(input: unknown): RenderedMessage {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid overtime reminder");
  const value = input as Record<string, unknown>;
  if (typeof value.date !== "string" || typeof value.publicUrl !== "string") throw new Error("Invalid overtime reminder");
  const { date, publicUrl } = overtimeReminderEvent(value.date, value.publicUrl).payload;
  return { title: `加班清单 · ${date.slice(5)}`, atAll: true,
    markdown: `### 加班清单 · ${date.slice(5)}\n\n如今天有加班，请补充记录。\n\n---\n\n**加班内容** · 做了什么\n\n**加班产物** · 留下哪些结果\n\n**起止时间** · 按实际时间填写\n\n---\n\n登录后填写本人记录，系统自动计算有效时长。`,
    actions: [{ title: "填写加班记录", url: publicUrl, openIn: "browser" }],
    expiresAt: new Date(Date.parse(`${date}T17:45:00+08:00`)).toISOString() };
}
export function overtimeNotificationRules(): NotificationRule[] {
  return [{ id: "overtime-reminder-astraqa", name: "工作日加班记录提醒", eventTypes: ["overtime_reminder"], sources: ["api"],
    channels: ["dingtalk"], dedupWindowMs: 86_400_000, render: event => formatOvertimeReminder(event.payload) }];
}
