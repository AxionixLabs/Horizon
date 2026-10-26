import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { NotificationRule } from "../notifications/types.js";
import type { AttachmentEvidence, TaskCreatedPayload } from "./task-payload.js";
import { bugStepsText } from "./steps.js";

const types: Record<string, string> = { request: "需求", devel: "开发", design: "设计", test: "测试", study: "研究", discuss: "讨论", ui: "界面", affair: "事务", misc: "其他" };
const statuses: Record<string, string> = { wait: "未开始", doing: "进行中", done: "已完成", pause: "已暂停", cancel: "已取消", closed: "已关闭" };
const summaryLabels: Record<string, string> = { summary: "任务摘要", rules: "关键规则", questions: "待确认" };
const plain = (value: string, max = 180) => Array.from(value.replace(/\s+/g, " ")).slice(0, max).join("").replace(/@/g, "＠").replace(/[\\`*_{}\[\]()#+.!<>|]/g, "\\$&");
export function attachmentStatus(file: AttachmentEvidence): string {
  const state = { parsed: "已读取", partial: "部分读取", unavailable: "未读取", unsupported: "格式暂不支持" }[file.status];
  return `${state}${file.images ? `，图片文字 OCR ${file.imagesRead}/${file.images}` : ""}${file.truncated ? "，正文已截断" : ""}`;
}
export function taskConnectorPayload(event: DomainEvent<TaskCreatedPayload>): Record<string, unknown> {
  const { task, projectName, creatorName, assigneeName, assigneeUserId, assigneeUserIdStatus, attachments, aiSummary, url } = event.payload;
  const instance = createHash("sha256").update(new URL(".", url).href).digest("hex");
  return { schemaVersion: 1, source: "zentao", eventType: "task.created", eventId: event.id, occurredAt: event.occurredAt,
    recordKey: `zentao:${instance}:task:${task.id}`, taskId: task.id, title: task.title, taskType: task.type, taskTypeName: types[task.type] ?? task.type,
    projectId: task.projectId, projectName, executionId: task.executionId, storyId: task.storyId || null,
    status: task.status, statusText: statuses[task.status] ?? task.status, priority: task.priority ? `P${task.priority}` : "",
    deadline: task.deadline, creatorName, assigneeName, assigneeUserId: assigneeUserId ?? "", assigneeUserIdStatus: assigneeUserIdStatus ?? "not_requested", descriptionText: bugStepsText(task.description),
    aiStatus: aiSummary?.status ?? "not_requested", aiFailureReason: aiSummary?.status === "unavailable" ? aiSummary.reason : "",
    aiSummaryText: aiSummary?.status === "generated" ? aiSummary.items.map(item => `${summaryLabels[item.ref]}：${item.text}`).join("\n") : "",
    attachments: attachments.map(({ text: _text, ...file }) => file),
    attachmentsText: attachments.map(file => `${file.name}（${attachmentStatus(file)}）\n${file.url}`).join("\n"), taskUrl: url };
}
export function zentaoTaskNotificationRules(enabled: boolean, connectorEnabled: boolean): NotificationRule[] {
  if (!enabled) return [];
  return [{ id: "zentao-task-created-test", name: "ZenTao task creation test notification", sources: ["zentao"], eventTypes: ["zentao_task_created"],
    channels: ["dingtalk-zentao-test"], dedupWindowMs: 86_400_000,
    render(event) {
      const { task, projectName, creatorName, assigneeName, attachments, aiSummary, url } = event.payload as TaskCreatedPayload;
      const sections = [`### [测试] ${plain(projectName)} · 任务 #${task.id}`, plain(task.title),
        `类型：${plain(types[task.type] ?? task.type)} · 优先级：${task.priority ? `P${task.priority}` : "未设置"} · ${plain(statuses[task.status] ?? task.status)}`,
        ...(task.deadline ? [`截止日期：${plain(task.deadline)}`] : []), "────────────────"];
      if (aiSummary?.status === "generated") sections.push(...aiSummary.items.map(item => `**${summaryLabels[item.ref]}**：${plain(item.text, 120)}`));
      else sections.push(plain(bugStepsText(task.description) || "暂无任务描述，请查看详情。", 600),
        ...(aiSummary?.status === "unavailable" ? ["AI 摘要暂不可用，以上为任务原文。"] : []));
      if (attachments.length) sections.push("────────────────", "**附件与资料**", ...attachments.slice(0, 8).map(file =>
        `- ${plain(file.name, 60)}：${attachmentStatus(file)}`), ...(attachments.length > 8 ? [`其余 ${attachments.length - 8} 项请查看任务。`] : []));
      sections.push("────────────────", `创建人：${plain(creatorName)}`, `指派给：${plain(assigneeName)}`);
      return { title: `[测试] 禅道新增任务 #${task.id}`, markdown: sections.join("\n\n"), atAll: false,
        actions: [{ title: "查看任务及附件", url, openIn: "browser" }] };
    } }, ...(connectorEnabled ? [{ id: "zentao-task-created-connector", name: "ZenTao task connector forwarding", sources: ["zentao"],
      eventTypes: ["zentao_task_created"], channels: ["dingtalk-zentao-connector"], dedupWindowMs: 86_400_000,
      render(event) { return { title: "禅道新增任务", markdown: "", data: taskConnectorPayload(event as DomainEvent<TaskCreatedPayload>) }; },
    } satisfies NotificationRule] : [])];
}
