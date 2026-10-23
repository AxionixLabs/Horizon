import { ZentaoClient } from "../reporting/zentao.js";
import type { ZentaoStatisticsConfig } from "./config.js";

const metrics = ["unclosed", "active", "regression", "postponed", "other"] as const;
type Counts = Record<typeof metrics[number], number>;
interface ProductStatistics extends Counts {
  recordKey: string; date: string; group: string; productId: number; productName: string; displayName: string;
}
export interface StatisticsPayload {
  schemaVersion: 2;
  event: "zentao.bug.statistics";
  scope: "unclosed";
  date: string;
  timezone: "Asia/Shanghai";
  startedAt: string;
  finishedAt: string;
  productCount: number;
  totals: Counts;
  groups: Array<Counts & { group: string; productCount: number }>;
  products: ProductStatistics[];
}

export function statisticsDate(now: Date): string { return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10); }
function timestamp(now: Date): string { return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 19).replace("T", " ") + " +08:00"; }
function empty(): Counts { return { unclosed: 0, active: 0, regression: 0, postponed: 0, other: 0 }; }

/** Read every selected product successfully before exposing a complete statistics payload. */
export async function collectStatistics(config: ZentaoStatisticsConfig, request: typeof fetch = fetch,
  now: () => Date = () => new Date()): Promise<StatisticsPayload> {
  const started = now();
  const date = statisticsDate(started);
  const deadline = AbortSignal.timeout(5 * 60_000);
  const client = new ZentaoClient(config.connection, (input, init) => request(input,
    { ...init, signal: AbortSignal.any([deadline, ...(init?.signal ? [init.signal] : [])]) }), { strictPagination: true });
  await client.authenticate();
  const products: ProductStatistics[] = [];
  const groups: StatisticsPayload["groups"] = [];
  const totals = empty();
  const seen = new Set<number>();
  for (const group of config.groups) {
    const selected = await client.products(group.products);
    const summary = { group: group.name, productCount: selected.length, ...empty() };
    for (const product of selected) {
      if (seen.has(product.id)) throw new Error("ZenTao statistics product appears in multiple groups");
      seen.add(product.id);
      const counts = empty();
      for (const bug of await client.bugs(product.id)) {
        if (bug.status === "closed") continue;
        const metric = bug.status === "active" ? "active" : bug.resolution === "fixed" ? "regression"
          : bug.resolution === "postponed" ? "postponed" : "other";
        counts.unclosed++;
        counts[metric]++;
      }
      products.push({ recordKey: `zentao-bug-stats:${date}:${product.id}`, date, group: group.name,
        productId: product.id, productName: product.name, displayName: product.name, ...counts });
      for (const key of metrics) { totals[key] += counts[key]; summary[key] += counts[key]; }
    }
    groups.push(summary);
  }
  const finished = now();
  if (statisticsDate(finished) !== date) throw new Error("ZenTao statistics collection crossed midnight");
  return { schemaVersion: 2, event: "zentao.bug.statistics", scope: "unclosed", date, timezone: "Asia/Shanghai",
    startedAt: timestamp(started), finishedAt: timestamp(finished), productCount: products.length, totals, groups, products };
}
