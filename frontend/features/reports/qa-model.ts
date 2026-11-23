import type { QaProjectReview, QaRecentReport } from "../../../src/reporting/recent.js";
import { category } from "../../../src/reporting/bug-status.js";
import { reportParams, safeReportLink } from "./report-model.js";
export { qaProjectDisplayName, qaProjectRank } from "../../../src/reporting/qa-project-order.js";

export const qaStatusLabels = { active: "待修复", regression: "待回归", postponed: "延期", other: "其他未关闭", closed: "已关闭" };
export const qaOpenStates = ["active", "regression", "postponed", "other"] as const;
export const qaUnresolved = (totals: QaProjectReview["totals"]) => qaOpenStates.reduce((sum, state) => sum + totals[state], 0);
export function qaQuery(hash: string) {
  const source = reportParams(hash), query = new URLSearchParams({ profile: source.get("profile") === "web" ? "web" : "app" });
  for (const key of ["scope", "date"] as const) if (source.get(key)) query.set(key, source.get(key)!);
  if (source.get("all") === "1") query.set("all", "1");
  return query;
}
export function qaWeek(window: QaRecentReport["window"]) {
  const end = Date.parse(`${window.to}T00:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => new Date(end - (6 - i) * 86_400_000).toISOString().slice(0, 10));
}
export function qaDate(date: string) { return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`; }
export function qaWeekday(date: string) { return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][new Date(`${date}T00:00:00Z`).getUTCDay()]; }
export function qaBugUrl(baseUrl: string, id: number) {
  try { return safeReportLink(new URL(`bug-view-${id}.html`, baseUrl).href); } catch { return undefined; }
}
export function qaProjectBugs(project: QaProjectReview, showAll: boolean, search: string) {
  const query = search.trim().toLocaleLowerCase(), matchesProject = project.name.toLocaleLowerCase().includes(query);
  return project.bugs.filter(bug => (showAll || category(bug) !== "closed")
    && (!query || matchesProject || `${bug.id} ${bug.title} ${bug.owner}`.toLocaleLowerCase().includes(query)));
}
