import type { ReleasePayload } from "./events/release.js";
import { normalizeCommitMarkdown } from "./git-push-formatter.js";
import type { RenderedMessage } from "./notifications/types.js";

/** NEEWER 发布通知使用品牌标题、简洁摘要与双按钮入口。 */
export function formatRelease(data: ReleasePayload): RenderedMessage {
  const time = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(data.occurredAt));
  const markdown = [
    "### NEEWER", "", "**ERP 操作说明中心**", "", "#### 发布成功", "",
    normalizeCommitMarkdown(data.summary), "", "---", "",
    `**${data.documents}** 份内容已同步上线`, "",
    "网页与 AI 操作指引已更新至同一版本。", "",
    `> ${normalizeCommitMarkdown(time)} · ${normalizeCommitMarkdown(data.actor)}  `,
    `> 版本 \`${data.version.slice(-8)}\` · 提交 \`${data.commit.slice(0, 8)}\``,
  ].join("\n");
  return {
    title: "NEEWER｜ERP 操作说明中心发布成功", markdown,
    text: `NEEWER · ERP 操作说明中心\n发布成功\n${data.summary}\n${data.documents} 份内容已上线\n${data.url}`,
    actions: [
      { title: "打开说明中心", url: data.url },
      { title: "查看发布记录", url: data.pipelineUrl },
    ],
  };
}
