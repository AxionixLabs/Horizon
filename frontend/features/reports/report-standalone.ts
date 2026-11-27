import { mountReportPage } from "./report-page.js";
import "./styles/release-report.css";

const root = document.querySelector<HTMLElement>("[data-standalone-report]");
if (root) {
  const dispose = mountReportPage(root);
  // A cached page resumes with its original listeners and observers intact.
  window.addEventListener("pagehide", event => { if (!event.persisted) dispose(); });
}
