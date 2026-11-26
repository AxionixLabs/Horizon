import type { ReportTaskWorkspace } from "./types.js";
import { reportHtml as h } from "./html.js";
import { platformLabel } from "../release-testing/catalog.js";
import { reportApprovalLabel } from "./presentation.js";

export function reportWorkspaceUrl(candidateId: string, reportId?: string, unsaved = false): string {
  const params = new URLSearchParams({ candidateId });
  if (reportId) params.set("report", reportId);
  if (unsaved) params.set("unsaved", "1");
  return `/api/v1/test-reports/workspace?${params}`;
}

export function renderWorkspaceControls(workspace: ReportTaskWorkspace, unsaved: boolean): string {
  const ready = workspace.targets.filter(target => target.ready);
  return `<section class="rw-controls" data-workspace-controls aria-label="报告生成"><div class="rw-context"><div><span>${h(workspace.projectName)} / 测试报告</span><h1 title="${h(workspace.title)}">${h(workspace.title)}</h1></div><a class="rd-control" href="/management#reports">全部报告</a></div>
<form data-workspace-generate><fieldset${!workspace.canGenerate || unsaved ? " disabled" : ""}><legend>报告覆盖平台</legend><div class="rw-targets">${workspace.targets.map(target => `<label title="${target.ready ? "待签发，可生成报告" : "完成内测并进入待签发后可生成报告"}"><input type="checkbox" name="target" value="${h(target.id)}"${target.ready ? " checked" : " disabled"}><span>${h(platformLabel(target.platform))}</span><small>${target.ready ? "待签发" : "暂不可选"}</small></label>`).join("")}</div></fieldset><button type="submit" class="rd-control rd-primary rw-generate"${!workspace.canGenerate || !ready.length || unsaved ? " disabled" : ""}>生成测试报告</button></form>
<p class="rw-feedback" data-workspace-feedback role="status">${unsaved ? "原任务有未保存的修改，请保存后重新打开报告工作页。" : !workspace.canGenerate ? "可查看历史报告；仅任务主责或管理员可生成。" : !ready.length ? "平台完成内测并进入待签发后，可在这里生成报告。" : "所选平台合并为一份报告；内容未变时复用当前版本。"}</p></section>`;
}

export function renderWorkspaceHistory(workspace: ReportTaskWorkspace, selectedId?: string, unsaved = false): string {
  return `<div class="rw-history-heading"><h2>报告记录</h2><span>${workspace.reports.filter(item => !item.deletedAt).length} 份</span></div><ol class="rw-history-list">${workspace.reports.map(item => {
    const state = item.deletedAt ? "已删除" : !item.isCurrent ? "已替换" : reportApprovalLabel(item.approvalState);
    const date = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(item.generatedAt));
    const content = `<div class="rw-history-title"><strong>第 ${item.version ?? "—"} 版</strong><span data-history-state>${h(state)}</span></div><span class="rw-history-platforms">${h(item.platforms.map(platformLabel).join(" / ") || "报告已删除")}</span><time datetime="${h(item.generatedAt)}">${h(date)}</time>`;
    return `<li data-history-id="${h(item.id)}">${item.deletedAt ? `<div class="rw-deleted">${content}</div>` : `<a href="${h(reportWorkspaceUrl(workspace.candidateId, item.id, unsaved))}"${item.id === selectedId ? ' aria-current="page"' : ""}>${content}</a>`}</li>`;
  }).join("") || '<li class="rw-history-empty">还没有生成报告</li>'}</ol>`;
}

export function renderWorkspaceSidebar(workspace: ReportTaskWorkspace, selectedId?: string, unsaved = false): string {
  return `<aside class="rd-sidebar rw-history"><div class="rd-sidebar-inner"><button class="rd-menu-toggle" type="button" data-report-menu aria-controls="report-navigation" aria-expanded="false"><span>报告记录</span><span data-workspace-history-count>${workspace.reports.filter(item => !item.deletedAt).length} 份</span><svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><nav class="rd-nav-panel" id="report-navigation" aria-label="报告历史" data-workspace-history>${renderWorkspaceHistory(workspace, selectedId, unsaved)}</nav></div></aside>`;
}
