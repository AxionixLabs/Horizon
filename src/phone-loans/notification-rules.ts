import type { DomainEvent } from "../events/types.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { PHONE_LOAN_DIRECT_CHANNEL, PHONE_LOAN_GROUP_CHANNEL, type PhoneLoanNotificationConfig } from "./config.js";
import { defaultNotificationTemplate, escapeMarkdown, renderNotificationText } from "./templates.js";
import type { PhoneLoanDeviceSnapshot, PhoneLoanEvent } from "./types.js";

const LIST_PATTERN = /\{\{\s*超期设备清单\s*\}\}/g;

function phoneEvent(event: DomainEvent): PhoneLoanEvent {
  return event.payload as PhoneLoanEvent;
}

function displayName(device: PhoneLoanDeviceSnapshot): string {
  const primary = device.category === "accessory" ? device.name : device.model;
  return primary?.trim() || device.systemAssetId;
}

function overdueLine(device: PhoneLoanDeviceSnapshot): string {
  const owner = device.userName ?? device.userId ?? "—";
  return `- ${escapeMarkdown(displayName(device))}，使用人 ${escapeMarkdown(owner)}，`
    + `预计 ${device.dueDate ?? "—"} 归还，已超期 ${device.overdueDays ?? 0} 天`;
}

function render(event: PhoneLoanEvent, link: string): RenderedMessage {
  const overdue = event.kind === "overdue-group" || event.kind === "overdue-personal";
  const snapshot = event.notification;
  const fallback = defaultNotificationTemplate(overdue ? "overdue" : "loan");
  const titleTemplate = snapshot?.titleTemplate ?? fallback.title;
  const bodyTemplate = snapshot?.bodyTemplate ?? fallback.body;
  const device = event.devices[0];
  const values: Record<string, string> = {
    "品牌": escapeMarkdown(device?.brand ?? "—"),
    "型号": escapeMarkdown(device ? displayName(device) : "—"),
    "登记日期": event.date,
    "预计归还日期": device?.dueDate ?? "—",
    "提醒日期": event.date,
  };
  const title = renderNotificationText(titleTemplate, values);
  const list = event.devices.map(overdueLine).join("\n");
  const body = renderNotificationText(bodyTemplate.replace(LIST_PATTERN, () => list), values);
  return {
    title,
    markdown: `${title}\n\n${body}`,
    actions: [{ title: "查看资产台账", url: link, openIn: "browser" }],
    data: { userIds: event.recipientIds },
    ...(overdue ? { expiresAt: new Date(Date.parse(`${event.date}T00:00:00+08:00`) + 86_400_000).toISOString() } : {}),
  };
}

export function phoneLoanNotificationRules(config?: PhoneLoanNotificationConfig): NotificationRule[] {
  if (!config?.enabled) return [];
  const rules: NotificationRule[] = [{
    id: "phone-loan-direct", name: "资产借出与超期提醒",
    eventTypes: ["phone_loan"], sources: ["api"], channels: [PHONE_LOAN_DIRECT_CHANNEL],
    matches: event => phoneEvent(event).kind !== "overdue-group" && phoneEvent(event).recipientIds.length > 0,
    render: event => render(phoneEvent(event), config.link),
  }];
  if (config.group) {
    rules.push({
      id: "phone-loan-group", name: "资产超期群汇总",
      eventTypes: ["phone_loan"], sources: ["api"], channels: [PHONE_LOAN_GROUP_CHANNEL],
      matches: event => phoneEvent(event).kind === "overdue-group",
      render: event => render(phoneEvent(event), config.link),
    });
  }
  return rules;
}
