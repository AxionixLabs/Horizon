import type { RenderedMessage } from "../notifications/types.js";
import { dingTalkBrowserUrl } from "../dingtalk.js";
import type { AiSummary } from "../ai/summary.js";
import { shanghaiDateTime } from "./calendar.js";
import type { ZentaoBug, ZentaoProduct } from "./zentao.js";
import type { QaBacklog, QaComparison, QaProfile, QaTotals } from "./snapshot.js";

export interface ProductDigest extends ZentaoProduct {
  url: string;
  active: number;
  regression: number;
  opened: number;
  resolved: number;
  closed: number;
  postponed?: number;
  other?: number;
}

export interface QaDigest {
  date: string;
  collectedAt: string;
  profile?: QaProfile;
  detailUrl?: string;
  totals?: QaTotals;
  baselineStatus?: "first" | "missing" | "available";
  comparison?: QaComparison;
  sinceReport?: QaComparison;
  backlog?: QaBacklog;
  weekly?: { agedActive: number; comparison?: QaComparison };
  products: ProductDigest[];
  highlights: Array<{ id: number; product: string; title: string; priority: number; owner: string; ageDays: number; url: string; changes?: string[]; openedToday?: boolean }>;
  failed?: boolean;
  aiSummary?: AiSummary;
}

export function buildDigest(
  data: Array<{ product: ZentaoProduct; bugs: ZentaoBug[] }>, baseUrl: string, now: Date,
): QaDigest {
  const date = shanghaiDateTime(now).slice(0, 10);
  const start = Date.parse(`${date}T00:00:00+08:00`);
  const today = (time?: number) => time !== undefined && time >= start && time <= now.getTime();
  const highlights: QaDigest["highlights"] = [];
  const products = data.map(({ product, bugs }) => {
    const active = bugs.filter((bug) => bug.status === "active");
    for (const bug of active) {
      const ageDays = Math.max(0, Math.floor((now.getTime() - bug.openedAt) / 86_400_000));
      if (bug.priority !== 1 && bug.owner && ageDays < 7) continue;
      highlights.push({ id: bug.id, product: product.name, title: bug.title, priority: bug.priority,
        owner: bug.owner, ageDays, openedToday: today(bug.openedAt), url: new URL(`bug-view-${bug.id}.html`, baseUrl).href });
    }
    return { ...product, url: new URL(`bug-browse-${product.id}-all-all.html`, baseUrl).href,
      active: active.length,
      regression: bugs.filter((bug) => bug.status === "resolved" && bug.resolution === "fixed").length,
      postponed: bugs.filter(bug => bug.status === "resolved" && bug.resolution === "postponed").length,
      other: bugs.filter(bug => bug.status === "resolved" && !["fixed", "postponed"].includes(bug.resolution)).length,
      opened: bugs.filter((bug) => today(bug.openedAt)).length,
      resolved: bugs.filter((bug) => today(bug.resolvedAt)).length,
      closed: bugs.filter((bug) => today(bug.closedAt)).length };
  });
  highlights.sort((a, b) => Number(b.priority === 1) - Number(a.priority === 1)
    || Number(Boolean(a.owner)) - Number(Boolean(b.owner)) || b.ageDays - a.ageDays || a.id - b.id);
  return { date, collectedAt: now.toISOString(), products, highlights: highlights.slice(0, 3) };
}

function escape(value: string, length: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  const clipped = Array.from(clean).slice(0, length).join("") + (Array.from(clean).length > length ? "…" : "");
  return clipped.replace(/@/g, "＠").replace(/[\\`*_{}\[\]()<>#!|]/g, "\\$&");
}

export function formatQaDigest(digest: QaDigest): RenderedMessage {
  const title = `${digest.profile === "web" ? "Web" : "App"} QA 日报 · ${digest.date.slice(5)}`;
  const at = shanghaiDateTime(new Date(digest.collectedAt)).slice(11, 16);
  const baseline = digest.comparison ? `较 ${digest.comparison.date.slice(5)} ${shanghaiDateTime(new Date(digest.comparison.collectedAt)).slice(11, 16)}`
    : digest.baselineStatus === "first" ? "首次建立基线" : "暂无可比昨日基线";
  const lines = [`### ${title}`, `截至 ${at}${digest.failed ? "" : ` · ${baseline}`}`, ""];
  if (digest.failed) {
    lines.push("今日汇总生成失败，禅道数据暂不可用。");
  } else {
    const counts = digest.totals ?? digest.products.reduce((sum, product) => ({ active: sum.active + product.active,
      regression: sum.regression + product.regression, postponed: sum.postponed + (product.postponed ?? 0),
      other: sum.other + (product.other ?? 0) }), { active: 0, regression: 0, postponed: 0, other: 0 });
    const delta = (key: "active" | "regression") => {
      const value = digest.comparison?.delta[key];
      return value === undefined ? "" : value === 0 ? "（持平）" : `（${value > 0 ? "+" : ""}${value}）`;
    };
    lines.push(`**待修复 ${counts.active}${delta("active")} ｜ 待回归 ${counts.regression}${delta("regression")}**`);
    if (counts.postponed || counts.other) lines.push(`延期 ${counts.postponed} ｜ 其他处置未关闭 ${counts.other}`);
    lines.push("");
    const empty: string[] = [];
    for (const product of digest.products) {
      if (!product.active && !product.regression && !product.postponed && !product.other) { empty.push(escape(product.name, 30)); continue; }
      lines.push(`${escape(product.name, 30)}：待修复 ${product.active} · 待回归 ${product.regression}`
        + (product.postponed ? ` · 延期 ${product.postponed}` : "") + (product.other ? ` · 其他 ${product.other}` : ""));
    }
    if (empty.length) lines.push(`${empty.join(" / ")}：无未关闭 BUG`);
    const changes = digest.sinceReport ?? digest.comparison;
    if (changes) {
      const count = (label: string) => changes.items.filter(item => item.changes.includes(label)).length;
      lines.push("", `自 ${changes.date.slice(5)} 快照：新建 ${count("新建")} · 转待回归 ${count("转待回归")} · 关闭 ${count("关闭")} · 重新激活 ${count("重新激活")}`);
    }
    if (digest.backlog) {
      const b = digest.backlog;
      lines.push(`首日清单：已闭环 ${b.closed}/${b.total} · 待核实 ${b.missing}`);
    }
    if (digest.weekly) {
      const week = digest.weekly;
      const delta = week.comparison?.delta.active;
      lines.push("", `**周五回顾** · 创建满 30 天仍待修复 ${week.agedActive}`
        + (delta === undefined ? " · 暂无上周同期基线" : ` · 较 ${week.comparison!.date.slice(5)} 待修复净变化 ${delta > 0 ? "+" : ""}${delta}`));
    }
    const summaries = digest.aiSummary?.status === "generated" ? digest.aiSummary.items.filter(item => item.text.trim()
      && (digest.highlights.some(bug => item.ref === `bug:${bug.id}`) || digest.products.some(product => item.ref === `product:${product.id}`))) : [];
    if (summaries.length || digest.highlights.length) {
      lines.push("", summaries.length ? "**AI 摘要**" : "**重点关注**");
      for (const item of digest.highlights) {
        const summary = summaries.find(entry => entry.ref === `bug:${item.id}`);
        if (summaries.length && !summary) continue;
        const scope = digest.products.length > 1 ? `${escape(item.product, 24)} · ` : "";
        lines.push("", `- **${scope}${item.priority ? `P${item.priority}` : "优先级未设置"} · [#${item.id}](${dingTalkBrowserUrl(item.url)})** ${escape(summary?.text ?? item.title, summary ? 180 : 65)}`,
          `  ${escape(item.owner || "未指派", 30)} · ${item.ageDays ? `创建已 ${item.ageDays} 天` : item.openedToday ? "今日新建" : "创建不足 1 天"}`
          + (item.changes?.length ? ` · ${item.changes.slice(0, 2).join("、")}` : ""));
      }
      for (const summary of summaries.filter(item => item.ref.startsWith("product:"))) {
        const product = digest.products.find(item => summary.ref === `product:${item.id}`)!;
        lines.push("", `- ${escape(product.name, 30)}：${escape(summary.text, 180)}`);
      }
    }
  }
  return { title, markdown: lines.join("\n").trim(), atAll: digest.profile !== "web",
    ...(digest.detailUrl && !digest.failed ? { actions: [{ title: "查看日报明细", url: digest.detailUrl }] } : {}),
    expiresAt: new Date(`${digest.date}T19:30:00+08:00`).toISOString() };
}
