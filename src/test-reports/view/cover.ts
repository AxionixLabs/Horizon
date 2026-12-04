import type { TestReport } from "../types.js";
import type { ReportDocumentOptions } from "./options.js";
import { reportHtml, reportProjectLogo } from "../html.js";
import { icon, reportRequirementVersionGroups } from "./shared.js";
import { reportTaskTypeLabel, reportVersionLabel } from "../presentation.js";
import { reportPriorities } from "./priorities.js";
import { reportContent } from "../content.js";

export function renderReportCover(report: TestReport, options: ReportDocumentOptions): string {
  const model = report.model, doc = model.document, h = reportHtml;
  const priorities = reportPriorities(model), total = model.bugs.length;
  const circumference = 2 * Math.PI * 64;
  let offset = 0;
  const arcs = priorities.filter(item => item.count).map(item => {
    const size = item.count / Math.max(total, 1) * circumference;
    const arc = `<circle data-report-arc="${item.key}" cx="84" cy="84" r="64" fill="none" stroke="${item.color}" stroke-width="10" stroke-dasharray="${Math.max(0, size - 5)} ${circumference}" stroke-dashoffset="${-offset}"/>`;
    offset += size;
    return arc;
  }).join("");
  const ticks = Array.from({ length: 60 }, (_, index) => `<path d="M84 ${index % 5 === 0 ? 3 : 5}v${index % 5 === 0 ? 5 : 3}" transform="rotate(${index * 6} 84 84)"/>`).join("");
  const versionGroups = reportRequirementVersionGroups(report);
  const versions = versionGroups.map(group => {
    const title = group.title ? group.candidateId
      ? `<a class="rd-version-group-title" href="/management?task=${encodeURIComponent(group.candidateId)}#tasks" target="_blank" rel="noopener noreferrer">${h(group.title)}</a>`
      : `<strong class="rd-version-group-title">${h(group.title)}</strong>` : "";
    return `<div class="rd-version-group">${title}<div class="rd-version-group-items">${group.platforms.map(({ platform, label, version }) => `<div class="rd-version" data-report-version-platform="${h(platform)}"><span class="rd-version-logo">${icon(["windows", "macos", "server"].includes(platform) ? "desktop" : "phone")}<img data-report-platform-logo="${h(platform)}" alt="" width="28" height="28" hidden></span><span>${h(label)}</span><strong${version ? "" : ' class="rd-version-empty"'}>${h(version || "版本未提供")}</strong></div>`).join("")}</div></div>`;
  }).join("");
  return `<div class="rd-shell"><div class="rd-context"><div class="rd-context-main"><span class="rd-eyebrow">${h(reportTaskTypeLabel(model))}</span>${options.preview ? `<div class="rd-demo"><b>演示报告</b><span>示例数据 · 未执行真实测试 · 不作为上线依据</span></div>` : ""}</div><span class="rd-archive-id">报告档案 <b>${h(report.id.slice(0, 8))}</b></span></div>
<div class="rd-cover rd-hero"><div class="rd-cover-copy"><div class="rd-project-heading"><img class="rd-project-logo" src="${h(reportProjectLogo(options))}" alt="" width="48" height="48"><h1>${h(doc.projectName)}</h1></div><h2 class="rd-cover-subtitle">${h(doc.reportTitle)}</h2>
<div class="rd-version-summary"><span class="rd-version-summary-label">提测版本</span><div class="rd-versions" aria-label="报告需求与提测版本">${versions || '<span class="rd-empty">版本未提供</span>'}</div></div>
<a class="rd-start-reading" href="#report-conclusion" data-report-nav="conclusion">${options.preview ? "阅读测试结论" : "查看结论与签发"} ${icon("arrow")}</a></div>
<section class="rd-verdict" aria-label="缺陷概览"><div class="rd-verdict-top"><h2>缺陷概览</h2><span class="rd-snapshot-mark">${reportVersionLabel(report)}</span></div>
<figure class="rd-distribution" aria-label="遗留缺陷优先级分布"><div class="rd-ring"><svg viewBox="0 0 168 168" aria-hidden="true"><g class="rd-ring-ticks" fill="none" stroke="currentColor" stroke-width=".7">${ticks}</g><circle cx="84" cy="84" r="64" fill="none" stroke="#3a443b" stroke-width="10"/><circle class="rd-ring-guide" cx="84" cy="84" r="53" fill="none" stroke="currentColor" stroke-width=".5"/>${arcs}</svg><div class="rd-ring-center"><strong data-report-ring-count>${total}</strong><span data-report-ring-label>遗留缺陷</span></div></div><figcaption class="rd-legend">${priorities.map(item => `<button type="button" data-report-priority="${item.key}" data-report-priority-jump data-report-priority-label="${item.label}" data-report-priority-count="${item.count}" aria-label="查看${item.label}遗留缺陷，${item.count}项" aria-pressed="false"${item.count ? "" : " disabled"}><span><i style="--swatch:${item.color}"></i>${item.label}</span><strong>${item.count}</strong>${icon("arrow")}</button>`).join("")}</figcaption></figure><div class="rd-verdict-foot"><a href="#report-bugs" data-report-nav="bugs">查看缺陷 ${icon("arrow")}</a></div></section></div></div>`;
}

export function renderReportPeople(report: TestReport): string {
  const h = reportHtml;
  return `<dl class="rd-people">${reportContent(report).people.map(field => `<div><dt>${h(field.label)}</dt><dd>${h(field.value)}</dd></div>`).join("")}</dl>`;
}
