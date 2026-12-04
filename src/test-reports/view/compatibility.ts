import type { ReportCompatibilityGroup, ReportCompatibilityTask } from "../compatibility.js";
import { reportHtml as h } from "../html.js";
import { reportStatusLabel } from "../presentation.js";
import { icon } from "./shared.js";

function renderTargets(targets: ReportCompatibilityTask["targets"]): string {
  return `<div class="rd-platform-results">${targets.map(target => `<span title="${h(target.name)}">${h(reportStatusLabel(target.progress))}${target.status === "blocked" ? " · 阻塞" : ""}</span>`).join("")}</div>`;
}

function renderCompatibilityPlatform(group: ReportCompatibilityGroup, task: ReportCompatibilityTask, taskName: string): string {
  const fallback = icon(["windows", "macos", "server"].includes(group.platform) ? "desktop" : "phone");
  const systems = task.systems.length
    ? `<ul class="rd-system-list" aria-label="${h(taskName)} · ${h(group.label)} 兼容系统">${task.systems.map(system => `<li class="rd-system-card" title="${h(`${system.system} ${system.version}`)}">${fallback}<img data-report-system-logo="${h(system.systemId)}" data-report-system-version="${h(system.version)}" data-report-system-platform="${h(system.platform)}" alt="${h(`${system.system} ${system.version}`)}" width="36" height="36" hidden></li>`).join("")}</ul>`
    : `<p class="rd-compatibility-empty">该需求未配置兼容系统</p>`;
  const targets = task.targets.length ? task.targets : group.targets;
  return `<section class="rd-compatibility-group" data-report-platform="${h(group.platform)}"><header class="rd-compatibility-heading"><div class="rd-platform-name"><span class="rd-platform-logo">${fallback}<img data-report-platform-logo="${h(group.platform)}" alt="" width="28" height="28" hidden></span><div><h3>${h(group.label)}</h3><small>${task.systems.length} 个系统版本</small></div></div>${renderTargets(targets)}</header>${systems}</section>`;
}

export function renderReportCompatibility(groups: ReportCompatibilityGroup[]): string {
  const requirements = new Map<string, { candidateId?: string; title?: string; platforms: Array<{ group: ReportCompatibilityGroup; task: ReportCompatibilityTask }> }>();
  for (const group of groups) for (const task of group.tasks) {
    const key = `${task.candidateId ?? ""}\u0000${task.title ?? ""}`;
    const requirement = requirements.get(key) ?? { candidateId: task.candidateId, title: task.title, platforms: [] };
    requirement.platforms.push({ group, task });
    requirements.set(key, requirement);
  }
  const entries = [...requirements.values()];
  const showRequirementTitles = entries.length > 1 || entries.some(requirement => requirement.title);
  return `<div class="rd-compatibility-requirements">${entries.map((requirement, index) => {
    const taskName = requirement.title || "当前需求";
    const taskTitle = entries.length > 1
      ? `<span class="rd-compatibility-requirement-disabled" aria-disabled="true" title="合并报告中的需求暂不支持跳转">${h(taskName)}</span>`
      : requirement.candidateId
        ? `<a href="/management?task=${encodeURIComponent(requirement.candidateId)}#tasks" target="_blank" rel="noopener noreferrer">${h(taskName)}</a>`
        : h(taskName);
    const heading = showRequirementTitles ? `<header class="rd-compatibility-requirement-heading"><span class="rd-compatibility-requirement-index">${index + 1}</span><h3>${taskTitle}</h3></header>` : "";
    const platforms = requirement.platforms.map(({ group, task }) => renderCompatibilityPlatform(group, task, taskName)).join("");
    return `<article class="rd-compatibility-requirement" data-report-requirement="${h(requirement.candidateId ?? String(index))}">${heading}<div class="rd-compatibility-platform-list">${platforms}</div></article>`;
  }).join("")}</div>`;
}
