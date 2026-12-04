import { PLATFORM_BRAND } from "../branding.js";
import { platformLabel } from "../release-testing/catalog.js";
import type { ReportTaskWorkspace, TestReport } from "./types.js";
import { renderWorkspaceControls, renderWorkspacePreparation } from "./workspace-view.js";
import { reportStatusLabel as statusLabel, reportRegressionText, sortedReportBugs, reportLifecycle, reportRequirementTableGroups, reportTaskTypeLabel, reportVersionLabel, REPORT_REQUIREMENT_HEADERS } from "./presentation.js";
import { reportHtml } from "./html.js";
import { renderTestReportDocument } from "./document.js";
import { renderReportToolbar } from "./view/toolbar.js";
import type { ReportDocumentOptions } from "./view/options.js";
import { groupReportCompatibility, compatibilityTable } from "./compatibility.js";

export const TEST_REPORT_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function renderTestReportPage(report: TestReport, options: ReportDocumentOptions = {}): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${reportHtml(report.model.document.reportTitle)} · ${reportHtml(report.model.document.taskTitle)} · ${PLATFORM_BRAND.name}</title>
<link rel="icon" type="image/svg+xml" href="${PLATFORM_BRAND.logoUrl}">
<link rel="stylesheet" href="/management/release-report.css"><script type="module" src="/management/release-report.js"></script>
</head><body class="rd-document release-report${options.workspace ? " rw-workspace" : ""}"${options.workspace ? ` data-workspace-task="${reportHtml(options.workspace.candidateId)}" data-workspace-unsaved="${Boolean(options.workspaceUnsaved)}"` : ""} data-standalone-report data-report-id="${reportHtml(report.id)}" ${options.preview ? "" : `data-report-page-state="${reportLifecycle(report).state}"`} data-can-sign="${Boolean(options.canSign)}" data-can-generate="${Boolean(options.canGenerate)}"${options.preview ? ' data-preview="true"' : ""}>${renderTestReportDocument(report, { ...options, standalone: true })}</body></html>`;
}

export function renderEmptyReportWorkspace(workspace: ReportTaskWorkspace, unsaved: boolean): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>测试报告 · ${reportHtml(workspace.title)} · ${PLATFORM_BRAND.name}</title><link rel="icon" type="image/svg+xml" href="${PLATFORM_BRAND.logoUrl}"><link rel="stylesheet" href="/management/release-report.css"><script type="module" src="/management/release-report.js"></script></head><body class="rd-document release-report rw-workspace" data-standalone-report data-workspace-task="${reportHtml(workspace.candidateId)}" data-workspace-unsaved="${unsaved}">
${renderReportToolbar(undefined, { standalone: true })}${renderWorkspaceControls(workspace, unsaved)}<main class="rd-paper"><div class="rd-reading-layout rw-preparation-layout">${renderWorkspacePreparation()}</div></main><div class="rd-live" role="status" aria-live="polite"></div></body></html>`;
}

export function renderTestReportMarkdown(report: TestReport): string {
  const model = report.model;
  const scope = reportRegressionText(model).trim();
  const cell = (value: string) => value.replaceAll("|", "\\|").replace(/\r?\n/g, "<br>");
  const compatibilityLines = groupReportCompatibility(model).flatMap(group => {
    const table = compatibilityTable(group);
    return [`### ${group.label} · ${table.summary}`, "",
      ...group.targets.map(target => `- ${target.name}：${statusLabel(target.progress)}${target.status === "blocked" ? " · 阻塞" : ""}`), "",
      ...(table.rows.length ? [`| ${table.headers.join(" | ")} |`, `| ${table.headers.map(() => "---").join(" | ")} |`, ...table.rows.map(row => `| ${row.map(cell).join(" | ")} |`)] : [table.empty]), ""];
  });
  const requirementGroups = reportRequirementTableGroups(model);
  const requirementLines = requirementGroups.length ? [`| ${REPORT_REQUIREMENT_HEADERS.join(" | ")} |`, "| --- | --- | --- | --- |", ...requirementGroups.map(group => {
    const platforms = cell(group.rows.map(({ platform }) => `${platformLabel(platform.platform)} · ${platform.version || "未填写版本"}`).join("\n"));
    const progress = cell(group.rows.map(({ platform }) => platform.status === "completed" ? "内测已完成" : statusLabel(platform.status)).join("\n"));
    return `| ${cell(`${group.task.title}\n${group.task.testType}`)} | ${cell(group.task.owner)} | ${platforms} | ${progress} |`;
  }), ""] : [];
  const lines = [`# ${model.document.reportTitle}`, "", `- 项目集：${model.document.projectName}`, ...(model.release ? [`- 发布版本：${model.release.version}`, `- 发布需求：${model.release.candidateIds.length} 个`] : []), `- 任务：${model.document.taskTitle}`, `- 任务类型：${reportTaskTypeLabel(model)}`, `- 客户端版本：${model.document.clientVersions.join(" / ") || "未提供"}`, `- 测试主责：${model.document.owner}`, `- 生成时间：${model.document.generatedAt}`, `- 报告指纹：${report.fingerprint}`, "", "## 一、测试结论", "", `- 结论：${reportLifecycle(report).label}`, `- 未解决 BUG：${model.conclusion.unresolvedBugCount}`, `- 测试结论：${model.conclusion.reviewText}`, "", "## 二、风险及预警", "", ...model.risks.map(item => `- ${item}`), "", "## 三、版本内容", "", ...requirementLines, "| 需求内容 | 来源 |", "| --- | --- |", ...model.versionContents.map(item => `| ${cell(item.title)} | ${item.source === "requirements" ? "需求说明" : "人工补充"} |`), ...(model.requirementAttachments?.length ? ["", "| 需求附件 | 大小 |", "| --- | --- |", ...model.requirementAttachments.map(file => `| ${cell(file.taskTitle ? `${file.taskTitle} · ${file.fileName}` : file.fileName)} | ${Math.ceil(file.size / 1024)} KB |`)] : []), "", ...(scope ? ["## 四、通用回归测试范围", "", scope, ""] : []),
    ...(compatibilityLines.length ? [`## ${scope ? "五" : "四"}、兼容性与适配`, "", ...compatibilityLines, ""] : []),
    `## ${["四", "五", "六"][Number(Boolean(scope)) + Number(compatibilityLines.length > 0)]}、遗留缺陷`, "", "| BUG | 问题描述 | 优先级 | 负责人 | 状态 |", "| --- | --- | --- | --- | --- |", ...sortedReportBugs(model.bugs).map(item => `| [#${item.id}](${item.url}) | ${item.title.replaceAll("|", "\\|")} | P${item.priority || "-"} | ${item.owner || "未提供"} | ${statusLabel(item.status)} |`), ""];
  if (model.dataQualityWarnings.length) lines.push("## 数据范围与校验说明", "", ...model.dataQualityWarnings.map(item => `- ${item}`), "");
  lines.push("## 报告签发", "", `- 签发状态：${reportLifecycle(report).label}`, `- 报告版本：${reportVersionLabel(report)}`, `- 正文修正：${report.contentHistory?.length ?? 0} 次`, "");
  if (report.invalidReason) lines.push(`- 提示：${reportLifecycle(report).notice}；${report.invalidReason}`, "");
  if (report.returnReview) lines.push(`- 打回原因：${report.returnReview.reason}`, `- 打回人：${report.returnReview.displayName} · ${report.returnReview.returnedAt}`, "");
  for (const change of report.contentHistory ?? []) lines.push(`- 正文修正：${change.fields.join("、")}（${change.displayName} · ${change.editedAt}）${change.removedBugIds.length ? `；删除缺陷：${change.removedBugIds.map(id => `#${id}`).join("、")}` : ""}`);
  for (const signature of report.signatures ?? []) lines.push(`- 签发人：${signature.displayName} · ${signature.signedAt}`);
  lines.push("", "正文修正与缺陷删除仅对本报告生效，不修改禅道。", "");
  return lines.join("\n");
}
