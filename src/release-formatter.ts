import type { ReleasePayload } from "./events/release.js";
import { normalizeCommitMarkdown } from "./git-push-formatter.js";
import type { RenderedMessage } from "./notifications/types.js";
import type { PipelineFailurePayload } from "./events/pipeline.js";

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

/** NEEWER 失败卡片突出处理入口，保留线上状态的实际核对空间。 */
export function formatPipelineFailure(data: PipelineFailurePayload): RenderedMessage {
  const name = data.repository.endsWith("/Neewer.Project.Docs") ? "ERP 操作说明中心" : data.projectName;
  const time = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(data.occurredAt));
  const failures = data.failures.length ? data.failures.map(normalizeCommitMarkdown).join("  \n") : "请查看失败详情，确认执行环节。";
  const markdown = ["### NEEWER", "", `**${normalizeCommitMarkdown(name)}**`, "", "#### 流水线未通过", "",
    normalizeCommitMarkdown(data.summary), "", "---", "", "**需要处理**", "", failures, "",
    `> ${normalizeCommitMarkdown(time)} · ${normalizeCommitMarkdown(data.actor)}  `,
    `> ${normalizeCommitMarkdown(data.branch)} · 提交 \`${data.commit.slice(0, 8)}\` · 流水线 #${data.pipelineId}`].join("\n");
  return { title: `NEEWER｜${name}流水线失败`, markdown, text: `${name}流水线失败\n${data.summary}\n${data.pipelineUrl}`,
    actions: [{ title: "查看失败详情", url: data.pipelineUrl }, { title: "查看本次提交", url: data.commitUrl }] };
}
