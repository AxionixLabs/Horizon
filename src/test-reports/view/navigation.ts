import type { ReportChapter } from "./chapters.js";
import { icon } from "./shared.js";

export function renderReportNavigation(chapters: ReportChapter[]): string {
  const chapterCount = chapters.length;
  const readingTools = `<div class="rd-reading-tools" data-report-enhancement><div class="rd-reading-status"><span>阅读位置</span><span data-report-read-label>0%</span></div><div class="rd-reading-meter" role="progressbar" aria-label="报告阅读位置" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-report-read-meter><span data-report-read-bar></span></div><div class="rd-chapter-controls"><button type="button" class="rd-control rd-icon-only" data-report-step="-1" aria-label="上一节" disabled>${icon("previous")}</button><span data-report-chapter-count>1 / ${chapterCount}</span><button type="button" class="rd-control rd-icon-only" data-report-step="1" aria-label="下一节">${icon("arrow")}</button></div></div>`;
  const nav = chapters.map(({ key, number, label }, index) => `<a href="#report-${key}" data-report-nav="${key}" aria-label="${label}"${index ? "" : ' aria-current="location"'}>${number ? `<span>${number}、</span>` : icon("document")}${label}</a>`).join("");
  return `<aside class="rd-sidebar"><div class="rd-sidebar-inner"><button class="rd-menu-toggle" type="button" data-report-menu aria-controls="report-navigation" aria-expanded="false">${icon("menu")}<span>目录</span><span data-report-current>测试结论</span>${icon("chevron")}</button><div class="rd-nav-panel" id="report-navigation"><div class="rd-nav-label">阅读目录</div><nav class="rd-toc" aria-label="报告目录">${nav}</nav>${readingTools}</div></div></aside>`;
}
