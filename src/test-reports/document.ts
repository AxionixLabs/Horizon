import { PLATFORM_BRAND } from "../branding.js";
import type { TestReport } from "./types.js";
import type { ReportDocumentOptions } from "./view/options.js";
import { reportHtml } from "./html.js";
import { renderWorkspaceControls } from "./workspace-view.js";
import { icon } from "./view/shared.js";
import { renderReportToolbar } from "./view/toolbar.js";
import { renderReportCover, renderReportPeople } from "./view/cover.js";
import { reportChapters } from "./view/chapters.js";
import { renderReportNavigation } from "./view/navigation.js";
import { renderReportReviewDialogs } from "./view/review.js";
import { renderReportBugDialog } from "./view/defects.js";
import { renderReportStateRail } from "./view/lifecycle.js";

/** Render only the replaceable reading surface; page controls and dialogs stay mounted. */
export function renderReportMain(report: TestReport, options: ReportDocumentOptions = {}): string {
  const chapters = reportChapters(report, options), doc = report.model.document, h = reportHtml;
  return `<main class="rd-paper"><div class="rd-reading-layout">${renderReportNavigation(chapters)}<div class="rd-reading-content">
${renderReportCover(report, options)}<div class="rd-shell">${renderReportPeople(report)}
${chapters.map(chapter => chapter.html).join("\n")}
<footer class="rd-footer"><span>${h(PLATFORM_BRAND.name)} / ${h(doc.projectName)} · 测试报告</span><a href="#" data-report-action="top">回到顶部 ${icon("up")}</a></footer></div></div></div></main>`;
}

/** Compose the initial server document from the same body used for live corrections. */
export function renderTestReportDocument(report: TestReport, options: ReportDocumentOptions = {}): string {
  return `${renderReportToolbar(report.id, options)}
${options.standalone && !options.preview ? renderReportStateRail(report) : ""}
${options.workspace ? renderWorkspaceControls(options.workspace, Boolean(options.workspaceUnsaved), report) : ""}
${renderReportMain(report, options)}${renderReportBugDialog()}${renderReportReviewDialogs(report, options)}<div class="rd-live" role="status" aria-live="polite"></div>`;
}
