import type { TestReport } from "../types.js";
import type { ReportDocumentOptions } from "./options.js";
import { reportHtml } from "../html.js";
import { reportStatusLabel } from "../presentation.js";
import { groupReportCompatibility } from "../compatibility.js";
import { icon } from "./shared.js";
import { renderReportApproval } from "./review.js";
import { renderReportDefects } from "./defects.js";
import { renderReportCompatibility } from "./compatibility.js";
import { renderReportRequirements } from "./requirements.js";
import { reportDocumentContent } from "../content.js";

export interface ReportChapter {
  key: string;
  label: string;
  number?: string;
  html: string;
}

/** Visibility, numbering, navigation and reading counts share this ordered chapter list. */
export function reportChapters(report: TestReport, options: ReportDocumentOptions): ReportChapter[] {
  const model = report.model, h = reportHtml, documentContent = reportDocumentContent(report);
  const contentSection = (key: string) => documentContent.sections.find(section => section.key === key);
  const sectionTitle = (key: string) => contentSection(key)?.title ?? "";
  const groups = groupReportCompatibility(model);
  const chapters: ReportChapter[] = [];
  const add = (key: string, label: string, heading: string, content: string, detail = "") => {
    const number = ["一", "二", "三", "四", "五", "六"][chapters.length]!;
    chapters.push({ key, label, number, html: `<section id="report-${key}" data-report-section="${key}" tabindex="-1" class="rd-chapter"><header class="rd-chapter-heading"><h2><span>${number}、</span>${heading}</h2>${detail ? `<p>${detail}</p>` : ""}</header>${content}</section>` });
  };
  const reportSection = contentSection("conclusion");
  const riskSection = contentSection("risk");
  const versionSection = contentSection("version");
  const compatibilitySection = documentContent.sections.find(section => section.key.startsWith("compatibility"));
  const bugsSection = contentSection("bugs");
  const conclusionTextBlock = reportSection?.blocks.find(block => block.kind === "paragraph" && block.style !== "lead");
  const conclusionText = conclusionTextBlock?.kind === "paragraph" ? conclusionTextBlock.text : "";
  const riskBlock = riskSection?.blocks.find(block => block.kind === "list");
  const risks = riskBlock?.kind === "list" ? riskBlock.items : [];
  const conclusionSection = contentSection("conclusion")!;
  const scopeSection = contentSection("scope");
  const scopeBlock = scopeSection?.blocks.find(block => block.kind === "paragraph");
  const scopeText = scopeBlock?.kind === "paragraph" ? scopeBlock.text : "";
  add("conclusion", sectionTitle("conclusion"), sectionTitle("conclusion"), `<div class="rd-conclusion-body"><p>${h(conclusionText)}</p>${conclusionSection.blocks.some(block => block.kind === "list") ? `<ul class="rd-gates">${conclusionSection.blocks.filter(block => block.kind === "list").flatMap(block => block.kind === "list" ? block.items : []).map(reason => `<li>${h(reason.replace(/^待确认　/, ""))}</li>`).join("")}</ul>` : ""}</div>${!options.preview ? `<div class="rd-signoff" data-report-approval>${renderReportApproval(report)}</div><div class="rd-feedback-row"><div class="rd-report-feedback" data-report-feedback role="status"></div>${options.standalone ? '<button type="button" class="rd-control" data-report-reload hidden>重新读取</button>' : ""}</div>` : ""}`, options.preview ? h(reportStatusLabel(model.conclusion.status)) : "");
  add("risk", sectionTitle("risk"), sectionTitle("risk"), `<div class="rd-risk-list">${risks.map((risk, index) => `<article class="rd-risk-lead"><span class="rd-risk-index">${index + 1}</span><p>${h(risk)}</p></article>`).join("")}</div>`);
  add("version", sectionTitle("version"), sectionTitle("version"), renderReportRequirements(report), versionSection?.detail ?? "");
  if (scopeText.trim()) add("scope", sectionTitle("scope"), sectionTitle("scope"), `<div class="rd-regression-text">${h(scopeText)}</div>`);
  if (groups.length) add("compatibility", compatibilitySection?.title ?? "", compatibilitySection?.title ?? "", renderReportCompatibility(groups));
  add("bugs", sectionTitle("bugs"), sectionTitle("bugs"), renderReportDefects(report, options), bugsSection?.detail ?? "");
  const warningsSection = contentSection("warnings");
  const warningBlock = warningsSection?.blocks.find(block => block.kind === "list");
  const warnings = warningBlock?.kind === "list" ? warningBlock.items : [];
  const archiveRows = [...documentContent.archive.rows, { label: { text: "内容指纹" }, value: { text: documentContent.fingerprint } }];
  const archiveTable = `<div class="rd-table-wrap rd-archive-table-wrap" role="region" aria-label="报告归档" tabindex="0"><table class="rd-archive-table"><colgroup><col class="rd-archive-field-column"><col></colgroup><thead><tr><th scope="col">归档字段</th><th scope="col">记录</th></tr></thead><tbody>${archiveRows.map((row, index) => {
    const fingerprint = index === archiveRows.length - 1;
    const value = fingerprint ? `<div class="rd-archive-fingerprint"><code data-report-fingerprint>${h(row.value?.text ?? "")}</code><button type="button" class="rd-control rd-icon-only" data-report-action="copy" aria-label="复制指纹" title="复制指纹">${icon("copy")}</button></div>` : h(row.value?.text ?? "");
    return `<tr><th scope="row">${h(row.label?.text ?? "")}</th><td>${value}</td></tr>`;
  }).join("")}</tbody></table></div>`;
  chapters.push({ key: "fingerprint", label: documentContent.archiveTitle, html: `${warnings.length ? `<details class="rd-disclosure"><summary>${h(warningsSection?.title ?? "")} <span>${warnings.length} 项说明 ${icon("chevron")}</span></summary><ul>${warnings.map(item => `<li>${h(item)}</li>`).join("")}</ul></details>` : ""}
<section id="report-fingerprint" data-report-section="fingerprint" tabindex="-1" class="rd-archive"><div><h2>${h(documentContent.archiveTitle)}</h2><p>内容指纹不等同于签名验真</p></div><div>${archiveTable}</div></section>` });
  return chapters;
}
