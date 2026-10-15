import type { AiSummary } from "../ai/summary.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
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
