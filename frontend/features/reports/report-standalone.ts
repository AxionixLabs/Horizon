import { mountReportInteractions } from "./report-interactions.js";
import { mountReportReview } from "./report-review.js";
import { mountReportBranding } from "./report-branding.js";
import { renderTestReportDocument } from "../../../src/test-reports/document.js";
import { mountReportWorkspace } from "./report-workspace.js";

const root = document.querySelector<HTMLElement>("[data-standalone-report]");
if (root) {
  mountReportWorkspace(root);
  mountReportBranding(root);
  let cleanup = mountReportInteractions(root);
  mountReportReview(root, report => {
    const anchor = [...root.querySelectorAll<HTMLElement>("[data-report-section]")].find(section => section.getBoundingClientRect().bottom > 90);
    const top = anchor?.getBoundingClientRect().top, scroll = window.scrollY;
    const template = document.createElement("template");
    template.innerHTML = renderTestReportDocument(report, { standalone: true,
      projectLogoDataUrl: root.querySelector<HTMLImageElement>(".rd-project-logo")?.getAttribute("src") ?? undefined });
    const main = template.content.querySelector("main")!;
    const history = root.querySelector(".rw-history");
    if (history) main.querySelector(".rd-sidebar")!.replaceWith(history);
    cleanup(); root.querySelector("main")!.replaceWith(main);
    document.title = `${report.model.document.reportTitle} · ${report.model.document.taskTitle}`;
    mountReportBranding(root); cleanup = mountReportInteractions(root);
    const next = anchor?.id ? document.getElementById(anchor.id) : null;
    window.scrollTo({ top: next && top !== undefined ? scroll + next.getBoundingClientRect().top - top : scroll, behavior: "instant" });
  });
}
