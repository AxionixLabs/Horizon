import type { TestReport } from "../types.js";
import { reportLifecycle, reportVersionLabel } from "../presentation.js";
import { reportHtml as h } from "../html.js";
import { icon } from "./shared.js";

export function reportLifecycleMark(state: ReturnType<typeof reportLifecycle>["state"]): string {
  const path = {
    draft: "M7 3h7l4 4v14H7zM14 3v5h4M10 12h5M10 16h3",
    signed: "M7 3h7l4 4v14H7zM14 3v5h4M10 14l2 2 4-5",
    "pending-signature": "M8 10V7a4 4 0 0 1 8 0v3M6 10h12v11H6zM12 14v3",
  }[state];
  return `<svg class="rd-status-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

/** One fixed-size state rail follows the same lifecycle as the document and version records. */
export function renderReportStateRailContent(report: TestReport): string {
  const state = reportLifecycle(report);
  const detail = state.notice || (state.state === "draft" ? "由报告发起人统一申请签发" : state.state === "pending-signature" ? "已锁定，等待管理员签发" : "签发记录已保存");
  const link = report.latestReportId
    ? `<a href="/api/v1/test-reports/${encodeURIComponent(report.latestReportId)}/page">打开新版${icon("arrow")}</a>`
    : `<a href="#report-conclusion" data-report-nav="conclusion">${state.returned ? "修订详情" : state.availability === "invalid" ? "查看原因" : "签发记录"}${icon("arrow")}</a>`;
  return `<div class="rd-state-rail-inner"><span class="rd-state-rail-mark">${reportLifecycleMark(state.state)}</span><div class="rd-state-rail-copy"><strong>${h(state.label)}</strong><small title="${h(detail)}">${h(detail)}</small></div><div class="rd-state-rail-meta"><span>${reportVersionLabel(report)}</span>${link}</div></div>`;
}

export function renderReportStateRail(report: TestReport): string {
  return `<aside class="rd-state-rail" data-report-state-rail aria-label="报告状态" aria-live="polite" aria-atomic="true">${renderReportStateRailContent(report)}</aside>`;
}
