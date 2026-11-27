import type { ReportTaskWorkspace } from "./types.js";
import { reportHtml as h, reportProjectLogo } from "./html.js";
import { platformLabel } from "../release-testing/catalog.js";
import { reportApprovalLabel } from "./presentation.js";

export function reportWorkspaceUrl(candidateId: string, reportId?: string, unsaved = false): string {
  const params = new URLSearchParams({ candidateId });
  if (reportId) params.set("report", reportId);
  if (unsaved) params.set("unsaved", "1");
  return `/api/v1/test-reports/workspace?${params}`;
}

export function renderWorkspaceControls(workspace: ReportTaskWorkspace, unsaved: boolean, selectedId?: string): string {
  const ready = workspace.targets.filter(target => target.ready);
  const fallback = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="4" y="3" width="16" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';
  return `<section class="rw-controls" data-workspace-controls aria-label="报告生成"><div class="rw-context"><div class="rw-project"><img class="rw-project-logo" src="${h(reportProjectLogo(workspace))}" alt="" width="40" height="40"><div><span>${h(workspace.projectName)} / 测试报告</span><h1 title="${h(workspace.title)}">${h(workspace.title)}</h1></div></div><button class="rd-control rw-history-trigger" type="button" data-workspace-history-open aria-haspopup="dialog" aria-controls="workspace-history-dialog">报告记录<span data-workspace-history-count>${workspace.reports.filter(item => !item.deletedAt).length}</span></button></div>
<form data-workspace-generate><fieldset aria-describedby="workspace-scope-help"${!workspace.canGenerate || unsaved ? " disabled" : ""}><legend>报告覆盖平台</legend><p id="workspace-scope-help" class="rw-scope-help">仅待签发平台可选，可单独生成或合并生成</p><div class="rw-targets">${workspace.targets.map(target => `<label title="${target.ready ? "待签发，可生成报告" : "完成内测并进入待签发后可生成报告"}"><input type="checkbox" name="target" value="${h(target.id)}"${target.ready ? " checked" : " disabled"}><span class="rw-platform-logo">${fallback}<img data-report-platform-logo="${h(target.platform)}" alt="" width="28" height="28" hidden></span><span class="rw-target-copy"><span>${h(platformLabel(target.platform))}</span><small>${target.ready ? "待签发" : "暂不可选"}</small></span></label>`).join("")}</div></fieldset><div class="rw-generation-action"><p class="rw-selection" data-workspace-selection aria-live="polite">${ready.length ? `<strong>${ready.length}</strong> 个平台<span aria-hidden="true">→</span><strong>1</strong> 份报告` : "尚未选择平台"}</p><button type="submit" class="rd-control rd-primary rw-generate" aria-describedby="workspace-feedback"${!workspace.canGenerate || !ready.length || unsaved ? " disabled" : ""}><svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 3H5v18h14V7l-4-4H8Zm6 0v5h5M8 12h8M8 16h6"/></svg><span data-workspace-generate-label>生成测试报告</span></button><p class="rw-generation-note">内容未变时复用当前版本</p></div></form>
<p class="rw-feedback" id="workspace-feedback" data-workspace-feedback role="status">${workspaceFeedback(workspace, unsaved)}</p></section>${renderWorkspaceHistoryDialog(workspace, selectedId, unsaved)}`;
}

export function workspaceFeedback(workspace: ReportTaskWorkspace, unsaved: boolean): string {
  return unsaved ? "原任务有未保存的修改，请保存后重新打开报告工作页。" : !workspace.canGenerate ? "仅任务主责或管理员可生成；可查看已有报告。" : !workspace.targets.some(target => target.ready) ? "平台完成内测并进入待签发后，可在这里生成报告。" : "生成后仍待签发，可修正正文与遗留缺陷清单";
}

export function renderWorkspacePreparation(): string {
  return `<section class="rd-reading-content rw-empty" aria-labelledby="workspace-preparation-title"><div class="rw-preparation-copy"><span class="rw-preparation-label">报告尚未生成</span><h2 id="workspace-preparation-title">准备生成报告</h2><p>确认上方平台范围，将本次任务的测试内容汇总为一份报告。</p><span class="rw-preparation-note">生成后可修正正文、签发和下载</span></div><dl class="rw-report-contents"><div><dt>版本内容</dt><dd>汇总所选平台的提测内容与需求</dd></div><div><dt>兼容性与适配</dt><dd>展示测试方案中已配置的兼容范围</dd></div><div><dt>遗留缺陷</dt><dd>采集未解决 BUG，可删除与本次无关的条目</dd></div></dl></section>`;
}

export function renderWorkspaceHistory(workspace: ReportTaskWorkspace, selectedId?: string, unsaved = false): string {
  return `<ol class="rw-history-list">${workspace.reports.map(item => {
    const state = item.deletedAt ? "已删除" : !item.isCurrent ? "已替换" : reportApprovalLabel(item.approvalState);
    const date = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(item.generatedAt));
    const content = `<div class="rw-history-title"><strong>第 ${item.version ?? "—"} 版</strong><span data-history-state>${h(state)}</span></div><span class="rw-history-platforms">${h(item.platforms.map(platformLabel).join(" / ") || "报告已删除")}</span><time datetime="${h(item.generatedAt)}">${h(date)}</time>`;
    return `<li data-history-id="${h(item.id)}">${item.deletedAt ? `<div class="rw-deleted">${content}</div>` : `<a href="${h(reportWorkspaceUrl(workspace.candidateId, item.id, unsaved))}"${item.id === selectedId ? ' aria-current="page"' : ""}>${content}</a>`}</li>`;
  }).join("") || '<li class="rw-history-empty">还没有生成报告</li>'}</ol>`;
}

function renderWorkspaceHistoryDialog(workspace: ReportTaskWorkspace, selectedId?: string, unsaved = false): string {
  return `<dialog class="rw-history-dialog" id="workspace-history-dialog" aria-labelledby="workspace-history-title"><header><div><h2 id="workspace-history-title">报告记录</h2><p>${h(workspace.title)}</p></div><button class="rd-control rd-icon-only" type="button" data-workspace-history-close aria-label="关闭报告记录" autofocus><svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button></header><nav aria-label="报告历史" data-workspace-history>${renderWorkspaceHistory(workspace, selectedId, unsaved)}</nav><footer><span>当前任务的生成记录</span><a class="rd-control" href="/management#reports">全部报告</a></footer></dialog>`;
}
