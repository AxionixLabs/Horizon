import { groupReportCompatibility } from "../compatibility.js";
import { reportHtml } from "../html.js";
import { reportStatusLabel } from "../presentation.js";
import { icon } from "./shared.js";

export function renderReportCompatibility(groups: ReturnType<typeof groupReportCompatibility>): string {
  const h = reportHtml;
  return `<div class="rd-compatibility-groups">${groups.map(group => {
  const fallback = icon(["windows", "macos", "server"].includes(group.platform) ? "desktop" : "phone");
  const tasks = group.tasks.map((task, index) => {
    const taskName = task.title || "当前需求";
    const taskTitle = task.candidateId ? `<a href="/management?task=${encodeURIComponent(task.candidateId)}#tasks" target="_blank" rel="noopener noreferrer">${h(taskName)}</a>` : h(taskName);
    const targets = task.targets.map(target => `<span title="${h(target.name)}">${h(reportStatusLabel(target.progress))}${target.status === "blocked" ? " · 阻塞" : ""}</span>`).join("");
    const systems = task.systems.length
      ? `<div class="rd-compatibility-system-table" role="table" aria-label="${h(taskName)} 兼容系统"><div class="rd-compatibility-system-row rd-compatibility-system-head" role="row"><span role="columnheader">系统</span><span role="columnheader">版本</span></div>${task.systems.map(system => `<div class="rd-compatibility-system-row" role="row"><span role="cell"><strong>${h(system.system)}</strong></span><span role="cell"><code>${h(system.version)}</code></span></div>`).join("")}</div>`
      : `<p class="rd-compatibility-empty">该需求未配置兼容系统</p>`;
    return `<article class="rd-compatibility-task" data-report-requirement="${h(task.candidateId ?? String(index))}"><header><div class="rd-compatibility-task-title"><span class="rd-compatibility-task-index">${index + 1}</span><div><h4>${taskTitle}</h4><small>${task.systems.length} 个系统版本</small></div></div><div class="rd-compatibility-task-results">${targets}</div></header>${systems}</article>`;
  }).join("");
  return `<article class="rd-compatibility-group" data-report-platform="${h(group.platform)}"><header class="rd-compatibility-heading"><div class="rd-platform-name"><span class="rd-platform-logo">${fallback}<img data-report-platform-logo="${h(group.platform)}" alt="" width="28" height="28" hidden></span><div><h3>${h(group.label)}</h3><small>${group.tasks.length} 个需求 · ${group.systems.length} 个系统版本</small></div></div></header><div class="rd-compatibility-task-list">${tasks}</div></article>`;
}).join("")}</div>`;
}
