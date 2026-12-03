import { PLATFORM_BRAND } from "../branding.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import { category } from "./bug-status.js";
import { previousDate } from "./snapshot.js";
import type { QaRecentReport, QaProjectReview } from "./recent.js";
import { qaProjectDisplayName, qaProjectRank } from "./qa-project-order.js";

const labels = { active: "待修复", regression: "待回归", postponed: "延期", other: "其他未关闭", closed: "已关闭" };
const states = ["active", "regression", "postponed", "other"] as const;
const unresolved = (totals: QaProjectReview["totals"]) => states.reduce((sum, state) => sum + totals[state], 0);
const dateLabel = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
function html(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
function bugLink(base: string, id: number) {
  try { const url = new URL(`bug-view-${id}.html`, base); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? html(url.href) : "#"; } catch { return "#"; }
}
const time = (value: string) => shanghaiDateTime(new Date(value)).replace("T", " ");

/** Script-free, printable version of the same seven-day project review. */
export function renderQaPage(view: QaRecentReport, showAll = false): string {
  const { snapshot } = view, title = "缺陷日报";
  const params = { profile: view.profile, scope: view.scope, ...(snapshot ? { date: snapshot.date } : {}) };
  const path = (extra: Record<string, string>) => html(`/reports/qa?${new URLSearchParams({ ...params, ...(showAll ? { all: "1" } : {}), ...extra })}`);
  const days = Array.from({ length: 7 }, (_, i) => previousDate(view.window.to, 6 - i)).map(date => {
    const saved = view.days.find(day => day.date === date);
    const content = `<span>${date === view.window.to ? "今天" : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][new Date(date).getUTCDay()]}</span><strong>${date.slice(5).replace("-", "/")}</strong><small>${saved ? `${unresolved(saved.totals)} 未关闭` : "未采集"}</small>`;
    return saved ? `<a class="qa-day" href="${path({ date })}"${date === view.selectedDate ? ' aria-current="date"' : ""}>${content}</a>` : `<span class="qa-day" aria-disabled="true">${content}</span>`;
  }).join("");
  let body = `<div class="qa-empty"><h2>${view.selectedDate ? `${dateLabel(view.selectedDate)} 尚无日报` : "最近一周暂无日报"}</h2><p>每日 17:30 完成采集后显示，未采集不代表没有 BUG</p></div>`;
  if (snapshot) {
    const metrics = states.map(state => `<div class="qa-metric"><span>${labels[state]}</span><strong>${snapshot.totals[state]}</strong><small>${snapshot.comparison ? `较前日 ${snapshot.comparison.delta[state] > 0 ? "+" : ""}${snapshot.comparison.delta[state]}` : "暂无前日对比"}</small></div>`).join("");
    const projects = snapshot.projects.map((project, index) => ({ project, index, displayName: qaProjectDisplayName(view.profile, project.name) }))
      .sort((a, b) => qaProjectRank(view.profile, a.project.name) - qaProjectRank(view.profile, b.project.name) || a.index - b.index)
      .map(({ project, displayName }) => {
        const bugs = project.bugs.filter(bug => showAll || category(bug) !== "closed");
        const counts = states.filter(state => project.totals[state] > 0).map(state => `<span>${labels[state]} <b>${project.totals[state]}</b></span>`).join("");
        const rows = bugs.map(bug => `<li class="qa-bug"><a class="qa-bug-title" href="${bugLink(view.baseUrl, bug.id)}"><span>#${bug.id}</span><strong>${html(bug.title)}</strong></a><span class="qa-bug-state" data-state="${category(bug)}">${labels[category(bug)]}</span><span class="qa-bug-priority" data-priority="${bug.priority}">${bug.priority ? `P${bug.priority}` : "未分级"}</span><span class="qa-bug-owner">${html(bug.owner || "未指派")}</span><time class="qa-bug-date">${time(new Date(bug.openedAt).toISOString()).slice(0, 10)}</time></li>`).join("");
        const changes = snapshot.comparison ? `<details class="qa-changes"><summary>较 ${dateLabel(snapshot.comparison.date)} 的变化 <span>${project.changes.length}</span></summary><p>两次采集间的净变化；移出范围的 BUG 需要核实，不计为关闭</p><ul>${project.changes.map(change => `<li><a href="${bugLink(view.baseUrl, change.id)}">#${change.id} ${html(change.title)}</a><span>${html(change.changes.join(" · "))}</span></li>`).join("")}</ul></details>` : "";
        return `<details class="qa-project" open><summary><span class="qa-project-chevron" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg></span><span class="qa-project-name">${html(displayName)}</span><span class="qa-project-counts">${counts}</span><span class="qa-project-total"><strong>${unresolved(project.totals)}</strong><span>未关闭</span></span></summary><div class="qa-project-body"><div class="qa-bug-heading"><h3>BUG 清单 <span>${bugs.length}</span></h3><span>按优先级排列</span></div><div class="qa-bug-columns"><span>BUG / 问题</span><span>状态</span><span>优先级</span><span>负责人</span><span>创建日期</span></div>${bugs.length ? `<ul class="qa-bugs">${rows}</ul>` : '<p class="qa-project-empty">当前筛选下没有 BUG</p>'}${changes}</div></details>`;
    }).join("");
    body = `<div class="qa-report"><section class="qa-overview"><div class="qa-overview-title"><div><span>${dateLabel(snapshot.date)} · ${snapshot.projects.length} 个项目</span><h2>项目质量概览</h2></div><p>采集于 ${html(time(snapshot.collectedAt))}（北京时间）<br>${snapshot.queuedAt ? "日报已入队，最终投递以通知中心为准" : "快照已保存"}</p></div><div class="qa-metrics"><div class="qa-metric-total"><strong>${unresolved(snapshot.totals)}</strong><span>未关闭 BUG</span></div>${metrics}</div></section>
      ${snapshot.observations.length ? `<details class="qa-observations"><summary>日报观察 <span>${snapshot.observations.length}</span></summary>${snapshot.observations.map(text => `<p>${html(text)}</p>`).join("")}</details>` : ""}
      <section class="qa-project-section"><div class="qa-project-toolbar"><div><h2>按项目查看</h2><span>${snapshot.projects.length} 个项目 · 点击项目展开清单</span></div></div><div class="qa-filters"><div class="qa-segment"><a href="${path({ all: "" })}"${showAll ? "" : ' aria-current="page"'}>未关闭</a><a href="${path({ all: "1" })}"${showAll ? ' aria-current="page"' : ""}>全部 BUG</a></div></div><div class="qa-project-list">${projects || '<p class="qa-empty">本次快照没有项目数据</p>'}</div></section></div>`;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · ${PLATFORM_BRAND.name}</title><link rel="icon" type="image/svg+xml" href="${PLATFORM_BRAND.logoUrl}"><link rel="stylesheet" href="/management/qa-report.css"></head><body class="qa-standalone"><main class="qa-workspace"><header class="qa-page-heading"><div><p class="qa-eyebrow">最近一周 · 每日质量回顾</p><h1>${title}</h1><p>按项目查看缺陷与进展</p></div><nav class="qa-heading-actions"><a href="${html(`/management#qa?${new URLSearchParams({ ...params, ...(showAll ? { all: "1" } : {}) })}`)}">在管理平台查看</a></nav></header><section class="qa-week-panel"><div class="qa-week-heading"><div class="qa-segment"><a href="/reports/qa?profile=app"${view.profile === "app" ? ' aria-current="page"' : ""}>App 日报</a><a href="/reports/qa?profile=web"${view.profile === "web" ? ' aria-current="page"' : ""}>Web 日报</a></div><span>${dateLabel(view.window.from)} — ${dateLabel(view.window.to)}<small>北京时间</small></span></div><div class="qa-week-days">${days}</div></section>${view.selectionReset ? `<p class="qa-note">${snapshot ? "仅展示最近 7 天，已切换至最近可用日报" : "所选日期已超出最近 7 天"}</p>` : ""}${body}<footer class="qa-footnote">日报记录采集时的禅道状态 · 未解决的 BUG 持续展示</footer></main></body></html>`;
}
