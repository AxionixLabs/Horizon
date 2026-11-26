import { mountReportInteractions } from "./report-interactions.js";
import { mountReportReview } from "./report-review.js";
import { mountReportBranding } from "./report-branding.js";

const root = document.querySelector<HTMLElement>("[data-standalone-report]");
if (root) { mountReportBranding(root); mountReportInteractions(root); mountReportReview(root); }
