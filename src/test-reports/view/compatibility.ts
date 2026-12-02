import { groupReportCompatibility } from "../compatibility.js";
import { reportHtml } from "../html.js";
import { reportStatusLabel } from "../presentation.js";
import { icon } from "./shared.js";

export function renderReportCompatibility(groups: ReturnType<typeof groupReportCompatibility>): string {
  const h = reportHtml;
  return `<div class="rd-compatibility-groups">${groups.map(group => {
  const fallback = icon(["windows", "macos", "server"].includes(group.platform) ? "desktop" : "phone");
  const systems = `<ul class="rd-system-list" aria-label="${h(group.label)} 兼容系统">${group.systems.map(system => `<li class="rd-system-card"><span class="rd-system-logo">${fallback}<img data-report-system-logo="${h(system.systemId)}" data-report-system-version="${h(system.version)}" data-report-system-platform="${h(system.platform)}" alt="" width="36" height="36" hidden></span><span class="rd-system-copy"><small>${h(system.system)}</small><strong>${h(system.version)}</strong>${system.taskTitles?.length ? `<small class="rd-system-coverage">${h(system.taskTitles.join("、"))}</small>` : ""}</span></li>`).join("")}</ul>`;
  return `<article class="rd-compatibility-group" data-report-platform="${h(group.platform)}"><header class="rd-compatibility-heading"><div class="rd-platform-name"><span class="rd-platform-logo">${fallback}<img data-report-platform-logo="${h(group.platform)}" alt="" width="28" height="28" hidden></span><div><h3>${h(group.label)}</h3></div></div><div class="rd-platform-results">${group.targets.map(target => `<span title="${h(target.name)}">${group.targets.length > 1 ? `${h(target.name)} · ` : ""}${h(reportStatusLabel(target.progress))}${target.status === "blocked" ? " · 阻塞" : ""}</span>`).join("")}</div></header>${systems}</article>`;
}).join("")}</div>`;
}
