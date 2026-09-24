import type { RenderedMessage } from "../notifications/types.js";
import type { PublicationReviewPayload } from "./event.js";
import { publicationProjects } from "../events/publication-project.js";

/** Bound the actual Markdown payload, keeping escapes and Unicode characters intact. */
function inline(value: string, maximum: number): string {
  const plain = value.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?:https?:\/\/|dingtalk:\/\/)\S+/gi, "")
    .replace(/<[^>]*>/g, "").replace(/@/g, "＠").replace(/\s+/g, " ").trim();
  const characters = Array.from(plain, character => character.replace(/([\\`*_{}\[\]()#+.!|>~-])/g, "\\$1"));
  if (Array.from(characters.join("")).length <= maximum) return characters.join("");
  let output = "";
  for (const character of characters) {
    if (Array.from(output + character).length > maximum - 1) break;
    output += character;
  }
  return output.trimEnd() + "…";
}

/** Select excerpts from existing evidence; never invent reasons or call AI again when rendering. */
function pendingSummary(data: PublicationReviewPayload): { overview: string; concerns: string[] } {
  const summary = data.aiSummary?.trim();
  const overview = summary?.split(/[。！？\n]+/).find(line => line.trim())
    ?.replace(/^(?:变更(?:摘要|概况)?|摘要)[：:]\s*/, "").trim()
    || data.examples.slice(0, 2).join("、") || "请查看管理页中的变更清单。";
  const concerns = data.counts.removed ? ["包含移除操作，须由人工确认。"] : [];
  if (data.aiUnavailable) concerns.push("AI 暂不可用，已转人工确认。");
  const section = summary?.match(/(?:需人工介入的原因|人工确认原因|待确认(?:事项)?|关注(?:事项)?|风险提示)[：:]\s*([\s\S]+)/)?.[1];
  if (section) {
    const items = section.replace(/(?:^|[。；;\n])\s*(?:第[一二三四五六七八九十]+|\d+[.、])[,，、：:]?\s*/g, "\n")
      .split(/[。；;\n]+/).map(item => item.trim()).filter(Boolean);
    for (const item of items) {
      if (/^(?:综上|因此|总之)/.test(item)) break;
      if (!concerns.includes(item) && item !== overview) concerns.push(item);
    }
  }
  return { overview, concerns: concerns.length ? concerns.slice(0, 2) : ["请核对完整变更与审核详情。"] };
}

export function formatPublicationReview(data: PublicationReviewPayload, atUserId?: string): RenderedMessage {
  const pending = data.status === "pending";
  const title = `NEEWER · ${data.group ? publicationProjects[data.group].name + " · " : ""}${pending ? (data.update ? "待审更新" : "文档待审") : data.status === "approved"
    ? (data.reviewMode === "ai" ? (data.group ? "自动审核通过" : "AI审核通过") : "审核通过") : "审核未通过"}`;
  const countText = (counts: PublicationReviewPayload["counts"]) => ([["added", "新增"], ["modified", "修改"], ["removed", "移除"]] as const)
    .filter(([key]) => counts[key] > 0).map(([key, label]) => `${label} ${counts[key]} 项`).join(" · ");
  const counts = (data.update ? "待发布：" : "") + countText(data.counts);
  const reviewer = data.reviewMode === "ai" ? "AstraQA" : inline(data.actor ?? "", 24);
  const icon = pending ? "⏳" : data.status === "approved" ? "✅" : "❌";
  const heading = data.group ? `NEEWER · ${publicationProjects[data.group].name}` : "NEEWER · 文档发布审核";
  const status = pending ? (data.update ? "待审更新" : "文档待审") : data.status === "approved"
    ? (data.reviewMode === "ai" ? "自动审核通过" : "审核通过") : "审核未通过";
  const lines = [`### ${heading}`, "", `**${icon} ${status}**`, "",
    pending ? (atUserId ? `@${atUserId}` : "等待管理员确认") : `审核人：${reviewer}`, "", counts, "", "---"];
  if (pending && data.update) {
    lines.push("", `较上次通知：${countText(data.update.counts)}`);
    if (data.update.examples.length) {
      const fixed = [...lines, "", "**本轮变更**：", "", "请以最新批次为准。"].join("\n");
      lines.push("", `**本轮变更**：${inline(data.update.examples.join("、"), Math.min(80, 300 - Array.from(fixed).length))}`);
    }
    lines.push("", "请以最新批次为准。");
  } else if (pending) {
    const { overview, concerns } = pendingSummary(data);
    const ending = "确认后自动构建发布。";
    const fixed = [...lines, "", "**变更**：", "", ...concerns.map(() => "- "), "", ending].join("\n");
    const available = 300 - Array.from(fixed).length;
    const concernLimit = Math.min(40, Math.floor(available / (concerns.length + 2)));
    const overviewLimit = Math.min(80, available - concernLimit * concerns.length);
    lines.push("", `**变更**：${inline(overview, overviewLimit)}`, "",
      ...concerns.map(item => `- ${inline(item, concernLimit)}`), "", ending);
  } else if (data.status === "approved") {
    lines.push("", "将自动构建发布，上线后另行通知。");
  } else {
    const ending = "本批次不发布，请修改后重审。";
    const fixed = [...lines, "", "**原因**：", "", ending].join("\n");
    lines.push("", `**原因**：${inline(data.reason ?? "请查看管理页。", Math.min(80, 180 - Array.from(fixed).length))}`, "", ending);
  }
  return { title, markdown: lines.join("\n"),
    actions: [{ title: pending ? "查看并确认" : "查看发布管理", url: pending ? data.url : new URL("./", data.url).href, openIn: "workspace" }],
    ...(pending && atUserId ? { atUserIds: [atUserId] } : {}),
  };
}
