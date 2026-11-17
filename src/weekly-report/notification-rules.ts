import type { Config } from "../config.js";
import type { NotificationRule, RenderedMessage } from "../notifications/types.js";
import type { DomainEvent } from "../events/types.js";
import type { WeeklyReportEventPayload, WeeklyReportMcpFailureEventPayload } from "./types.js";
import { DINGTALK_WEEKLY_REPORT_CHANNEL } from "../notifications/channels/dingtalk-user-connector.js";

export const WEEKLY_REPORT_MCP_FAILURE_CHANNEL = DINGTALK_WEEKLY_REPORT_CHANNEL;

function render(payload: WeeklyReportEventPayload): RenderedMessage {
  const tableUrl = `https://alidocs.dingtalk.com/i/nodes/${encodeURIComponent(payload.reportTable.baseId)}?entrance=data&sheetId=${encodeURIComponent(payload.reportTable.tableId)}`;
  return { title: `周报已写回 · ${payload.name}`, markdown: `### 周报已写回\n\n姓名：${payload.name}\n\n组别：${payload.group}\n\n职位：${payload.position}\n\n周期：${payload.period.start} 至 ${payload.period.end}\n\n本周摘要：${payload.itemCount} 条\n\n长期事项：${payload.longTermCount} 条`,
    actions: [{ title: "查看周报表", url: tableUrl, openIn: "workspace" }] };
}

function renderMcpFailure(event: DomainEvent): RenderedMessage {
  const payload = event.payload as WeeklyReportMcpFailureEventPayload;
  const content = payload.stage === "check_14"
    ? `${payload.name} 你的周报 MCP 连接在 14:00 检查时已失效，请在 16:30 前打开周报页面扫码更新。`
    : `${payload.name} 你的周报 MCP 连接在 16:30 写回前仍已失效，本期周报无法自动写回，请手动填写。`;
  return { title: "周报 MCP 连接失效", markdown: content, data: {
    schemaVersion: 1,
    source: "relayhub",
    eventType: "weekreport",
    level: "warning",
    title: "周报 MCP 连接失效",
    content,
    userName: payload.name,
    connectionId: payload.connectionId,
    failureStartedAt: payload.failureStartedAt,
    stage: payload.stage,
  } };
}

export function weeklyReportNotificationRules(config: Config): NotificationRule[] {
  const channel = config.dingTalkWeb ? "dingtalk-astra-qa-web" : "dingtalk";
  const rules: NotificationRule[] = [{ id: "weekly-report-applied", name: "周报写回通知", eventTypes: ["weekly_report"], sources: ["dingtalk_table"],
    channels: [channel], dedupWindowMs: 7 * 24 * 60 * 60 * 1000, render: event => render(event.payload as WeeklyReportEventPayload) }];
  if (config.weeklyReport?.notificationWebhookUrl && config.weeklyReport.contactMcpUrl) {
    rules.push({ id: "weekly-report-mcp-failure", name: "周报 MCP 失效提醒", eventTypes: ["weekly_report_mcp_failure"], sources: ["dingtalk_table"],
      channels: [WEEKLY_REPORT_MCP_FAILURE_CHANNEL], render: renderMcpFailure });
  }
  return rules;
}
