import type { Config } from "../config.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import type { WeeklyReportEventPayload } from "./types.js";

function render(payload: WeeklyReportEventPayload): RenderedMessage {
  const tableUrl = `https://alidocs.dingtalk.com/i/nodes/${encodeURIComponent(payload.reportTable.baseId)}?entrance=data&sheetId=${encodeURIComponent(payload.reportTable.tableId)}`;
  return { title: `周报已写回 · ${payload.name}`, markdown: `### 周报已写回\n\n姓名：${payload.name}\n\n组别：${payload.group}\n\n职位：${payload.position}\n\n周期：${payload.period.start} 至 ${payload.period.end}\n\n本周摘要：${payload.itemCount} 条\n\n长期事项：${payload.longTermCount} 条`,
    actions: [{ title: "查看周报表", url: tableUrl, openIn: "workspace" }] };
}

export function weeklyReportNotificationRules(config: Config): NotificationRule[] {
  const channel = config.dingTalkWeb ? "dingtalk-astra-qa-web" : "dingtalk";
  return [{ id: "weekly-report-applied", name: "周报写回通知", eventTypes: ["weekly_report"], sources: ["dingtalk_table"],
    channels: [channel], dedupWindowMs: 7 * 24 * 60 * 60 * 1000, render: event => render(event.payload as WeeklyReportEventPayload) }];
}
