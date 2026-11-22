import { mountReportInteractions } from "./report-interactions.js";

const root = document.querySelector<HTMLElement>("[data-standalone-report]");
if (root) mountReportInteractions(root);
