import type { RenderedMessage } from "../notifications/types.js";
import type { QaDigest } from "./digest.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";

function escape(value: string, length: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  const characters = Array.from(clean);
  const clipped = characters.length > length ? characters.slice(0, length - 1).join("") + "…" : clean;
  return clipped.replace(/@/g, "＠").replace(/[\\`*_{}\[\]()<>#!|]/g, "\\$&");
}

export function formatQaDigest(digest: QaDigest): RenderedMessage {
  const title = `${digest.profile === "web" ? "Web" : "App"} QA 日报 · ${digest.date.slice(5)}`;
  const at = shanghaiDateTime(new Date(digest.collectedAt)).slice(11, 16);
  const baseline = digest.comparison ? `较 ${digest.comparison.date.slice(5)} ${shanghaiDateTime(new Date(digest.comparison.collectedAt)).slice(11, 16)}`
    : digest.baselineStatus === "first" ? "首次建立基线" : "暂无可比昨日基线";
  const blocks = [`### ${title}`, `截至 ${at}${digest.failed ? "" : ` · ${baseline}`}`];
  const productName = (name: string) => escape(digest.profile === "web" ? name
    : name.replace(/^NEEWER\s+/i, "").replace(/^Control Center$/i, "NCC"), 30);
  if (digest.failed) {
    blocks.push("今日汇总生成失败，禅道数据暂不可用。");
  } else {
    const counts = digest.totals ?? digest.products.reduce((sum, product) => ({ active: sum.active + product.active,
      regression: sum.regression + product.regression, postponed: sum.postponed + (product.postponed ?? 0),
      other: sum.other + (product.other ?? 0) }), { active: 0, regression: 0, postponed: 0, other: 0 });
    const delta = (key: "active" | "regression") => {
      const value = digest.comparison?.delta[key];
      return value === undefined ? "" : value === 0 ? "（持平）" : `（${value > 0 ? "+" : ""}${value}）`;
    };
    blocks.push(`**待修复 ${counts.active}${delta("active")} · 待回归 ${counts.regression}${delta("regression")}**`);
    const otherCounts = [counts.postponed ? `延期 ${counts.postponed}` : "", counts.other ? `其他处置未关闭 ${counts.other}` : ""].filter(Boolean);
    if (otherCounts.length) blocks.push(otherCounts.join(" · "));
    const products: string[] = [];
    const empty: string[] = [];
    for (const product of digest.products) {
      const values = [product.active ? `待修复 ${product.active}` : "", product.regression ? `待回归 ${product.regression}` : "",
        product.postponed ? `延期 ${product.postponed}` : "", product.other ? `其他 ${product.other}` : ""].filter(Boolean);
      if (!values.length) { empty.push(productName(product.name)); continue; }
      products.push(`- ${productName(product.name)}：${values.join(" · ")}`);
    }
    if (empty.length) products.push(`- ${empty.join(" / ")}：无未关闭 BUG`);
    if (products.length) blocks.push(products.join("\n"));
    const changes = digest.sinceReport ?? digest.comparison;
    if (changes) {
      const count = (label: string) => changes.items.filter(item => item.changes.includes(label)).length;
      const flows = ["新建", "转待回归", "关闭", "重新激活"].filter(label => count(label) > 0).map(label => `${label} ${count(label)}`);
      blocks.push(`自 ${changes.date.slice(5)} 快照：${flows.length ? flows.join(" · ") : "新建、转待回归、关闭、重新激活均为 0"}`);
    }
    if (digest.backlog) {
      const b = digest.backlog;
      blocks.push(`${b.date.slice(5)} 首日清单：已闭环 ${b.closed}/${b.total}` + (b.missing ? ` · 待核实 ${b.missing}` : ""));
    }
    if (digest.weekly) {
      const week = digest.weekly;
      const delta = week.comparison?.delta.active;
      blocks.push(`**周五回顾** · 创建满 30 天仍待修复 ${week.agedActive}`
        + (delta === undefined ? " · 暂无上周同期基线" : ` · 较 ${week.comparison!.date.slice(5)} 待修复净变化 ${delta > 0 ? "+" : ""}${delta}`));
    }
    const summaries = digest.aiSummary?.status === "generated" ? digest.aiSummary.items.filter(item => item.text.trim()
      && (digest.highlights.some(bug => item.ref === `bug:${bug.id}`) || digest.products.some(product => item.ref === `product:${product.id}`))) : [];
    if (summaries.length || digest.highlights.length) {
      blocks.push(summaries.length ? "**AI 摘要**" : "**重点关注**");
      for (const item of digest.highlights) {
        const summary = summaries.find(entry => entry.ref === `bug:${item.id}`);
        if (summaries.length && !summary) continue;
        const scope = digest.products.length > 1 ? `${productName(item.product)} · ` : "";
        const age = item.openedToday ? "今日新建" : item.ageDays ? `创建已 ${item.ageDays} 天` : "创建不足 1 天";
        const changes = [...new Set(item.changes)].filter(label => !(item.openedToday && label === "新建")).slice(0, 2);
        blocks.push(`**[#${item.id}](${item.url}) · ${scope}${item.priority ? `P${item.priority}` : "优先级未设置"}**`,
          escape(summary?.text ?? item.title, summary ? 30 : 65),
          `${escape(item.owner || "未指派", 30)} · ${age}` + (changes.length ? ` · ${escape(changes.join("、"), 40)}` : ""));
      }
      for (const summary of summaries.filter(item => item.ref.startsWith("product:"))) {
        const product = digest.products.find(item => summary.ref === `product:${item.id}`)!;
        blocks.push(`**${productName(product.name)}**`, escape(summary.text, 30));
      }
    }
  }
  // DingTalk folds soft newlines into spaces; only list items share a paragraph.
  return { title, markdown: blocks.join("\n\n"),
    links: digest.failed ? [] : digest.highlights.map(item => ({ url: item.url, openIn: "browser" as const })), atAll: digest.profile !== "web",
    ...(digest.detailUrl && !digest.failed ? { actions: [{ title: "查看日报明细", url: digest.detailUrl, openIn: "window" as const }] } : {}),
    expiresAt: new Date(`${digest.date}T19:30:00+08:00`).toISOString() };
}
