import type { ReportBug, TestReport } from "./types.js";
import { reportStatusLabel as statusLabel } from "./presentation.js";

function html(value: unknown): string {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function tableRows(rows: string, columns: number): string { return rows || `<tr><td colspan="${columns}" class="empty">未提供</td></tr>`; }

function bugRow(bug: ReportBug): string {
  return `<tr><td><a href="${html(bug.url)}">#${bug.id}</a></td><td>${html(bug.title)}</td><td>P${bug.priority || "-"}</td><td>${html(bug.owner || "未提供")}</td><td>${html(statusLabel(bug.status))}</td></tr>`;
}

export function renderTestReportPage(report: TestReport): string {
  const model = report.model;
  const conclusionClass = model.conclusion.status === "blocked" ? "danger" : model.conclusion.status === "pending" ? "warn" : "good";
  const versionRows = model.versionContents.map(item => `<tr><td>${html(item.title)}</td><td>${html(item.conclusion || "待补充")}</td><td>${item.source === "requirements" ? "需求单" : "人工补充"}</td></tr>`).join("");
  const scopeRows = model.regressionScope.map(item => `<tr><td>${html(item.module)}</td><td>${html(item.points)}</td></tr>`).join("");
  const targetRows = model.compatibilityTargets.filter(item => item.enabled).map(item => `<tr><td>${html(item.deviceType)}</td><td>${html(item.model)}</td><td>${html(item.systemVersion)}</td></tr>`).join("");
  const platformRows = model.platformResults.map(item => `<tr><td>${html(item.name)}</td><td>${html(item.progress)}</td><td>${html(statusLabel(item.status))}</td></tr>`).join("");
  const riskRows = model.risks.map(item => `<li>${html(item)}</li>`).join("");
  const qualityRows = model.dataQualityWarnings.map(item => `<li>${html(item)}</li>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(model.document.reportTitle)} · ${html(model.document.taskTitle)}</title><link rel="stylesheet" href="/management/report-document.css"></head><body class="report-document standalone-report release-report"><div class="shell"><header class="toolbar"><strong>${html(model.document.projectName)} · 测试报告</strong><div class="actions"><a class="button" href="/management#reports?id=${html(report.id)}">在管理平台查看</a><a class="button primary" href="/api/v1/test-reports/${html(report.id)}/download?format=md">下载 MD</a><span class="button" aria-disabled="true">PDF 导出（暂未支持）</span><span class="button" aria-disabled="true">DOCX 导出（暂未支持）</span><a class="button" href="#fingerprint">查看指纹</a></div></header>
<header class="report-hero"><div><p class="kicker">${html(model.document.testType)}</p><h1>${html(model.document.reportTitle)}</h1><p>${html(model.document.taskTitle)} · ${html(model.document.clientVersions.join(" / ") || "版本未提供")}</p></div><div class="meta"><div><small>测试主责</small><b>${html(model.document.owner)}</b></div><div><small>生成时间</small><b>${html(model.document.generatedAt)}</b></div><div><small>规则集</small><b>v${model.document.ruleSetVersion}</b></div><div><small>模板</small><b>${html(model.document.templateId)}</b></div></div></header>
<section class="summary"><div class="summary-card main ${conclusionClass}"><small>测试结论</small><strong>${html(statusLabel(model.conclusion.status))}</strong><span>${html(model.conclusion.reviewText)}</span></div><div class="summary-card"><small>未解决 BUG</small><strong>${model.conclusion.unresolvedBugCount}</strong></div><div class="summary-card"><small>配置的兼容机型</small><strong>${model.compatibilityTargets.filter(item => item.enabled).length}</strong></div><div class="summary-card"><small>适配平台</small><strong>${model.platformResults.length}</strong></div></section>
<div class="layout"><nav class="toc"><h2>报告目录</h2><a href="#conclusion">测试结论</a><a href="#risk">风险及预警</a><a href="#version">版本内容</a><a href="#scope">测试范围</a><a href="#bugs">遗留缺陷</a><a href="#compatibility">兼容机型</a></nav><main>
<section id="conclusion" class="section"><h2>1. 测试结论</h2><div class="note">${html(model.conclusion.reviewText)}</div>${model.conclusion.gateReasons.length ? `<p>${model.conclusion.gateReasons.map(html).join("；")}</p>` : ""}</section>
<section id="risk" class="section"><h2>2. 风险及预警</h2><ul>${riskRows || "<li>未提供</li>"}</ul>${qualityRows ? `<h3 class="quality">数据质量提示</h3><ul class="quality">${qualityRows}</ul>` : ""}</section>
<section id="version" class="section"><h2>3. 版本内容</h2><div class="table-wrap"><table><thead><tr><th>测试内容</th><th>测试结论</th><th>来源</th></tr></thead><tbody>${tableRows(versionRows, 3)}</tbody></table></div></section>
<section id="scope" class="section"><h2>4. 通用回归测试范围</h2><div class="table-wrap"><table><thead><tr><th>范围模块</th><th>回归点</th></tr></thead><tbody>${tableRows(scopeRows, 2)}</tbody></table></div></section>
<section id="bugs" class="section"><h2>5. 遗留缺陷</h2><p>以下清单来自报告生成时冻结的禅道未解决 BUG，共 ${model.bugs.length} 条。</p><div class="table-wrap"><table><thead><tr><th>BUG</th><th>问题描述</th><th>优先级</th><th>负责人</th><th>状态</th></tr></thead><tbody>${tableRows(model.bugs.map(bugRow).join(""), 5)}</tbody></table></div></section>
<section id="compatibility" class="section"><h2>6. 兼容性测试</h2><div class="table-wrap"><table><thead><tr><th>设备类型</th><th>型号</th><th>系统版本</th></tr></thead><tbody>${tableRows(targetRows, 3)}</tbody></table></div>${platformRows ? `<h3>任务适配平台</h3><div class="table-wrap"><table><thead><tr><th>平台</th><th>当前阶段</th><th>状态</th></tr></thead><tbody>${platformRows}</tbody></table></div>` : ""}</section>
<footer id="fingerprint" class="fingerprint">报告指纹：${html(report.fingerprint)}<br>报告 ID：${html(report.id)} · 数据冻结时间：${html(report.generatedAt)} · 模板：${html(report.templateId)}</footer>
</main></div></div></body></html>`;
}

export function renderTestReportMarkdown(report: TestReport): string {
  const model = report.model;
  const lines = [`# ${model.document.reportTitle}`, "", `- 项目集：${model.document.projectName}`, `- 任务：${model.document.taskTitle}`, `- 测试类型：${model.document.testType}`, `- 客户端版本：${model.document.clientVersions.join(" / ") || "未提供"}`, `- 测试主责：${model.document.owner}`, `- 生成时间：${model.document.generatedAt}`, `- 报告指纹：${report.fingerprint}`, "", "## 1. 测试结论", "", `- 结论：${statusLabel(model.conclusion.status)}`, `- 未解决 BUG：${model.conclusion.unresolvedBugCount}`, `- 评审结果：${model.conclusion.reviewText}`, "", "## 2. 风险及预警", "", ...model.risks.map(item => `- ${item}`), "", "## 3. 版本内容", "", "| 测试内容 | 测试结论 | 来源 |", "| --- | --- | --- |", ...model.versionContents.map(item => `| ${item.title.replaceAll("|", "\\|")} | ${(item.conclusion || "待补充").replaceAll("|", "\\|")} | ${item.source === "requirements" ? "需求单" : "人工补充"} |`), "", "## 4. 通用回归测试范围", "", "| 范围模块 | 回归点 |", "| --- | --- |", ...model.regressionScope.map(item => `| ${item.module.replaceAll("|", "\\|")} | ${item.points.replaceAll("|", "\\|")} |`), "", "## 5. 遗留缺陷", "", "| BUG | 问题描述 | 优先级 | 负责人 | 状态 |", "| --- | --- | --- | --- | --- |", ...model.bugs.map(item => `| [#${item.id}](${item.url}) | ${item.title.replaceAll("|", "\\|")} | P${item.priority || "-"} | ${item.owner || "未提供"} | ${statusLabel(item.status)} |`), "", "## 6. 兼容性测试", "", "| 设备类型 | 型号 | 系统版本 |", "| --- | --- | --- |", ...model.compatibilityTargets.filter(item => item.enabled).map(item => `| ${item.deviceType} | ${item.model} | ${item.systemVersion} |`), ""];
  return lines.join("\n");
}
