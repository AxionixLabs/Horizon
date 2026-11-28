import type { TestReport } from "../types.js";
import { reportLifecycle } from "../presentation.js";
import { reportHtml as h } from "../html.js";
import { icon } from "./shared.js";

export function reportLifecycleMark(state: ReturnType<typeof reportLifecycle>["state"]): string {
  const path = {
    draft: "M7 3h7l4 4v14H7zM14 3v5h4M10 12h5M10 16h3",
    invalid: "M7 3h7l4 4v14H7zM14 3v5h4M4 20 21 3",
    returned: "M9 3h6l4 4v14H9M15 3v5h4M8 10l-4 4 4 4M4 14h8a3 3 0 0 1 3 3",
    superseded: "M8 3h12v14H8zM4 7v14h12M11 8h6M11 12h4",
    deleted: "M5 7h14M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6m4-6v6",
    signed: "M7 3h7l4 4v14H7zM14 3v5h4M10 14l2 2 4-5",
    "pending-signature": "M7 3h7l4 4v14H7zM14 3v5h4M10 16h5M10 12h3",
  }[state];
  return `<svg class="rd-status-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

export function renderReportLifecycle(report: TestReport): string {
  const state = reportLifecycle(report);
  const reason = state.state === "returned" ? report.returnReview?.reason || "本版已停止签发，主责可创建修订版"
    : state.state === "invalid" || state.state === "superseded" ? report.invalidReason || "本版仅供历史查阅" : "";
  return `<h3 data-report-verdict data-report-state="${state.state}">${reportLifecycleMark(state.state)}<span>${state.label}</span></h3><div class="rd-state-context"><span>${state.context}</span>${report.latestReportId ? `<a href="/api/v1/test-reports/${encodeURIComponent(report.latestReportId)}/page">打开新版${icon("arrow")}</a>` : ""}</div><p class="rd-state-reason" title="${h(reason)}">${h(reason)}</p>`;
}
