import type { DomainEvent } from "../events/types.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import { PHONE_LOAN_GROUP_CHANNEL, type PhoneLoanNotificationConfig } from "./config.js";
import { defaultNotificationTemplate, escapeMarkdown, renderNotificationText } from "./templates.js";
import type { PhoneLoanDeviceSnapshot, PhoneLoanEvent } from "./types.js";

const LIST_PATTERN = /\{\{\s*超期设备清单\s*\}\}/g;

function phoneEvent(event: DomainEvent): PhoneLoanEvent {
  return event.payload as PhoneLoanEvent;
}

function displayName(device: PhoneLoanDeviceSnapshot): string {
  // 兼容旧版队列中其他配件的 name 快照；新快照统一使用 model。
  const primary = device.model ?? (device as PhoneLoanDeviceSnapshot & { name?: string }).name;
  return primary?.trim() || device.systemAssetId;
}

function notificationBrand(device: PhoneLoanDeviceSnapshot): string {
  const brand = device.brand?.trim();
  const model = device.model?.trim();
  if (!brand || !model) return brand ?? "—";
  const aliases: Record<string, string[]> = {
    samsung: ["三星"],
    apple: ["苹果"],
    google: ["google"],
    huawei: ["华为"],
    xiaomi: ["小米"],
  };
  const candidates = [brand.toLowerCase(), ...(aliases[brand.toLowerCase()] ?? [])];
  return candidates.some(candidate => model.toLowerCase().startsWith(candidate.toLowerCase())) ? "" : brand;
}

function compactTemplateSpacing(value: string): string {
  return value.replace(/[ \t]{2,}/g, " ");
}

function overdueLine(device: PhoneLoanDeviceSnapshot): string {
  const owner = device.userName ?? device.userId ?? "—";
  return `- ${escapeMarkdown(displayName(device))}，使用人 ${escapeMarkdown(owner)}，`
    + `预计 ${device.dueDate ?? "—"} 归还，已超期 ${device.overdueDays ?? 0} 天`;
}

/**
 * 钉钉 Markdown/ActionCard 仅传 atUserIds 时，正文仍需包含可解析的 @userId。
 * 模板未显式写入 userId 时，在正文末尾补齐，避免群消息只展示姓名而不真正 @。
 */
function appendMentions(body: string, recipientIds: readonly string[]): string {
  const mentions = [...new Set(recipientIds.map(id => id.trim()).filter(Boolean))]
    .filter(id => !body.includes(`@${id}`))
    .map(id => `@${id}`)
    .join(" ");
  return mentions ? `${body}\n${mentions}` : body;
}

function render(event: PhoneLoanEvent, link: string): RenderedMessage {
  const overdue = event.kind === "overdue-group";
  const snapshot = event.notification;
  const fallback = defaultNotificationTemplate(overdue ? "overdue" : "loan");
  const titleTemplate = snapshot?.titleTemplate ?? fallback.title;
  const bodyTemplate = snapshot?.bodyTemplate ?? fallback.body;
  const device = event.devices[0];
  const values: Record<string, string> = {
    "品牌": escapeMarkdown(device ? notificationBrand(device) : "—"),
    "型号": escapeMarkdown(device ? displayName(device) : "—"),
    "使用人": escapeMarkdown(device?.userName ?? device?.userId ?? "—"),
    "登记日期": event.date,
    "预计归还日期": device?.dueDate ?? "—",
    "提醒日期": event.date,
  };
  const title = compactTemplateSpacing(renderNotificationText(titleTemplate, values));
  const list = event.devices.map(overdueLine).join("\n");
  const renderedBody = compactTemplateSpacing(renderNotificationText(bodyTemplate.replace(LIST_PATTERN, () => list), values));
  const loanDetails = overdue ? "" : [
    `借用方式：${(device?.borrowType ?? (event.kind === "internal-transfer" ? "internal" : "external")) === "internal" ? "组内协调" : "组外借用"}`,
    `备注：${escapeMarkdown(device?.note ?? "—")}`,
  ].join("\n");
  const body = appendMentions([renderedBody, loanDetails].filter(Boolean).join("\n\n"), event.recipientIds);
  return {
    title,
    markdown: `${title}\n\n${body}`,
    actions: [{ title: "查看资产台账", url: link, openIn: "browser" }],
    atUserIds: [...new Set(event.recipientIds)],
    ...(overdue ? { expiresAt: new Date(Date.parse(`${event.date}T00:00:00+08:00`) + 86_400_000).toISOString() } : {}),
  };
}

/** 单聊通道已降级：所有资产事件统一发群，并在群消息里 @ 使用人。 */
export function phoneLoanNotificationRules(config?: PhoneLoanNotificationConfig): NotificationRule[] {
  if (!config?.enabled) return [];
  return [{
    id: "phone-loan-group", name: "资产借出与超期提醒",
    eventTypes: ["phone_loan"], sources: ["api"], channels: [PHONE_LOAN_GROUP_CHANNEL],
    render: event => render(phoneEvent(event), config.link),
  }];
}
