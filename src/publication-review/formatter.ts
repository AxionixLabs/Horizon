import { normalizeCommitMarkdown } from "../git-push-formatter.js";
import type { RenderedMessage } from "../notifications/types.js";
import type { PublicationReviewPayload } from "./event.js";

export function formatPublicationReview(data: PublicationReviewPayload, atUserId: string): RenderedMessage {
  const counts = `修改 ${data.counts.modified} 项 · 移除 ${data.counts.removed} 项 · 新增 ${data.counts.added} 项`;
  const examples = data.aiSummary ? `**AI 变更摘要**\n${normalizeCommitMarkdown(data.aiSummary)}`
    : data.examples.length ? `本次涉及：${data.examples.map(normalizeCommitMarkdown).join("、")}等内容。` : "请进入管理页核对具体变更。";
  const pending = data.status === "pending";
  const status = pending ? "🟠 **等待管理员确认**" : data.status === "approved"
    ? (data.reviewMode === "ai" ? "✅ **AI 审核通过**" : "✅ **管理员已同意**") : "⛔ **管理员已拒绝**";
  const detail = pending ? "确认前保留线上版本；同批次新增内容一起等待。确认后自动构建发布。"
    : data.status === "approved" ? "审核已通过，将自动构建发布；成功上线后另行通知。"
    : `**拒绝原因：** ${normalizeCommitMarkdown(data.reason!)}\n\n本批次不发布，网站保留当前版本。修改原稿后重新审核。`;
  const url = pending ? data.url : new URL("/admin/", data.url).href;
  const reviewer = data.reviewMode === "ai" ? "AstraQA" : data.actor!;
  return {
    title: pending ? "NEEWER · 文档发布审核" : "NEEWER · 文档审核结果",
    markdown: ["**NEEWER · 文档发布审核**", "", status, "",
      pending ? `@${atUserId}` : `审核人：${normalizeCommitMarkdown(reviewer)}`, "", `**${counts}**`, "",
      examples, "", detail, "", "请在公司内网打开管理页。"].join("\n"),
    actions: [{ title: pending ? "查看并确认" : "查看发布管理", url }],
    ...(pending ? { atUserIds: [atUserId] } : {}),
  };
}
