import type { ReportVersionEntry } from "../types.js";
import { reportHtml } from "../html.js";
import { platformLabel } from "../../release-testing/catalog.js";
import { reportLifecycle, reportVersionLabel } from "../presentation.js";
import { reportLifecycleMark } from "./lifecycle.js";
import { icon, reportDate as date } from "./shared.js";

export function renderReportHistoryTrigger(count?: number): string {
  return `<button class="rd-control rd-history-trigger" type="button" data-report-history-open aria-label="报告记录" title="报告记录" aria-haspopup="dialog" aria-controls="report-history-dialog">${icon("document")}<span class="rd-history-label">报告记录</span>${count === undefined ? "" : `<span data-report-history-count>${count}</span>`}</button>`;
}

export function renderReportHistoryDialog(title: string): string {
  return `<dialog class="rd-history-dialog" id="report-history-dialog" aria-labelledby="report-history-title"><header><div><h2 id="report-history-title">报告记录</h2><p title="${reportHtml(title)}">${reportHtml(title)}</p></div><button type="button" class="rd-control rd-icon-only" data-report-history-close aria-label="关闭报告记录" autofocus>${icon("close")}</button></header><div class="rd-version-records" data-report-history-records aria-label="报告历史"></div><footer><span data-report-history-feedback role="status"></span><button class="rd-control" type="button" data-report-history-retry hidden>重新读取</button><a class="rd-control" href="/management#reports">全部报告</a></footer></dialog>`;
}

function workflowRecords(entry: ReportVersionEntry): string {
  const labels = { submitted: "申请签发", withdrawn: "撤回申请", returned: "打回修订", signed: "签发完成" };
  return entry.workflowHistory?.length ? `<ol class="rd-workflow-records">${entry.workflowHistory.map(event => `<li><span>${labels[event.action]}</span><span>${reportHtml(event.displayName)}</span><time>${reportHtml(date(event.at))}</time></li>`).join("")}</ol>` : "";
}

function versionState(entry: ReportVersionEntry): string {
  const state = reportLifecycle(entry);
  return `<span class="rd-status-badge" data-report-state="${state.state}">${reportLifecycleMark(state.state)}${state.label}</span>`;
}

function versionReturn(entry: ReportVersionEntry): string {
  const review = entry.returnReview;
  if (!review) return "";
  const reason = reportHtml(review.reason), author = `<small>${reportHtml(review.displayName)} · ${reportHtml(date(review.returnedAt))}</small>`;
  if (review.reason.length <= 120 && review.reason.split("\n").length < 3) return `<blockquote><strong>退回原因</strong>${reason}${author}</blockquote>`;
  return `<details class="rd-version-return"><summary><strong>退回原因${icon("chevron")}</strong><span>${reason}</span></summary><div>${reason}${author}</div></details>`;
}

export function renderReportHistory(entries: ReportVersionEntry[], currentId?: string, workspace?: { candidateId: string; unsaved: boolean }): string {
  const h = reportHtml;
  const href = (id: string) => workspace ? `/api/v1/test-reports/workspace?${new URLSearchParams({ candidateId: workspace.candidateId, report: id, ...(workspace.unsaved ? { unsaved: "1" } : {}) })}` : `/api/v1/test-reports/${encodeURIComponent(id)}/page`;
  const reports = entries.filter(entry => !entry.deletedAt).map(entry => {
    const state = reportLifecycle(entry);
    const open = `<a class="rd-control" href="${h(href(entry.id))}">${entry.id === currentId ? "查看本版" : "查看报告"}</a>`;
    const corrections = (entry.corrections ?? []).map(change => `<blockquote><strong>正文修正 · ${h(change.fields.join("、"))}</strong>${change.removedBugIds.length ? `删除缺陷：${h(change.removedBugIds.map(id => `#${id}`).join("、"))}` : ""}${change.restoredBugIds.length ? ` 恢复缺陷：${h(change.restoredBugIds.map(id => `#${id}`).join("、"))}` : ""}<small>${h(change.displayName)} · ${h(date(change.editedAt))}</small></blockquote>`).join("");
    return `<article class="rd-version-record" data-history-id="${h(entry.id)}" data-report-state="${state.state}"${entry.id === currentId ? ' aria-current="true"' : ""}>
<header><div class="rd-version-heading"><strong>${entry.version !== undefined ? reportVersionLabel({ version: entry.version, approvalState: entry.approvalState }) : "已签发记录"}</strong>${versionState(entry)}</div>${open}</header>
<div class="rd-version-meta">${entry.platforms.length ? `<span>${entry.platforms.map(platform => h(platformLabel(platform))).join(" · ")}</span>` : ""}<time datetime="${h(entry.generatedAt)}">${h(date(entry.generatedAt))}</time>${entry.generatedBy ? `<span>${h(entry.generatedBy)}</span>` : ""}</div>
<p class="rd-version-context"><span>${state.context}</span>${entry.id === currentId ? '<span class="rd-current-reading">当前阅读</span>' : ""}</p>
${state.availability === "invalid" ? `<p class="rd-version-reason">${h(state.notice)}：${h(entry.invalidReason ?? "")}</p>` : ""}${versionReturn(entry)}${workflowRecords(entry)}${corrections}${entry.signers.length ? `<p>签发人：${h(entry.signers.join("、"))}</p>` : ""}</article>`;
  }).join("");
  const deleted = entries.filter(entry => entry.deletedAt);
  const operations = deleted.length ? `<section class="rd-history-operations" aria-label="操作记录"><h3>操作记录</h3><ol>${deleted.map(entry => `<li data-history-id="${h(entry.id)}"><span>删除第 ${entry.version ?? "未编号"} 版报告</span><time datetime="${h(entry.deletedAt!)}">${h(date(entry.deletedAt!))}</time></li>`).join("")}</ol></section>` : "";
  return reports + operations || '<p class="rd-history-empty">还没有已签发报告</p>';
}
