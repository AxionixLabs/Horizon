import { shanghaiDateTime } from "../integrations/work-calendar.js";
import type { QaReportRepository } from "./repository.js";
import { compareSnapshots, previousDate, totals, type QaChange, type QaProfile, type QaTotals } from "./snapshot.js";
import type { ZentaoBug } from "./zentao.js";

export interface QaProjectReview {
  id: number;
  name: string;
  totals: QaTotals;
  bugs: ZentaoBug[];
  changes: QaChange[];
}
export interface QaRecentReport {
  profile: QaProfile;
  scope: string;
  baseUrl: string;
  window: { from: string; to: string };
  days: Array<{ date: string; collectedAt: string; totals: QaTotals }>;
  selectedDate?: string;
  selectionReset: boolean;
  snapshot?: {
    date: string;
    collectedAt: string;
    queuedAt?: string;
    totals: QaTotals;
    comparison?: { date: string; delta: QaTotals };
    projects: QaProjectReview[];
    observations: string[];
  };
}

/** Seven Beijing calendar dates, including today. Old unresolved bugs remain in each day's snapshot. */
export async function readRecentQaReport(repository: QaReportRepository,
  options: { profile: QaProfile; scope: string; baseUrl: string; date?: string }, now = new Date()): Promise<QaRecentReport | undefined> {
  const to = shanghaiDateTime(now).slice(0, 10), from = previousDate(to, 6);
  const days = (await repository.list(options.scope)).filter(item => item.date >= from && item.date <= to)
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7)
    .map(({ date, collectedAt, totals: counts }) => ({ date, collectedAt, totals: counts }));
  const selectionReset = Boolean(options.date && (options.date < from || options.date > to));
  const selectedDate = selectionReset ? days[0]?.date : options.date ?? days[0]?.date;
  const view: QaRecentReport = { profile: options.profile, scope: options.scope, baseUrl: options.baseUrl,
    window: { from, to }, days, selectedDate, selectionReset };
  if (!selectedDate) return view;
  const previous = previousDate(selectedDate);
  const [snapshot, before] = await Promise.all([
    repository.get(options.scope, selectedDate),
    previous >= from ? repository.get(options.scope, previous) : undefined,
  ]);
  if (!snapshot) return view;
  if (snapshot.profile !== options.profile || snapshot.scope !== options.scope || snapshot.date !== selectedDate) return undefined;
  const comparison = before && before.profile === snapshot.profile && before.scope === snapshot.scope && before.date === previous
    ? compareSnapshots(snapshot, before, options.baseUrl) : undefined;
  const groups = new Map(snapshot.data.map(group => [group.product.id, group]));
  // Keep a disappeared project visible for its "missing / needs verification" changes.
  for (const change of comparison?.items ?? []) {
    const bug = change.after ?? change.before!;
    if (!groups.has(bug.product)) groups.set(bug.product, { product: { id: bug.product, name: change.product }, bugs: [] });
  }
  view.snapshot = {
    date: snapshot.date, collectedAt: snapshot.collectedAt, queuedAt: snapshot.queuedAt, totals: totals(snapshot.data),
    comparison: comparison && { date: comparison.date, delta: comparison.delta },
    observations: snapshot.digest.aiSummary?.status === "generated" ? snapshot.digest.aiSummary.items.map(item => item.text) : [],
    projects: [...groups.values()].map(group => ({ id: group.product.id, name: group.product.name, totals: totals([group]),
      bugs: [...group.bugs].sort((a, b) => (a.priority || 5) - (b.priority || 5) || a.openedAt - b.openedAt || a.id - b.id),
      changes: comparison?.items.filter(change => (change.after ?? change.before)?.product === group.product.id) ?? [] })),
  };
  return view;
}
