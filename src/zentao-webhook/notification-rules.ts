import type { NotificationRule } from "../notifications/types.js";
import type { BugCreatedPayload } from "./payload.js";
import { formatBugSteps } from "./steps.js";

function plain(value: string): string {
  return Array.from(value.replace(/[\r\n]+/g, " ")).slice(0, 180).join("")
    .replace(/[\\`*_{}\[\]()#+.!<>|@]/g, "\\$&");
}

export function zentaoWebhookNotificationRules(enabled: boolean): NotificationRule[] {
  if (!enabled) return [];
  return [{ id: "zentao-bug-created-test", name: "ZenTao BUG creation test notification", sources: ["zentao"],
    eventTypes: ["zentao_bug_created"], channels: ["dingtalk-zentao-test"], dedupWindowMs: 24 * 60 * 60 * 1000,
    render(event) {
      const { bug, productName, steps, url } = event.payload as BugCreatedPayload;
      const title = `[测试] 禅道新增 BUG #${bug.id}`;
      return { title, atAll: false, markdown: `### [测试] ${plain(productName)} · BUG #${bug.id}\n\n`
        + `${plain(bug.title)}\n\n优先级：${bug.priority ? `P${bug.priority}` : "未设置"} · 严重程度：${bug.severity || "未设置"}`
        + `\n\n────────────────\n\n${formatBugSteps(steps)}`,
        actions: [{ title: "查看 BUG", url, openIn: "browser" }] };
    } }];
}
