import { mountReportInteractions } from "./report-interactions.js";
import { mountReportReview } from "./report-review.js";

const root = document.querySelector<HTMLElement>("[data-standalone-report]");
if (root) { mountReportInteractions(root); mountReportReview(root); }
