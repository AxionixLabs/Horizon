import type { ReportRequirementSelection, ReportTaskWorkspace, TestReport } from "./types.js";
import { reportHtml as h, reportProjectLogo } from "./html.js";
import { platformLabel } from "../release-testing/catalog.js";
import { renderReportHistoryDialog, renderReportHistoryTrigger } from "./view/history.js";
import { releasePlatformOptions } from "./release-plan.js";
import { reportScopes } from "./scopes.js";

export function retainWorkspaceRequirements(workspace: ReportTaskWorkspace, selected: (ReportRequirementSelection & { owner: string })[]): ReportTaskWorkspace {
  const missing = selected.filter(task => task.candidateId !== workspace.candidateId && !workspace.relatedTasks?.some(current => current.candidateId === task.candidateId));
  return missing.length ? { ...workspace, relatedTasks: [...(workspace.relatedTasks ?? []), ...missing.map(task => ({ ...task,
    targets: task.targets.map(target => ({ ...target, ready: false, phase: "已移出项目、删除或归档，请移除该需求" })), reports: [] }))] } : workspace;
}

export function reportWorkspaceUrl(candidateId: string, reportId?: string, unsaved = false): string {
  const params = new URLSearchParams({ candidateId });
  if (reportId) params.set("report", reportId);
  if (unsaved) params.set("unsaved", "1");
  return `/api/v1/test-reports/workspace?${params}`;
}

export function workspaceRequirements(workspace: ReportTaskWorkspace) {
  const current = { candidateId: workspace.candidateId, title: workspace.title, owner: workspace.owner ?? "当前主责", targets: workspace.targets, reports: workspace.reports };
  return [...new Map([current, ...(workspace.relatedTasks ?? []).filter(task => task.candidateId !== workspace.candidateId)].map(task => [task.candidateId, task])).values()];
}

export function renderRelatedRequirements(workspace: ReportTaskWorkspace, selected = [workspace.candidateId]): string {
  const tasks = workspaceRequirements(workspace);
  return `<div class="rw-step-heading"><h2><b>2</b> 选择需求 <span data-related-count></span></h2><div class="rw-related-actions"><button type="button" class="rd-control" data-related-select-all>全选可用需求</button><button type="button" class="rd-control" data-related-clear>清空关联</button></div></div><div class="rw-related-scroll" tabindex="0" role="region" aria-label="本次发布需求"><table class="rw-related-table"><thead><tr><th scope="col">需求</th><th scope="col">主责</th><th scope="col">平台内测状态</th></tr></thead><tbody>${tasks.map(task => `<tr><th scope="row"><label class="rw-requirement-choice"><input type="checkbox" name="requirement" value="${h(task.candidateId)}" aria-label="${h(task.title)}"${selected.includes(task.candidateId) ? " checked" : ""}${task.candidateId === workspace.candidateId || (!selected.includes(task.candidateId) && !task.targets.some(target => target.ready)) ? " disabled" : ""}><span title="${h(task.title)}"><strong class="rw-requirement-name">${h(task.title)}</strong>${task.candidateId === workspace.candidateId ? '<small class="rw-task-reference">发起需求</small>' : ""}${tasks.filter(item => item.title === task.title).length > 1 ? `<small class="rw-task-reference">编号 ${h(task.candidateId.slice(-8))}</small>` : ""}</span></label></th><td>${h(task.owner)}</td><td><div class="rw-requirement-platforms">${[...new Map(task.targets.map(target => [target.id, target])).values()].map(target => `<span title="提测版本：${h(target.version || "未填写")}"><strong>${h(platformLabel(target.platform))}</strong><small>${target.ready ? "内测已完成" : h(target.phase || "内测未完成")}</small></span>`).join("")}</div></td></tr>`).join("")}</tbody></table></div>`;
}

export function releasePlatformPhase(choice: ReturnType<typeof releasePlatformOptions>[number]): string | undefined {
  const applicable = choice.members.filter(member => member.applicable), phase = applicable[0]?.reason;
  return phase && ["待签发", "待发布", "已上线"].includes(phase) && applicable.every(member => member.reason === phase) ? phase : undefined;
}

export function renderReleasePlatforms(workspace: ReportTaskWorkspace, selected: string[], checked?: string[]): string {
  const choices = releasePlatformOptions(workspaceRequirements(workspace).filter(task => selected.includes(task.candidateId)));
  const fallback = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="4" y="3" width="16" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';
  return choices.map(choice => {
    const details = choice.members.map(member => `${member.title}：${!member.applicable ? "不涉及" : member.ready ? "内测已完成" : member.reason}`).join("；");
    const status = releasePlatformPhase(choice) ?? `${choice.completed}/${choice.total} 已完成`;
    return `<label title="${h(details)}"><input type="checkbox" name="target" value="${choice.platform}" aria-label="${h(platformLabel(choice.platform))}"${choice.ready && (checked === undefined || checked.includes(choice.platform)) ? " checked" : ""}${choice.ready ? "" : " disabled"}><span class="rw-platform-logo">${fallback}<img data-report-platform-logo="${choice.platform}" alt="" width="28" height="28" hidden></span><span class="rw-target-copy"><span>${h(platformLabel(choice.platform))}</span><small>${h(status)}${choice.members.some(member => !member.applicable) ? ` · ${choice.members.filter(member => !member.applicable).length} 个不涉及` : ""}</small></span></label>`;
  }).join("");
}

export function suggestedReleaseVersion(workspace: ReportTaskWorkspace): string {
  const latest = workspace.reports.find(report => report.isCurrent && report.release)?.release?.version;
  const versions = [...new Set(workspace.targets.map(target => target.version?.trim()).filter(Boolean))];
  return latest ?? (versions.length === 1 ? versions[0]! : "");
}

export function renderWorkspaceControls(workspace: ReportTaskWorkspace, unsaved: boolean, report?: TestReport): string {
  const selectedIds = report ? reportScopes(report).map(scope => scope.candidateId) : [workspace.candidateId];
  const selectedPlatforms = report ? [...new Set(report.model.release?.platforms ?? report.model.platformResults.map(target => target.platform))] : undefined;
  const frozenRequirements = (report?.model.requirements ?? []).map(task => ({
    candidateId: task.candidateId, title: task.title, owner: task.owner,
    targets: task.platforms.map(target => ({ id: target.targetId, platform: target.platform, version: target.version, ready: false })),
  }));
  workspace = retainWorkspaceRequirements(workspace, frozenRequirements);
  const initialSelection = h(JSON.stringify({ platforms: selectedPlatforms, requirements: frozenRequirements }));
  const signedCount = workspace.reports.filter(report => report.approvalState === "signed").length;
  return `<section class="rw-controls" data-workspace-owner="${workspace.canGenerate}" data-workspace-controls aria-label="报告生成"><div class="rw-context"><div class="rw-project"><img class="rw-project-logo" src="${h(reportProjectLogo(workspace))}" alt="" width="40" height="40"><div><span>${h(workspace.projectName)} / 测试报告</span><h1>版本测试报告</h1></div></div>${renderReportHistoryTrigger(signedCount)}</div>
<form data-workspace-generate data-workspace-initial-selection="${initialSelection}"><fieldset aria-describedby="workspace-scope-help"${!workspace.canGenerate || unsaved ? " disabled" : ""}><legend class="rw-form-legend">版本测试报告</legend><label class="rw-release-version"><span><b>1</b> 发布版本</span><input name="releaseVersion" value="${h(report?.model.release?.version ?? suggestedReleaseVersion(workspace))}" required maxlength="80" placeholder="例如 1.3.0" autocomplete="off"></label><section class="rw-release-step"><div data-related-requirements>${renderRelatedRequirements(workspace, selectedIds)}</div></section><section class="rw-release-step"><div class="rw-step-heading"><h2><b>3</b> 选择发布平台</h2><p id="workspace-scope-help" class="rw-scope-help">涉及该平台的需求须全部完成内测</p></div><div class="rw-targets">${renderReleasePlatforms(workspace, selectedIds, selectedPlatforms)}</div><p class="rw-platform-status" data-release-platform-status></p></section><p class="rw-scope-warning" data-workspace-version-warning role="status" hidden></p></fieldset><div class="rw-generation-action"><p class="rw-selection" data-workspace-selection aria-live="polite">选择需求和平台</p><button type="submit" class="rd-control rd-primary rw-generate" aria-describedby="workspace-feedback" disabled><svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 3H5v18h14V7l-4-4H8Zm6 0v5h5M8 12h8M8 16h6"/></svg><span data-workspace-generate-label>生成测试报告</span></button><p class="rw-feedback" id="workspace-feedback" data-workspace-feedback role="status">${workspaceFeedback(workspace, unsaved)}</p></div></form></section>${renderReportHistoryDialog(workspace.title)}<dialog class="rd-bug-dialog rw-regenerate-dialog" aria-labelledby="regenerate-title"><header><h2 id="regenerate-title">重新采集报告内容</h2></header><p>发布范围或源数据有变化时，将覆盖当前未签发报告；人工修正和已移除的缺陷不会自动沿用。已签发报告保留在报告记录中。</p><footer><button class="rd-control" type="button" data-regenerate-cancel>保留当前报告</button><button class="rd-control rd-primary" type="button" data-regenerate-confirm>重新生成</button></footer></dialog>`;
}

export function workspaceFeedback(workspace: ReportTaskWorkspace, unsaved: boolean): string {
  return unsaved ? "原任务有未保存的修改，请保存后重新打开报告工作页。" : !workspace.canGenerate ? workspace.generationBlockedReason ?? "仅当前任务主责可生成；可查看已有报告。" : !workspace.targets.some(target => target.ready) ? "暂无可生成的平台；已提交的申请请先撤回。" : "范围与内容未变时复用已有报告";
}

export function renderWorkspacePreparation(): string {
  return `<section class="rd-reading-content rw-empty" aria-labelledby="workspace-preparation-title"><div class="rw-preparation-copy"><h2 id="workspace-preparation-title">报告预览</h2><p>生成后在此查看正文与签发记录</p></div><dl class="rw-report-contents"><div><dt>版本内容</dt><dd>汇总所选需求及实际覆盖的平台</dd></div><div><dt>兼容性与适配</dt><dd>展示测试方案中已配置的兼容范围</dd></div><div><dt>遗留缺陷</dt><dd>采集未解决 BUG，可删除与本次无关的条目</dd></div></dl></section>`;
}
