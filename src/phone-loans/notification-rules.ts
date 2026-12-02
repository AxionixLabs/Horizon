import type { DomainEvent } from "../events/types.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { PHONE_LOAN_DIRECT_CHANNEL, PHONE_LOAN_GROUP_CHANNEL, type PhoneLoanNotificationConfig } from "./config.js";
import type { PhoneLoanDeviceSnapshot, PhoneLoanEvent } from "./types.js";

const TITLES: Record<PhoneLoanEvent["kind"], string> = {
  "external-borrow": "测试手机外借", "internal-transfer": "测试手机组内协调", return: "测试手机已归还",
  "overdue-group": "测试手机超期汇总", "overdue-personal": "测试手机超期提醒",
};

function label(value: string): string {
  return value.replace(/\s+/g, " ").replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!)
    .replace(/[\\`*_\[\]()!~]/g, "\\$&");
}

function line(device: PhoneLoanDeviceSnapshot, event: PhoneLoanEvent): string {
  const name = `${label(device.brand)} ${label(device.model)}`;
  if (device.overdueDays !== undefined) {
    const borrower = event.kind === "overdue-group" && device.borrowerName ? `，借用人 ${label(device.borrowerName)}` : "";
    return `- ${name}${borrower}，预计 ${device.dueDate} 归还，已超期 ${device.overdueDays} 天`;
  }
  return `- ${name}${event.kind === "external-borrow" ? `，预计 ${device.dueDate} 归还` : ""}`;
}

function render(event: PhoneLoanEvent, link: string): RenderedMessage {
  const title = TITLES[event.kind];
  return { title, markdown: [`**${title}**`, event.date, ...event.devices.map(device => line(device, event))].join("\n\n"),
    actions: [{ title: "查看手机台账", url: link, openIn: "browser" }], data: { userIds: event.recipientIds },
    ...(event.kind.startsWith("overdue-") ? { expiresAt: new Date(Date.parse(`${event.date}T00:00:00+08:00`) + 86_400_000).toISOString() } : {}),
  };
}

function phoneEvent(event: DomainEvent): PhoneLoanEvent { return event.payload as PhoneLoanEvent; }

export function phoneLoanNotificationRules(config?: PhoneLoanNotificationConfig): NotificationRule[] {
  if (!config?.enabled) return [];
  return [PHONE_LOAN_DIRECT_CHANNEL, PHONE_LOAN_GROUP_CHANNEL].map(channel => ({
    id: `phone-loan-${channel === PHONE_LOAN_GROUP_CHANNEL ? "group" : "direct"}`, name: "测试手机借还通知",
    eventTypes: ["phone_loan"], sources: ["api"], channels: [channel],
    matches: event => channel === PHONE_LOAN_GROUP_CHANNEL ? phoneEvent(event).kind === "overdue-group"
      : phoneEvent(event).kind !== "overdue-group" && phoneEvent(event).recipientIds.length > 0,
    render: event => render(phoneEvent(event), config.link),
  }));
}
