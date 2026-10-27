import type { NotificationRule } from "../notifications/types.js";
import type { BugCreatedPayload } from "./payload.js";
import { formatBugSummary } from "./insights.js";
import type { DomainEvent } from "../events/types.js";
import { bugConnectorPayload } from "./connector-payload.js";

function plain(value: string): string {
  return Array.from(value.replace(/[\r\n]+/g, " ")).slice(0, 180).join("")
    .replace(/[\\`*_{}\[\]()#+.!<>|@]/g, "\\$&");
}

function shouldNotifyBug(event: DomainEvent): boolean {
  return event.type === "zentao_bug_created" || (event.payload as BugCreatedPayload).priorityChanged === true;
}

export function zentaoWebhookNotificationRules(enabled: boolean, connectorEnabled = false): NotificationRule[] {
  if (!enabled) return [];
  return [{ id: "zentao-bug-created-test", name: "ZenTao BUG creation test notification", sources: ["zentao"],
    eventTypes: ["zentao_bug_created", "zentao_bug_updated"], channels: ["dingtalk-zentao-test"], matches: shouldNotifyBug,
    dedupWindowMs: 24 * 60 * 60 * 1000,
    render(event) {
      const { bug, productName, group, steps, creatorName, assigneeName, aiSummary, url } = event.payload as BugCreatedPayload;
      const updated = event.type === "zentao_bug_updated";
      const title = `${productName} · #${bug.id} · ${updated ? "更新" : "新增"}`;
      return { title, atAll: false, markdown: `**${group === "app" ? "📱" : "💻"} ${plain(productName)}**\n\n────────────────\n\n`
        + `#${bug.id} · 优先级：${bug.priority ? `P${bug.priority}` : "未设置"} · 严重程度：${bug.severity || "未设置"}`
        + (updated ? " · 更新" : "")
        + `\n\n${plain(bug.title || "未填写标题")}`
        + `\n\n────────────────\n\n📝 ${formatBugSummary(aiSummary, steps)}`
        + `\n\n────────────────\n\n👤 创建人：${plain(creatorName || "姓名未获取")}`
        + `\n\n🛠️ 指派给：${plain(assigneeName || (bug.ownerAccount || bug.owner ? "姓名未获取" : "未指派"))}`,
        actions: [{ title: "查看 BUG", url, openIn: "browser" }] };
  } }, ...(connectorEnabled ? [{ id: "zentao-bug-created-connector", name: "ZenTao BUG creation connector forwarding",
      sources: ["zentao"], eventTypes: ["zentao_bug_created", "zentao_bug_updated"], channels: ["dingtalk-zentao-connector"],
      matches: shouldNotifyBug, dedupWindowMs: 24 * 60 * 60 * 1000,
      render(event) { return { title: "禅道新增 BUG", markdown: "", data: bugConnectorPayload(event as DomainEvent<BugCreatedPayload>) }; },
    } satisfies NotificationRule] : [])];
}
