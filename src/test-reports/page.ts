import type { TestReport } from "./types.js";
import { PROJECT_LOGO_CONFIG } from "../release-testing/project-logos.js";
import { reportStatusLabel as statusLabel, reportRegressionText, sortedReportBugs, reportApprovalLabel } from "./presentation.js";
import { reportHtml, renderTestReportDocument, type ReportDocumentOptions } from "./document.js";
import { groupReportCompatibility, compatibilityTable } from "./compatibility.js";

export const TEST_REPORT_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function renderTestReportPage(report: TestReport, options: ReportDocumentOptions = {}): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${reportHtml(report.model.document.reportTitle)} · ${reportHtml(report.model.document.taskTitle)}</title>
<link rel="icon" href="${PROJECT_LOGO_CONFIG.generic}">
<link rel="stylesheet" href="/management/release-report.css"><script type="module" src="/management/release-report.js"></script>
</head><body class="rd-document release-report" data-standalone-report data-report-id="${reportHtml(report.id)}" data-can-sign="${Boolean(options.canSign)}" data-can-generate="${Boolean(options.canGenerate)}"${options.preview ? ' data-preview="true"' : ""}>${renderTestReportDocument(report, { ...options, standalone: true })}</body></html>`;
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
  const lines = [`# ${model.document.reportTitle}`, "", `- 项目集：${model.document.projectName}`, `- 任务：${model.document.taskTitle}`, `- 测试类型：${model.document.testType}`, `- 客户端版本：${model.document.clientVersions.join(" / ") || "未提供"}`, `- 测试主责：${model.document.owner}`, `- 生成时间：${model.document.generatedAt}`, `- 报告指纹：${report.fingerprint}`, "", "## 一、测试结论", "", `- 结论：${statusLabel(model.conclusion.status)}`, `- 未解决 BUG：${model.conclusion.unresolvedBugCount}`, `- 评审结果：${model.conclusion.reviewText}`, "", "## 二、风险及预警", "", ...model.risks.map(item => `- ${item}`), "", "## 三、版本内容", "", "| 测试内容 | 测试结论 | 来源 |", "| --- | --- | --- |", ...model.versionContents.map(item => `| ${item.title.replaceAll("|", "\\|")} | ${(item.conclusion || "待补充").replaceAll("|", "\\|")} | ${item.source === "requirements" ? "需求单" : "人工补充"} |`), "", ...(scope ? ["## 四、通用回归测试范围", "", scope, ""] : []), `## ${scope ? "五" : "四"}、遗留缺陷`, "", "| BUG | 问题描述 | 优先级 | 负责人 | 状态 |", "| --- | --- | --- | --- | --- |", ...sortedReportBugs(model.bugs).map(item => `| [#${item.id}](${item.url}) | ${item.title.replaceAll("|", "\\|")} | P${item.priority || "-"} | ${item.owner || "未提供"} | ${statusLabel(item.status)} |`), "", ...(compatibilityLines.length ? [`## ${scope ? "六" : "五"}、兼容性与适配`, "", ...compatibilityLines, ""] : [])];
  if (model.dataQualityWarnings.length) lines.push("## 数据范围与校验说明", "", ...model.dataQualityWarnings.map(item => `- ${item}`), "");
  lines.push("## 报告评估与签发", "", `- 签发状态：${reportApprovalLabel(report.approvalState)}`, `- 报告版本：${report.version ?? "未编号"}`, `- 评估版本：${report.reviewRevision ?? 0}`, "");
  if (report.returnReview) lines.push(`- 打回原因：${report.returnReview.reason}`, `- 打回人：${report.returnReview.displayName} · ${report.returnReview.returnedAt}`, "");
  for (const review of report.bugReviews ?? []) lines.push(`- #${review.bugId} · 评估不解：${review.reason}（${review.displayName} · ${review.reviewedAt}）`);
  for (const signature of report.signatures ?? []) lines.push(`- 签发人：${signature.displayName} · ${signature.signedAt} · 评估版本 ${signature.reviewRevision ?? 0}`);
  lines.push("", "报告评估不修改禅道状态。", "");
  return lines.join("\n");
}
