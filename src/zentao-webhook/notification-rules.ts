import type { NotificationRule } from "../notifications/types.js";
import type { BugCreatedPayload } from "./payload.js";
import { formatBugSteps } from "./steps.js";
import { formatBugReview } from "./insights.js";
import type { DomainEvent } from "../events/types.js";
import { bugConnectorPayload } from "./connector-payload.js";

function plain(value: string): string {
  return Array.from(value.replace(/[\r\n]+/g, " ")).slice(0, 180).join("")
    .replace(/[\\`*_{}\[\]()#+.!<>|@]/g, "\\$&");
}

export function zentaoWebhookNotificationRules(enabled: boolean, connectorEnabled = false): NotificationRule[] {
  if (!enabled) return [];
  return [{ id: "zentao-bug-created-test", name: "ZenTao BUG creation test notification", sources: ["zentao"],
    eventTypes: ["zentao_bug_created", "zentao_bug_updated"], channels: ["dingtalk-zentao-test"], dedupWindowMs: 24 * 60 * 60 * 1000,
    render(event) {
      const { bug, productName, steps, creatorName, assigneeName, aiReview, operationContent, url } = event.payload as BugCreatedPayload;
      const updated = event.type === "zentao_bug_updated";
      const title = `[测试] 禅道 BUG ${updated ? "更新" : "新增"} #${bug.id}`;
      return { title, atAll: false, markdown: `### [测试] ${plain(productName)} · BUG #${bug.id}\n\n`
        + `${plain(bug.title || "未填写标题")}\n\n优先级：${bug.priority ? `P${bug.priority}` : "未设置"} · 严重程度：${bug.severity || "未设置"}`
        + (updated && operationContent ? `\n\n变更：${plain(operationContent)}` : "")
        + `\n\n────────────────\n\n${formatBugSteps(steps)}`
        + `\n\n────────────────\n\n创建人：${plain(creatorName || "姓名未获取")}`
        + `\n\n指派给：${plain(assigneeName || (bug.ownerAccount || bug.owner ? "姓名未获取" : "未指派"))}`
        + formatBugReview(aiReview),
        actions: [{ title: "查看 BUG", url, openIn: "browser" }] };
  } }, ...(connectorEnabled ? [{ id: "zentao-bug-created-connector", name: "ZenTao BUG creation connector forwarding",
      sources: ["zentao"], eventTypes: ["zentao_bug_created", "zentao_bug_updated"], channels: ["dingtalk-zentao-connector"],
      dedupWindowMs: 24 * 60 * 60 * 1000,
      matches(event) {
        const payload = event.payload as BugCreatedPayload;
        if (event.type === "zentao_bug_updated" && payload.priorityChanged === false) return false;
        return Number.isInteger(payload.bug.priority) && payload.bug.priority >= 1 && payload.bug.priority <= 2;
      },
      render(event) { return { title: "禅道新增 BUG", markdown: "", data: bugConnectorPayload(event as DomainEvent<BugCreatedPayload>) }; },
    } satisfies NotificationRule] : [])];
}
