import type { TestReportModel } from "../types.js";
import { groupReportCompatibility, compatibilityTable } from "../compatibility.js";
import { reportHtml } from "../html.js";
import { reportStatusLabel } from "../presentation.js";
import { icon } from "./shared.js";

export function renderReportCompatibility(groups: ReturnType<typeof groupReportCompatibility>, model: TestReportModel): string {
  const h = reportHtml, matrixBased = model.compatibilitySystems !== undefined;
  return `<div class="rd-compatibility-groups">${groups.map(group => {
  const table = compatibilityTable(group);
  const fallback = icon(["windows", "macos", "server"].includes(group.platform) ? "desktop" : "phone");
  const systems = group.systems ? `<ul class="rd-system-list" aria-label="${h(group.label)} 兼容系统">${group.systems.map(system => `<li class="rd-system-card"><span class="rd-system-logo">${fallback}<img data-report-system-logo="${h(system.systemId)}" data-report-system-version="${h(system.version)}" data-report-system-platform="${h(system.platform)}" alt="" width="36" height="36" hidden></span><span class="rd-system-copy"><small>${h(system.system)}</small><strong>${h(system.version)}</strong></span></li>`).join("")}</ul>` : `<div class="rd-table-wrap rd-devices" role="region" aria-label="${h(group.label)} 兼容机型" tabindex="0"><table><thead><tr>${table.headers.map(value => `<th>${h(value)}</th>`).join("")}</tr></thead><tbody>${table.rows.map(row => `<tr>${row.map(value => `<td>${h(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  return `<article class="rd-compatibility-group" data-report-platform="${h(group.platform)}"><header class="rd-compatibility-heading"><div class="rd-platform-name"><span class="rd-platform-logo">${fallback}<img data-report-platform-logo="${h(group.platform)}" alt="" width="28" height="28" hidden></span><div><h3>${h(group.label)}</h3></div></div><div class="rd-platform-results">${group.targets.map(target => `<span title="${h(target.name)}">${group.targets.length > 1 ? `${h(target.name)} · ` : ""}${h(reportStatusLabel(target.progress))}${target.status === "blocked" ? " · 阻塞" : ""}</span>`).join("")}</div></header>${systems}</article>`;
}).join("")}</div><p class="rd-footnote">${matrixBased ? "兼容矩阵" : "机型清单"}为计划范围，实际验证结果以执行证据为准</p>`;
}
