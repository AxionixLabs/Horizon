import type { NotificationRule } from "../notifications/types.js";
import type { BugCreatedPayload } from "./payload.js";

function plain(value: string): string {
  return Array.from(value.replace(/[\r\n]+/g, " ")).slice(0, 180).join("")
    .replace(/[\\`*_{}\[\]()#+.!<>|@]/g, "\\$&");
}

export function zentaoWebhookNotificationRules(enabled: boolean): NotificationRule[] {
  if (!enabled) return [];
  return [{ id: "zentao-bug-created-test", name: "ZenTao BUG creation test notification", sources: ["zentao"],
    eventTypes: ["zentao_bug_created"], channels: ["dingtalk-zentao-test"], dedupWindowMs: 24 * 60 * 60 * 1000,
    render(event) {
      const { bug, productName, group, openedBy, url } = event.payload as BugCreatedPayload;
      const title = `[测试] 禅道新增 BUG #${bug.id}`;
      const time = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium", hour12: false }).format(bug.openedAt);
      return { title, atAll: false, markdown: `### ${title}\n\n**${plain(productName)}** · ${group === "app" ? "App" : "Web"}\n\n`
        + `${plain(bug.title)}\n\n---\n\n优先级：${bug.priority ? `P${bug.priority}` : "未设置"} · 严重程度：${bug.severity || "未设置"}\n\n`
        + `负责人：${plain(bug.owner) || "未指派"}\n\n创建人：${plain(openedBy) || "未知"}\n\n创建时间：${time}（北京时间）\n\n测试通道`,
        actions: [{ title: "查看 BUG", url, openIn: "browser" }] };
    } }];
}
