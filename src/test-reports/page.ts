import { PLATFORM_BRAND } from "../branding.js";
import type { ReportTaskWorkspace, TestReport } from "./types.js";
import { renderWorkspaceControls, renderWorkspacePreparation } from "./workspace-view.js";
import { reportHtml } from "./html.js";
import { renderTestReportDocument } from "./document.js";
import { renderReportToolbar } from "./view/toolbar.js";
import type { ReportDocumentOptions } from "./view/options.js";
import { reportDocumentContent, reportDownloadSigningSection, type ReportContentCell, type ReportDocumentBlock, type ReportDocumentSection } from "./content.js";
import { reportLifecycle } from "./presentation.js";
import { reportVerificationUrl } from "./signing.js";

export const TEST_REPORT_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function renderTestReportPage(report: TestReport, options: ReportDocumentOptions = {}): string {
  const content = reportDocumentContent(report);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${reportHtml(content.title)} · ${reportHtml(content.documentProperties.subject)} · ${PLATFORM_BRAND.name}</title>
<link rel="icon" type="image/svg+xml" href="${PLATFORM_BRAND.logoUrl}">
<link rel="stylesheet" href="/management/release-report.css"><script type="module" src="/management/release-report.js"></script>
</head><body class="rd-document release-report${options.workspace ? " rw-workspace" : ""}"${options.workspace ? ` data-workspace-task="${reportHtml(options.workspace.candidateId)}" data-workspace-unsaved="${Boolean(options.workspaceUnsaved)}"` : ""} data-standalone-report data-report-id="${reportHtml(report.id)}" ${options.preview ? "" : `data-report-page-state="${reportLifecycle(report).state}"`} data-can-sign="${Boolean(options.canSign)}" data-can-generate="${Boolean(options.canGenerate)}"${options.preview ? ' data-preview="true"' : ""}>${renderTestReportDocument(report, { ...options, standalone: true })}</body></html>`;
}

export function renderEmptyReportWorkspace(workspace: ReportTaskWorkspace, unsaved: boolean): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>测试报告 · ${reportHtml(workspace.title)} · ${PLATFORM_BRAND.name}</title><link rel="icon" type="image/svg+xml" href="${PLATFORM_BRAND.logoUrl}"><link rel="stylesheet" href="/management/release-report.css"><script type="module" src="/management/release-report.js"></script></head><body class="rd-document release-report rw-workspace" data-standalone-report data-workspace-task="${reportHtml(workspace.candidateId)}" data-workspace-unsaved="${unsaved}">
${renderReportToolbar(undefined, { standalone: true })}${renderWorkspaceControls(workspace, unsaved)}<main class="rd-paper"><div class="rd-reading-layout rw-preparation-layout">${renderWorkspacePreparation()}</div></main><div class="rd-live" role="status" aria-live="polite"></div></body></html>`;
}

export function renderTestReportMarkdown(report: TestReport): string {
  const content = reportDocumentContent(report);
  const sectionNumerals = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const cell = (value: string) => value.replaceAll("|", "\\|").replace(/\r?\n/g, "<br>");
  const tableCell = (value: ReportContentCell) => value.link ? `[${cell(value.text)}](${value.link})` : cell(value.text);
  const renderTable = (table: { columns: Array<{ label: string; key: string }>; rows: Array<Record<string, ReportContentCell>>; empty: string }) => [
    `| ${table.columns.map(column => cell(column.label)).join(" | ")} |`,
    `| ${table.columns.map(() => "---").join(" | ")} |`,
    ...(table.rows.length ? table.rows.map(row => `| ${table.columns.map(column => tableCell(row[column.key] ?? { text: "" })).join(" | ")} |`) : [`| ${cell(table.empty)} |`]),
  ];
  const renderBlock = (block: ReportDocumentBlock): string[] => block.kind === "table" ? renderTable(block.table) : block.kind === "list" ? block.items.map(item => `- ${item}`) : block.text.split(/\n\s*\n/);
  const renderSection = (section: ReportDocumentSection, number?: number): string[] => [
    `## ${number === undefined ? "" : `${sectionNumerals[number - 1] ?? number}、`}${section.title}`.trim(),
    ...(section.detail ? ["", section.detail] : []),
    "",
    ...section.blocks.flatMap(renderBlock),
    "",
  ];
  const lines = [`# ${content.title}`, "", `## ${content.metadataTitle}`, "", ...renderTable(content.metadata), ""];
  let sectionNumber = 0;
  for (const section of content.sections) {
    lines.push(...renderSection(section, section.key === "warnings" ? undefined : ++sectionNumber));
  }
  const signature = report.signatures?.at(-1);
  const verificationUrl = reportVerificationUrl(report.id);
  const archive = { ...content.archive, rows: [...content.archive.rows,
    { label: { text: "内容指纹" }, value: { text: content.fingerprint } },
    { label: { text: "数字签名" }, value: { text: signature?.signature ? `Ed25519 · ${signature.keyId ?? "未知密钥"}` : "未生成数字签名" } },
    { label: { text: "验真地址" }, value: { text: verificationUrl, link: verificationUrl } },
  ] };
  lines.push(...renderSection(reportDownloadSigningSection(content)), `## ${content.archiveTitle}`, "", ...renderTable(archive), "");
  return lines.join("\n");
}
