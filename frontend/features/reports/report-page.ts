import { PLATFORM_BRAND } from "../../../src/branding.js";
import { renderReportMain } from "../../../src/test-reports/document.js";
import { mountReportBranding } from "./report-branding.js";
import { mountReportInteractions } from "./report-interactions.js";
import { mountReportReview } from "./report-review.js";
import { mountReportWorkspace } from "./report-workspace.js";
import { mountReportHistory } from "./report-history.js";
import { preserveReportPosition } from "./report-position.js";

/** One page lifetime owns all requests, listeners, observers and background refreshes. */
export function mountReportPage(root: HTMLElement): () => void {
  const controller = new AbortController(), { signal } = controller;
  mountReportWorkspace(root, signal);
  mountReportHistory(root, signal);
  mountReportBranding(root, signal);
  const interactions = mountReportInteractions(root, signal);
  mountReportReview(root, signal, report => {
    preserveReportPosition(root, () => {
      const template = document.createElement("template");
      template.innerHTML = renderReportMain(report, { standalone: true,
        projectLogoDataUrl: root.querySelector<HTMLImageElement>(".rd-project-logo")?.getAttribute("src") ?? undefined });
      const main = template.content.querySelector("main")!;
      const currentMain = root.querySelector("main")!;
      main.inert = currentMain.inert;
      currentMain.replaceWith(main);
      document.title = `${report.model.document.reportTitle} · ${report.model.document.taskTitle} · ${PLATFORM_BRAND.name}`;
      mountReportBranding(main, signal);
      interactions.refreshDocument();
    });
  });
  if (root.dataset.workspaceTask || (root.dataset.reportId && root.dataset.preview !== "true")) {
    const refresh = () => { if (document.visibilityState === "visible") root.dispatchEvent(new Event("report-refresh")); };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh, { signal });
    document.addEventListener("visibilitychange", refresh, { signal });
    signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  }
  return () => controller.abort();
}
