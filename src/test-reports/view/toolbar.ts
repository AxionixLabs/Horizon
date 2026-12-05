import { PLATFORM_BRAND } from "../../branding.js";
import type { ReportDocumentOptions } from "./options.js";
import { reportHtml } from "../html.js";
import { renderReportHistoryTrigger } from "./history.js";
import { icon } from "./shared.js";

export function renderReportToolbar(reportId?: string, options: ReportDocumentOptions = {}): string {
  const id = reportId ? encodeURIComponent(reportId) : "";
  const h = reportHtml;
  const formats = [
    { key: "docx", format: "docx", label: "Word 文档", detail: "可继续编辑，支持在线验真" },
    { key: "pages", format: "docx", label: "Pages 可编辑文档", detail: "DOCX 格式，打开后可另存为 .pages" },
    { key: "md", format: "md", label: "Markdown", detail: "纯文本与归档，支持在线验真" },
    { key: "bundle", format: "bundle", label: "合规归档包", detail: "原文件、签名清单与完整验真材料" },
  ] as const;
  const downloads = `<div class="rd-download"><button type="button" class="rd-control rd-primary" data-report-download-toggle aria-label="下载报告" aria-haspopup="menu" aria-expanded="false" aria-controls="report-download-menu"${reportId ? "" : " disabled"}>${icon("download")}<span>下载报告</span>${icon("chevron")}</button><div id="report-download-menu" class="rd-download-menu" role="menu" aria-label="下载格式" hidden>${formats.map(item => `<a role="menuitem" href="${h(options.downloadHrefs?.[item.format] ?? (item.format === "md" ? options.downloadHref : undefined) ?? `/api/v1/test-reports/${id}/download?format=${item.format}`)}" download data-report-download="${item.key}" data-report-extension="${item.format}"><span class="rd-format-icon">${item.format === "md" ? "MD" : item.key === "pages" ? "P" : item.format === "bundle" ? "✓" : item.format.toUpperCase()}</span><span class="rd-format-text"><strong>${item.label}<small data-report-recommended hidden>推荐</small></strong><span>${item.detail}</span></span></a>`).join("")}</div></div>`;
  return `<header class="rd-toolbar"><div class="rd-shell rd-toolbar-inner"><div class="rd-brand"><img src="${h(PLATFORM_BRAND.logoUrl)}" alt="" width="20" height="20">${h(PLATFORM_BRAND.name)}<span class="rd-brand-sub">测试报告</span></div><div class="rd-actions">${options.standalone && !options.workspace && !options.preview && reportId ? renderReportHistoryTrigger() : ""}<div class="rd-themes" role="group" aria-label="报告外观"><button type="button" data-report-theme="light" aria-label="亮色模式" title="亮色模式" aria-pressed="false">${icon("sun")}</button><button type="button" data-report-theme="dark" aria-label="暗色模式" title="暗色模式" aria-pressed="false">${icon("moon")}</button></div>${options.standalone ? `<button type="button" class="rd-control rd-icon-only rd-print" data-report-action="print" aria-label="打印报告" title="打印报告"${reportId ? "" : " disabled"}>${icon("print")}</button>` : `<a class="rd-control rd-icon-only rd-print" href="/api/v1/test-reports/${id}/page" target="_blank" rel="noreferrer" aria-label="独立阅读与打印" title="独立阅读与打印">${icon("external")}</a>`}${downloads}</div></div></header>`;
}
