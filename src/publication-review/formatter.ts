import { normalizeCommitMarkdown } from "../git-push-formatter.js";
import type { RenderedMessage } from "../notifications/types.js";
import type { PublicationReviewPayload } from "./event.js";

export function formatPublicationReviewCard(data: PublicationReviewPayload): RenderedMessage {
  const counts = `修改 ${data.counts.modified} 项 · 移除 ${data.counts.removed} 项 · 新增 ${data.counts.added} 项`;
  const examples = data.examples.length ? `本次涉及：${data.examples.map(normalizeCommitMarkdown).join("、")}等内容。` : "请进入管理页核对具体变更。";
  return {
    title: "NEEWER · 文档发布审核",
    markdown: ["**NEEWER · 文档发布审核**", "", "🟠 **等待管理员确认**", "", `**${counts}**`, "",
      examples, "", "确认前保留线上版本；同批次新增内容一起等待。确认后自动构建发布。"].join("\n"),
    actions: [{ title: "查看并确认", url: data.url }],
  };
}

export function formatPublicationReviewMention(data: PublicationReviewPayload, atUserId: string): RenderedMessage {
  const count = data.counts.modified + data.counts.removed;
  return {
    title: "NEEWER · 文档审核提醒",
    markdown: `@${atUserId}，操作说明中心有 **${count} 项变更待审核**，请点击审核卡片查看并确认。`,
    atUserIds: [atUserId],
  };
}
