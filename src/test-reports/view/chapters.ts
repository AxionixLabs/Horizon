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
import { reportVerificationUrl } from "../signing.js";
import qrcode from "qrcode-generator";

export interface ReportChapter {
  key: string;
  label: string;
  number?: string;
  html: string;
}

function verificationQr(url: string): string {
  try {
    const code = qrcode(0, "L");
    code.addData(url);
    code.make();
    return code.createSvgTag({ cellSize: 3, margin: 0, scalable: true });
  } catch {
    return "";
  }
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
  const archiveValues = documentContent.archive.rows.map(row => `${row.label?.text ?? ""} / ${row.value?.text ?? ""}`).map(h);
  const verificationUrl = reportVerificationUrl(report.id, options.verificationBaseUrl);
  const verificationQrMarkup = verificationQr(verificationUrl);
  chapters.push({ key: "fingerprint", label: documentContent.archiveTitle, html: `${warnings.length ? `<details class="rd-disclosure"><summary>${h(warningsSection?.title ?? "")} <span>${warnings.length} 项说明 ${icon("chevron")}</span></summary><ul>${warnings.map(item => `<li>${h(item)}</li>`).join("")}</ul></details>` : ""}
<section id="report-fingerprint" data-report-section="fingerprint" tabindex="-1" class="rd-archive"><div><h2>${h(documentContent.archiveTitle)}</h2><p>内容指纹不等同于签名验真</p></div><div><div class="rd-archive-card"><div class="rd-fingerprint"><div class="rd-hash"><div class="rd-hash-heading"><span>SHA-256 / 内容指纹</span><button type="button" class="rd-control rd-icon-only" data-report-action="copy" aria-label="复制指纹" title="复制指纹">${icon("copy")}</button></div><code data-report-fingerprint>${h(documentContent.fingerprint)}</code></div></div><div class="rd-archive-meta">${archiveValues.map(value => `<span>${value}</span>`).join("")}</div></div><div class="rd-verification"><div class="rd-verification-copy"><div class="rd-verification-heading"><span class="rd-verification-kicker">在线验真</span><button type="button" class="rd-control rd-icon-only" data-report-action="copy-verification-url" aria-label="复制验真地址" title="复制验真地址" data-verification-url="${h(verificationUrl)}">${icon("copy")}</button></div><a class="rd-verification-url" data-report-verification-url href="${h(verificationUrl)}" target="_blank" rel="noreferrer" aria-label="打开在线验真页面" title="打开在线验真页面">${h(verificationUrl)}</a></div>${verificationQrMarkup ? `<div class="rd-verification-qr-wrap"><div class="rd-verification-qr" aria-label="扫描二维码打开在线验真页面">${verificationQrMarkup}</div></div>` : ""}</div></div></section>` });
  return chapters;
}
