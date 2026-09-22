import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { QaReportConfig } from "./config.js";
import { buildDigest, type QaDigest } from "./digest.js";
import type { ZentaoBug, ZentaoProduct } from "./zentao.js";

export type QaProfile = "app" | "web";
export type QaData = Array<{ product: ZentaoProduct; bugs: ZentaoBug[] }>;
export interface QaTotals { active: number; regression: number; postponed: number; other: number }
export interface QaChange {
  id: number;
  product: string;
  title: string;
  url: string;
  changes: string[];
  before?: ZentaoBug;
  after?: ZentaoBug;
}
export interface QaComparison {
  date: string;
  collectedAt: string;
  delta: QaTotals;
  items: QaChange[];
}
export interface QaBaseline {
  date: string;
  collectedAt: string;
  bugs: Array<Pick<ZentaoBug, "id" | "product" | "title">>;
}
export interface QaBacklog extends QaTotals {
  date: string;
  total: number;
  closed: number;
  missing: number;
}
export interface QaSnapshot {
  scope: string;
  profile: QaProfile;
  date: string;
  collectedAt: string;
  data: QaData;
  digest: QaDigest;
  event?: DomainEvent<QaDigest>;
  queuedAt?: string;
}
export interface QaSnapshotIndex {
  date: string;
  collectedAt: string;
  totals: QaTotals;
  backlog?: QaBacklog;
  queuedAt?: string;
}

export function reportScope(config: QaReportConfig): string {
  return createHash("sha256").update(JSON.stringify({ version: 1, profile: config.profile ?? "app",
    installation: config.baseUrl, products: [...config.products].sort() })).digest("hex").slice(0, 24);
}

export function previousDate(date: string, days = 1): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

export function category(bug: ZentaoBug): keyof QaTotals | "closed" {
  if (bug.status === "closed") return "closed";
  if (bug.status === "active") return "active";
  if (bug.resolution === "fixed") return "regression";
  return bug.resolution === "postponed" ? "postponed" : "other";
}

export function totals(data: QaData): QaTotals {
  const result = { active: 0, regression: 0, postponed: 0, other: 0 };
  for (const { bugs } of data) for (const bug of bugs) {
    const group = category(bug);
    if (group !== "closed") result[group]++;
  }
  return result;
}

export function compareSnapshots(current: Pick<QaSnapshot, "data" | "collectedAt">,
  previous: Pick<QaSnapshot, "date" | "data" | "collectedAt">, baseUrl: string): QaComparison {
  const before = new Map(previous.data.flatMap(group => group.bugs.map(bug => [bug.id, bug] as const)));
  const after = new Map(current.data.flatMap(group => group.bugs.map(bug => [bug.id, bug] as const)));
  const names = new Map([...previous.data, ...current.data].map(group => [group.product.id, group.product.name]));
  const items: QaChange[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(id);
    const next = after.get(id);
    const changes: string[] = [];
    if (!next) changes.push("移出范围 / 待核实");
    else if (!old) changes.push(next.openedAt > Date.parse(previous.collectedAt)
      && next.openedAt <= Date.parse(current.collectedAt) ? "新建" : "新增进入范围");
    else {
      if (old.product !== next.product) changes.push("所属系统变化");
      if (category(old) !== category(next)) {
        const label = { active: "重新激活", regression: "转待回归", closed: "关闭", postponed: "延期", other: "其他处置" };
        changes.push(label[category(next)]);
      } else if (old.resolution !== next.resolution) changes.push("解决方式变化");
      if ((old.ownerAccount ?? old.owner) !== (next.ownerAccount ?? next.owner)) changes.push("改派");
      if (old.priority !== next.priority) changes.push("优先级变化");
      if (old.title !== next.title) changes.push("标题变化");
    }
    if (changes.length) {
      const bug = next ?? old!;
      items.push({ id, product: names.get(bug.product)!, title: bug.title,
        url: new URL(`bug-view-${id}.html`, baseUrl).href, changes, before: old, after: next });
    }
  }
  const a = totals(current.data), b = totals(previous.data);
  return { date: previous.date, collectedAt: previous.collectedAt, items,
    delta: { active: a.active - b.active, regression: a.regression - b.regression,
      postponed: a.postponed - b.postponed, other: a.other - b.other } };
}

export function initialBaseline(snapshot: QaSnapshot): QaBaseline {
  return { date: snapshot.date, collectedAt: snapshot.collectedAt,
    bugs: snapshot.data.flatMap(group => group.bugs.filter(bug => bug.status !== "closed")
      .map(({ id, product, title }) => ({ id, product, title }))) };
}

export function backlog(data: QaData, baseline: QaBaseline): QaBacklog {
  const bugs = new Map(data.flatMap(group => group.bugs.map(bug => [bug.id, bug] as const)));
  const result: QaBacklog = { date: baseline.date, total: baseline.bugs.length,
    active: 0, regression: 0, postponed: 0, other: 0, closed: 0, missing: 0 };
  for (const entry of baseline.bugs) {
    const bug = bugs.get(entry.id);
    if (!bug) result.missing++;
    else result[category(bug)]++;
  }
  return result;
}

export function createSnapshot(data: QaData, config: QaReportConfig, now: Date,
  baseline?: QaBaseline, yesterday?: QaSnapshot, lastReport?: QaSnapshot, weekAgo?: QaSnapshot): QaSnapshot {
  const scope = reportScope(config);
  const digest = buildDigest(data, config.baseUrl, now);
  const snapshot: QaSnapshot = { scope, profile: config.profile ?? "app", date: digest.date,
    collectedAt: digest.collectedAt, data, digest };
  const comparable = yesterday?.scope === scope && yesterday.date === previousDate(digest.date);
  digest.profile = snapshot.profile;
  digest.totals = totals(data);
  digest.baselineStatus = comparable ? "available" : baseline ? "missing" : "first";
  if (comparable) digest.comparison = compareSnapshots(snapshot, yesterday, config.baseUrl);
  if (lastReport?.scope === scope && lastReport.date < digest.date && lastReport.date !== yesterday?.date) {
    digest.sinceReport = compareSnapshots(snapshot, lastReport, config.baseUrl);
  }
  digest.backlog = backlog(data, baseline ?? initialBaseline(snapshot));
  const friday = new Date(snapshot.date).getUTCDay() === 5;
  if (friday) digest.weekly = {
    agedActive: data.flatMap(group => group.bugs).filter(bug => bug.status === "active" && now.getTime() - bug.openedAt >= 30 * 86_400_000).length,
    ...(weekAgo?.scope === scope && weekAgo.date === previousDate(snapshot.date, 7)
      ? { comparison: compareSnapshots(snapshot, weekAgo, config.baseUrl) } : {}),
  };
  if (config.publicUrl) {
    const url = new URL("/reports/qa", config.publicUrl);
    url.search = new URLSearchParams({ profile: snapshot.profile, scope, date: snapshot.date }).toString();
    digest.detailUrl = url.href;
  }
  // Keep changed/new issues visible after holidays; quiet old issues reappear only at aging milestones.
  const changes = new Map((digest.sinceReport ?? digest.comparison)?.items.map(item => [item.id, item.changes]));
  const oldBugs = new Map(yesterday?.data.flatMap(group => group.bugs.map(bug => [bug.id, bug] as const)));
  const highlights = data.flatMap(({ product, bugs }) => bugs.filter(bug => bug.status === "active").flatMap(bug => {
    const age = Math.max(0, Math.floor((now.getTime() - bug.openedAt) / 86_400_000));
    const old = oldBugs.get(bug.id);
    const oldAge = old && yesterday ? Math.floor((Date.parse(yesterday.collectedAt) - old.openedAt) / 86_400_000) : -1;
    const changed = changes.get(bug.id) ?? [];
    const milestone = [7, 30, 90].some(days => oldAge < days && age >= days);
    const newlyOpened = bug.openedAt >= Date.parse(`${snapshot.date}T00:00:00+08:00`);
    if (bug.priority !== 1 && !changed.length && !newlyOpened && !milestone && old && !(friday && age >= 30)) return [];
    const score = (bug.priority === 1 ? 100 : 0) + (changed.includes("重新激活") ? 80 : 0)
      + (changed.includes("优先级变化") ? 60 : 0) + (!bug.owner ? 40 : 0)
      + (newlyOpened || changed.includes("新建") ? 30 : 0) + (milestone ? 10 : 0);
    return [{ id: bug.id, product: product.name, title: bug.title, priority: bug.priority, owner: bug.owner,
      ageDays: age, openedToday: newlyOpened, url: new URL(`bug-view-${bug.id}.html`, config.baseUrl).href, changes: changed, score }];
  }));
  highlights.sort((a, b) => b.score - a.score || (a.priority || 5) - (b.priority || 5) || b.ageDays - a.ageDays || a.id - b.id);
  digest.highlights = highlights.slice(0, 3).map(({ score: _score, ...item }) => item);
  return snapshot;
}

export function snapshotIndex(snapshot: QaSnapshot): QaSnapshotIndex {
  return { date: snapshot.date, collectedAt: snapshot.collectedAt, totals: totals(snapshot.data),
    backlog: snapshot.digest.backlog, queuedAt: snapshot.queuedAt };
}
