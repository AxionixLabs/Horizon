import type { TestReport } from "../types.js";
import type { ReportDocumentOptions } from "./options.js";
import { reportHtml, reportProjectLogo } from "../html.js";
import { icon, reportDate as date, reportPlatformVersions } from "./shared.js";
import { reportLifecycle, reportTaskTypeLabel, reportVersionLabel } from "../presentation.js";
import { renderReportEditor } from "../editor-document.js";
import { renderReportHistoryDialog } from "./history.js";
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
<p class="rd-sign-type">${h(reportTaskTypeLabel(report.model))}</p><div class="rd-sign-project"><img class="rd-sign-project-logo" src="${h(logo)}" alt="" width="36" height="36"><h3>${h(doc.projectName)}</h3></div>
<p class="rd-sign-task">${h(doc.taskTitle)}</p><div class="rd-sign-platforms" aria-label="签发平台与版本">${platforms}</div>
<div class="rd-sign-record"><div class="rd-sign-record-copy"><span>报告指纹</span><code data-sign-fingerprint title="${h(report.fingerprint)}">${h(report.fingerprint.slice(0, 12).match(/.{1,4}/g)?.join(" · ") || report.fingerprint)}</code><small data-sign-summary></small><span class="rd-sign-receipt" data-sign-receipt></span></div>
<div class="rd-sign-orbit" aria-hidden="true"><svg class="rd-sign-ring" viewBox="0 0 100 100"><circle class="rd-sign-track" cx="50" cy="50" r="44"/><circle class="rd-sign-progress" cx="50" cy="50" r="44" pathLength="100"/></svg><div class="rd-sign-ring-center"><div class="rd-sign-ring-icons"><span class="rd-sign-print">${icon("fingerprint")}</span><span class="rd-sign-check">${icon("check")}</span></div><span data-sign-state-label>等待签发</span></div></div></div>
</section></div><div class="rd-sign-person-slot"><div class="rd-sign-person"><span class="rd-sign-avatar">${icon("user")}</span><div class="rd-sign-person-name"><strong>${h(name)}</strong><small>${role}</small></div><span class="rd-sign-person-note">签发后进入待发布</span></div><p data-sign-error role="alert"></p></div>
<button type="button" class="rd-sign-hold" data-sign-hold aria-label="按住三秒签发报告，提前松开取消" disabled>${icon("fingerprint")}<span data-sign-button-label>长按 3 秒，确认签发</span><span data-sign-counter aria-hidden="true">3.0 s</span></button><p class="rd-sign-live" data-sign-live role="status" aria-live="polite"></p></div>
</form></dialog>`;
}

export function renderReportApproval(report: TestReport): string {
  const state = reportLifecycle(report), actions = report.actions, h = reportHtml;
  const latest = report.workflowHistory?.at(-1), signature = report.signatures?.at(-1), returned = report.returnReview;
  const descriptions = { submitted: "申请", withdrawn: "撤回", returned: "打回", signed: "签发" };
  const credit = latest ? `${latest.displayName} · ${date(latest.at)} · ${descriptions[latest.action]}`
    : returned ? `${returned.displayName} · ${date(returned.returnedAt)} · 打回`
    : signature ? `${signature.displayName} · ${date(signature.signedAt)}` : "由报告发起人统一申请签发";
  const button = (attribute: string, label: string, primary = false) => `<button type="button" class="rd-control${primary ? " rd-primary" : ""}" ${attribute}${attribute === "data-report-sign" ? ' id="sign-test-report"' : ""} disabled>${label}</button>`;
  const primary = actions?.submit ? button("data-report-submit", "申请签发", true)
    : actions?.sign ? button("data-report-sign", "签发报告", true)
    : actions?.revise ? button("data-report-revise", "开始修订", true)
    : `<span class="rd-action-status">${report.latestReportId ? "已生成新版" : state.availability !== "available" ? "本版仅供查阅" : state.returned ? "待主责修订" : state.state === "draft" ? "待主责申请" : state.state === "pending-signature" ? "等待管理员签发" : "已完成签发"}</span>`;
  const secondary = actions?.edit ? button("data-report-edit", "编辑正文") : actions?.withdraw ? button("data-report-withdraw", "撤回申请") : actions?.return ? button("data-report-return", "打回修订") : "";
  const reasons = [report.returnReview ? `退回原因：${report.returnReview.reason}` : "", report.invalidReason ? `${state.notice}：${report.invalidReason}` : ""].filter(Boolean);
  return `<div class="rd-signoff-copy"><div class="rd-signoff-meta"><span>签发记录 · ${reportVersionLabel(report)}</span></div>
<div class="rd-signoff-state"><strong data-report-state="${state.state}">${reportLifecycleMark(state.state)}${state.label}</strong>${state.state === "signed" && state.availability === "available" ? '<div class="rd-seal" aria-label="报告已签发"><span>测试通过</span><small>已签发</small></div>' : ""}</div>
<div class="rd-signoff-details"${reasons.length ? ' tabindex="0" role="region" aria-label="签发详情"' : ""}><p class="rd-signoff-summary">${h(credit)}</p>${reasons.map(reason => `<p class="rd-review-warning">${h(reason)}</p>`).join("") || (report.contentHistory?.length ? `<small>正文修正 ${report.contentHistory.length} 次</small>` : "")}</div></div>
<div class="rd-signoff-action"><div class="rd-signoff-primary">${primary}</div><div class="rd-signoff-secondary">${secondary}</div></div>`;
}

function renderRevisionDialogs(): string {
  return `<dialog class="rd-bug-dialog rd-return-dialog" aria-labelledby="report-return-title"><form data-return-form><header><h2 id="report-return-title">打回修订</h2><button type="button" class="rd-control rd-icon-only" data-return-close aria-label="关闭打回修订">${icon("close")}</button></header><p class="rd-return-description">当前报告保留退回原因，主责可继续修订并重新申请签发。</p><label class="rd-review-field">打回原因<textarea name="returnReason" maxlength="2000" required placeholder="需要补充或修正的内容"></textarea></label><p class="rd-return-error" data-return-error role="alert"></p><footer><button type="button" class="rd-control" data-return-close>取消</button><button type="submit" class="rd-control rd-primary">确认打回</button></footer></form></dialog>`;
}


export function renderReportReviewDialogs(report: TestReport, options: ReportDocumentOptions): string {
  return options.standalone && !options.preview
    ? `${renderReportEditor()}${renderReportSigning(report, options)}${renderRevisionDialogs()}${options.workspace ? "" : renderReportHistoryDialog(report.model.document.taskTitle)}` : "";
}
