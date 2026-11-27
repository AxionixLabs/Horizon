import type { TestReport } from "../types.js";
import type { ReportDocumentOptions } from "./options.js";
import { reportHtml } from "../html.js";
import { reportStatusLabel, reportRegressionText } from "../presentation.js";
import { groupReportCompatibility } from "../compatibility.js";
import { icon } from "./shared.js";
import { renderReportApproval } from "./review.js";
import { renderReportDefects } from "./defects.js";
import { renderReportCompatibility } from "./compatibility.js";

export interface ReportChapter {
  key: string;
  label: string;
  number?: string;
  html: string;
}

/** Visibility, numbering, navigation and reading counts share this ordered chapter list. */
export function reportChapters(report: TestReport, options: ReportDocumentOptions): ReportChapter[] {
  const model = report.model, doc = model.document, h = reportHtml;
  const groups = groupReportCompatibility(model), scopeText = reportRegressionText(model);
  const chapters: ReportChapter[] = [];
  const add = (key: string, label: string, heading: string, content: string, detail = "") => {
    const number = ["一", "二", "三", "四", "五", "六"][chapters.length]!;
    chapters.push({ key, label, number, html: `<section id="report-${key}" data-report-section="${key}" tabindex="-1" class="rd-chapter"><header class="rd-chapter-heading"><h2><span>${number}、</span>${heading}</h2>${detail ? `<p>${detail}</p>` : ""}</header>${content}</section>` });
  };
  add("conclusion", "测试结论", "测试结论", `<div class="rd-conclusion-body"><p>${h(model.conclusion.reviewText || "尚未填写测试结论")}</p>${model.conclusion.gateReasons.length ? `<ul class="rd-gates">${model.conclusion.gateReasons.map(reason => `<li>${h(reason)}</li>`).join("")}</ul>` : ""}</div>${!options.preview ? `<div class="rd-signoff" data-report-approval>${renderReportApproval(report)}</div><div class="rd-feedback-row"><div class="rd-report-feedback" data-report-feedback role="status"></div>${options.standalone ? '<button type="button" class="rd-control" data-report-reload hidden>重新读取</button>' : ""}</div>` : ""}`, options.preview ? h(reportStatusLabel(model.conclusion.status)) : "");
  add("risk", "风险及预警", "风险及预警", `<div class="rd-risk-list">${model.risks.length ? model.risks.map((risk, index) => `<article class="rd-risk-lead"><span class="rd-risk-index">${index + 1}</span><p>${h(risk)}</p></article>`).join("") : '<p class="rd-empty">未提供风险评估</p>'}</div>`);
  add("version", "版本内容", "本次版本内容", `<ol class="rd-changes">${model.versionContents.map((item, index) => `<li><span class="rd-change-index">${index + 1}</span><div><h3>${h(item.title)}</h3><small>${item.source === "requirements" ? "需求说明" : "人工补充"}</small></div><span class="rd-change-result"><i></i>${h(item.conclusion || "待补充")}</span></li>`).join("")}</ol>`, `${model.versionContents.length} 项版本内容`);
  if (scopeText.trim()) add("scope", "回归范围", "通用回归范围", `<div class="rd-regression-text">${h(scopeText)}</div>`);
  add("bugs", "遗留缺陷", "遗留缺陷", renderReportDefects(report, options), `${model.bugs.length} 项未解决`);
  if (groups.length) add("compatibility", "兼容性测试", "兼容性与适配", renderReportCompatibility(groups, model));
  chapters.push({ key: "fingerprint", label: "报告归档", html: `${model.dataQualityWarnings.length ? `<details class="rd-disclosure"><summary>数据范围与限制 <span>${model.dataQualityWarnings.length} 项说明 ${icon("chevron")}</span></summary><ul>${model.dataQualityWarnings.map(item => `<li>${h(item)}</li>`).join("")}</ul></details>` : ""}
<section id="report-fingerprint" data-report-section="fingerprint" tabindex="-1" class="rd-archive"><div><h2>报告归档</h2><p>内容指纹不等同于签名验真</p></div><div><div class="rd-fingerprint"><div class="rd-hash"><span>SHA-256 / 内容指纹</span><code data-report-fingerprint>${h(report.fingerprint)}</code></div><button type="button" class="rd-control rd-icon-only" data-report-action="copy" aria-label="复制指纹" title="复制指纹">${icon("copy")}</button></div><div class="rd-archive-meta"><span>报告编号 / ${h(report.id)}</span><span>规则集 / ${h(report.ruleSetId)} · v${h(doc.ruleSetVersion)}</span><span>模板 / ${h(report.templateId)}</span></div></div></section>` });
  return chapters;
}
