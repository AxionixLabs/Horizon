import type { RenderedMessage } from "../notifications/types.js";
import { formatAiSummary, type AiSummary } from "../ai/summary.js";
import { shanghaiDateTime } from "./calendar.js";
import type { ZentaoBug, ZentaoProduct } from "./zentao.js";

export interface ProductDigest extends ZentaoProduct {
  url: string;
  active: number;
  regression: number;
  opened: number;
  resolved: number;
  closed: number;
}

export interface QaDigest {
  date: string;
  collectedAt: string;
  products: ProductDigest[];
  highlights: Array<{ id: number; product: string; title: string; priority: number; owner: string; ageDays: number; url: string }>;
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
        owner: bug.owner, ageDays, url: new URL(`bug-view-${bug.id}.html`, baseUrl).href });
    }
    return { ...product, url: new URL(`bug-browse-${product.id}-all-all.html`, baseUrl).href,
      active: active.length,
      regression: bugs.filter((bug) => bug.status === "resolved" && bug.resolution === "fixed").length,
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
  return clipped.replace(/[\\`*_{}\[\]()<>#!|]/g, "\\$&");
}

export function formatQaDigest(digest: QaDigest): RenderedMessage {
  const title = `App QA 日报｜${digest.date.slice(5)}`;
  const lines = [`### 📋 ${title}`, `截至 ${shanghaiDateTime(new Date(digest.collectedAt)).slice(11, 16)}`, ""];
  const labels = new Map([...digest.products.map(product => [`product:${product.id}`, product.name] as const),
    ...digest.highlights.map(bug => [`bug:${bug.id}`, `${bug.product} #${bug.id}`] as const)]);
  const summary = digest.failed ? "" : formatAiSummary(digest.aiSummary, labels, "AI 摘要");
  if (digest.failed) {
    lines.push("今日汇总生成失败，禅道数据暂不可用。");
  } else {
    for (const product of digest.products) {
      lines.push(`**[${escape(product.name, 30)}](${product.url})** · 待修复 **${product.active}**｜待回归 **${product.regression}**`,
        `今日新增 **${product.opened}**｜解决 **${product.resolved}**｜关闭 **${product.closed}**`, "");
    }
    if (!summary && digest.highlights.length) {
      lines.push("**⚠️ 重点关注**");
      for (const item of digest.highlights) {
        const priority = item.priority ? `P${item.priority}` : "优先级未设置";
        const scope = digest.products.length > 1 ? `${escape(item.product, 20)} · ` : "";
        const age = item.ageDays >= 7 ? ` · 创建已 ${item.ageDays} 天` : "";
        lines.push(`- ${scope}${priority} · [#${item.id} ${escape(item.title, 45)}](${item.url}) · ${escape(item.owner || "未指派", 15)}${age}`);
      }
    }
  }
  return { title, markdown: lines.join("\n").trim() + summary, atAll: true,
    expiresAt: new Date(`${digest.date}T19:30:00+08:00`).toISOString() };
}
