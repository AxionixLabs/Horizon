import type { TestReport } from "../types.js";
import type { ReportDocumentOptions } from "./options.js";
import { reportHtml, reportProjectLogo } from "../html.js";
import { icon, reportDate as date, reportPlatformVersions } from "./shared.js";
import type { ReportVersionEntry } from "../types.js";
import { platformLabel } from "../../release-testing/catalog.js";
import { reportLifecycle } from "../presentation.js";
import { renderReportEditor } from "../editor-document.js";
import { reportLifecycleMark } from "./lifecycle.js";

function renderReportSigning(report: TestReport, options: ReportDocumentOptions): string {
  const h = reportHtml, doc = report.model.document;
  const logo = reportProjectLogo(options);
  const signer = options.signer, name = signer?.displayName?.trim() || signer?.username?.trim() || "当前账号";
  const role = signer?.roles.includes("super_admin") ? "超管" : signer?.roles.includes("admin") ? "管理员" : "成员";
  const platforms = reportPlatformVersions(report).map(({ platform, label, version }) =>
    `<div class="rd-sign-platform"><img data-sign-platform="${h(platform)}" alt="" width="24" height="24"><span><small>${h(label)}</small><strong>${h(version || "未提供版本")}</strong></span></div>`).join("");
  return `<dialog class="rd-sign-dialog" aria-labelledby="report-sign-title" data-sign-state="idle"><form data-sign-form>
<header class="rd-sign-header"><h2 id="report-sign-title">${icon("document")}签发报告</h2><button type="button" class="rd-control rd-icon-only" data-sign-close aria-label="关闭签发确认">${icon("close")}</button></header>
<div class="rd-sign-body"><div class="rd-sign-paper-stack"><section class="rd-sign-paper" aria-label="本次签发的报告">
<p class="rd-sign-type">${h(doc.testType)}</p><div class="rd-sign-project"><img class="rd-sign-project-logo" src="${h(logo)}" alt="" width="36" height="36"><h3>${h(doc.projectName)}</h3></div>
<p class="rd-sign-task">${h(doc.taskTitle)}</p><div class="rd-sign-platforms" aria-label="签发平台与版本">${platforms}</div>
<div class="rd-sign-record"><div class="rd-sign-record-copy"><span>报告指纹</span><code data-sign-fingerprint title="${h(report.fingerprint)}">${h(report.fingerprint.slice(0, 12).match(/.{1,4}/g)?.join(" · ") || report.fingerprint)}</code><small data-sign-summary></small><span class="rd-sign-receipt" data-sign-receipt></span></div>
<div class="rd-sign-orbit" aria-hidden="true"><svg class="rd-sign-ring" viewBox="0 0 100 100"><circle class="rd-sign-track" cx="50" cy="50" r="44"/><circle class="rd-sign-progress" cx="50" cy="50" r="44" pathLength="100"/></svg><div class="rd-sign-ring-center"><div class="rd-sign-ring-icons"><span class="rd-sign-print">${icon("fingerprint")}</span><span class="rd-sign-check">${icon("check")}</span></div><span data-sign-state-label>等待签发</span></div></div></div>
</section></div><div class="rd-sign-person-slot"><div class="rd-sign-person"><span class="rd-sign-avatar">${icon("user")}</span><div class="rd-sign-person-name"><strong>${h(name)}</strong><small>${role}</small></div><span class="rd-sign-person-note">签发后进入待发布</span></div><p data-sign-error role="alert"></p></div>
<button type="button" class="rd-sign-hold" data-sign-hold aria-label="按住三秒签发报告，提前松开取消" disabled>${icon("fingerprint")}<span data-sign-button-label>长按 3 秒，确认签发</span><span data-sign-counter aria-hidden="true">3.0 s</span></button><p class="rd-sign-live" data-sign-live role="status" aria-live="polite"></p></div>
</form></dialog>`;
}

export function renderReportApproval(report: TestReport): string {
  const signed = report.approvalState === "signed", signature = report.signatures?.at(-1), h = reportHtml;
  const lifecycle = reportLifecycle(report);
  const returned = report.returnReview;
  const summary = returned ? `${returned.displayName} · ${date(returned.returnedAt)} · ${returned.reason}`
    : signed && signature ? `${signature.displayName} · ${date(signature.signedAt)}` : "";
  return `<div class="rd-signoff-copy"><div class="rd-signoff-meta"><span>报告签发 · ${report.version ? `第 ${report.version} 版` : "冻结快照"}</span>${report.latestReportId ? `<a class="rd-revision-link" href="/api/v1/test-reports/${encodeURIComponent(report.latestReportId)}/page">打开最新报告${icon("arrow")}</a>` : ""}</div>
<div class="rd-signoff-state"><strong data-report-state="${lifecycle.state}">${lifecycle.label}</strong>${lifecycle.state === "signed" ? '<div class="rd-seal" aria-label="报告已签发"><span>测试通过</span><small>已签发</small></div>' : ""}</div>
<div class="rd-signoff-details">${summary ? `<p class="rd-signoff-summary">${h(summary)}</p>` : ""}${report.contentHistory?.length ? `<small>已修正 ${report.contentHistory.length} 次 · ${h(report.contentHistory.at(-1)!.displayName)}</small>` : ""}${report.signingBlockedReason ? `<p class="rd-review-warning">${h(report.signingBlockedReason)}</p>` : ""}</div></div>
<div class="rd-signoff-action"><button type="button" id="sign-test-report" class="rd-control rd-primary" disabled data-report-sign>${signed ? "已完成签发" : "签发报告"}</button><button type="button" class="rd-control" disabled data-report-edit>编辑正文</button><button type="button" class="rd-control" data-report-versions>版本记录</button>
<button type="button" class="rd-control" disabled data-report-return>打回修订</button></div>`;
}

function versionState(entry: ReportVersionEntry): string {
  const state = reportLifecycle(entry);
  return `<span class="rd-status-badge" data-report-state="${state.state}">${reportLifecycleMark(state.state)}${state.label}</span>`;
}

function versionReturn(entry: ReportVersionEntry): string {
  const review = entry.returnReview;
  if (!review) return "";
  const reason = reportHtml(review.reason), author = `<small>${reportHtml(review.displayName)} · ${reportHtml(date(review.returnedAt))}</small>`;
  if (review.reason.length <= 120 && review.reason.split("\n").length < 3) return `<blockquote><strong>打回原因</strong>${reason}${author}</blockquote>`;
  return `<details class="rd-version-return"><summary><strong>打回原因${icon("chevron")}</strong><span>${reason}</span></summary><div>${reason}${author}</div></details>`;
}

export function renderReportVersions(entries: ReportVersionEntry[], currentId: string): string {
  const h = reportHtml;
  return entries.map(entry => `<article class="rd-version-record" data-report-state="${reportLifecycle(entry).state}"${entry.id === currentId ? ' aria-current="true"' : ""}><header><strong>${entry.version ? `第 ${entry.version} 版` : "冻结快照"}</strong>${versionState(entry)}</header><p class="rd-version-context"><span>${reportLifecycle(entry).context}</span>${entry.id === currentId ? '<span class="rd-current-reading">当前阅读</span>' : ""}</p><p>${h(date(entry.generatedAt))}${entry.generatedBy ? ` · ${h(entry.generatedBy)}` : ""}</p><p>${entry.platforms.map(platform => h(platformLabel(platform))).join(" · ")}</p>${reportLifecycle(entry).state === "invalid" ? `<p class="rd-version-reason">${h(entry.signingBlockedReason ?? "")}</p>` : ""}${versionReturn(entry)}${(entry.corrections ?? []).map(change => `<blockquote><strong>正文修正 · ${h(change.fields.join("、"))}</strong>${change.removedBugIds.length ? `删除缺陷：${h(change.removedBugIds.map(id => `#${id}`).join("、"))}` : ""}${change.restoredBugIds.length ? ` 恢复缺陷：${h(change.restoredBugIds.map(id => `#${id}`).join("、"))}` : ""}<small>${h(change.displayName)} · ${h(date(change.editedAt))}</small></blockquote>`).join("")}${entry.signers.length ? `<p>签发人：${h(entry.signers.join("、"))}</p>` : ""}${entry.deletedAt ? `<small>删除于 ${h(date(entry.deletedAt))}</small>` : `<a class="rd-control" href="/api/v1/test-reports/${encodeURIComponent(entry.id)}/page" target="_blank" rel="noopener noreferrer">${entry.id === currentId ? "查看本版" : "查看报告"}</a>`}</article>`).join("");
}

function renderRevisionDialogs(): string {
  return `<dialog class="rd-bug-dialog rd-return-dialog" aria-labelledby="report-return-title"><form data-return-form><header><h2 id="report-return-title">打回修订</h2><button type="button" class="rd-control rd-icon-only" data-return-close aria-label="关闭打回修订">${icon("close")}</button></header><p class="rd-return-description">打回将停止本版签发；主责修订并生成新版后，可重新签发。</p><label class="rd-review-field">打回原因<textarea name="returnReason" maxlength="2000" required placeholder="需要补充或修正的内容"></textarea></label><p class="rd-return-error" data-return-error role="alert"></p><footer><button type="button" class="rd-control" data-return-close>取消</button><button type="submit" class="rd-control rd-primary">确认打回</button></footer></form></dialog>
<dialog class="rd-bug-dialog rd-versions-dialog" aria-labelledby="report-versions-title"><header><div><p>同一任务 · 不同发布范围</p><h2 id="report-versions-title">报告版本记录</h2></div><button type="button" class="rd-control rd-icon-only" data-versions-close aria-label="关闭版本记录">${icon("close")}</button></header><div class="rd-version-records" data-version-records role="status"></div></dialog>`;
}


export function renderReportReviewDialogs(report: TestReport, options: ReportDocumentOptions): string {
  return options.standalone && !options.preview
    ? `${renderReportEditor()}${renderReportSigning(report, options)}${renderRevisionDialogs()}` : "";
}
