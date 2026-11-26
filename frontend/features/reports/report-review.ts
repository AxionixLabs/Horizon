import type { ReportBugReviewInput, TestReport, ReportVersionEntry } from "../../../src/test-reports/types.js";
import { renderReportApproval, renderReportBugAssessment, renderReportVersions } from "../../../src/test-reports/document.js";
import { reportApprovalLabel } from "../../../src/test-reports/presentation.js";
import { requestJson } from "../../shared/api.js";
import { mountReportSigning } from "./report-signing.js";

/** Enhances the server-rendered report; the report URL never changes implicitly. */
export function mountReportReview(root: HTMLElement): void {
  const id = root.dataset.reportId;
  if (!id || root.dataset.preview === "true") return;
  const endpoint = `/api/v1/test-reports/${encodeURIComponent(id)}`;
  const canSign = root.dataset.canSign === "true", canGenerate = root.dataset.canGenerate === "true";
  const approval = root.querySelector<HTMLElement>("[data-report-approval]")!;
  const feedback = root.querySelector<HTMLElement>("[data-report-feedback]")!;
  const reloadButton = root.querySelector<HTMLButtonElement>("[data-report-reload]")!;
  const reviewDialog = root.querySelector<HTMLDialogElement>(".rd-review-dialog")!;
  const signDialog = root.querySelector<HTMLDialogElement>(".rd-sign-dialog")!;
  const reviewForm = root.querySelector<HTMLFormElement>("[data-review-form]")!;
  const decision = reviewForm.elements.namedItem("decision") as HTMLSelectElement;
  const reason = reviewForm.elements.namedItem("reason") as HTMLTextAreaElement;
  const invalidate = reviewForm.elements.namedItem("invalidateSignature") as HTMLInputElement;
  const reviewError = root.querySelector<HTMLElement>("[data-review-error]")!;
  const returnDialog = root.querySelector<HTMLDialogElement>(".rd-return-dialog")!;
  const returnForm = root.querySelector<HTMLFormElement>("[data-return-form]")!;
  const returnReason = returnForm.elements.namedItem("returnReason") as HTMLTextAreaElement;
  const returnError = root.querySelector<HTMLElement>("[data-return-error]")!;
  const versionsDialog = root.querySelector<HTMLDialogElement>(".rd-versions-dialog")!;
  const versionRecords = root.querySelector<HTMLElement>("[data-version-records]")!;
  let report: TestReport | undefined, busy = false, readable = false, reading = false, generation = 0;
  let approvalMarkup = "";
  const assessmentMarkup = new Map<number, string>();
  let bugId = 0, dialogRevision = 0, signRevision = 0, returnRevision = 0, initialDecision = "", initialReason = "";
  const dirtyReview = () => reviewDialog.open && (decision.value !== initialDecision || reason.value !== initialReason);
  const dirty = () => dirtyReview() || (returnDialog.open && Boolean(returnReason.value.trim()));
  const say = (message: string) => { feedback.textContent = message; };
  const signing = mountReportSigning(signDialog, async () => {
    if (busy || !readable || !report || !canSign || report.signingBlockedReason || report.approvalState === "signed" || signRevision !== (report.reviewRevision ?? 0)) {
      return { error: "报告状态已变化，请关闭后重新确认签发" };
    }
    const revision = signRevision;
    const saved = await mutate(`${endpoint}/sign`, "POST", { expectedReviewRevision: revision }, value => value.approvalState === "signed" && value.signatures?.at(-1)?.reviewRevision === revision);
    const signature = saved ? report.signatures?.at(-1) : undefined;
    if (signature) { say("签发成功，本报告覆盖的平台已进入待发布"); return { signature }; }
    return { error: feedback.textContent || "签发未完成，请重新确认后长按重试" };
  });
  const updateControls = () => {
    const sign = approval.querySelector<HTMLButtonElement>("[data-report-sign]");
    if (sign) { sign.disabled = !readable || busy || !canSign || report?.approvalState === "signed" || Boolean(report?.signingBlockedReason); sign.title = !canSign ? "仅管理员或超管可签发" : report?.signingBlockedReason ?? ""; }
    const canReturn = readable && !busy && canSign && report?.approvalState !== "signed" && !report?.signingBlockedReason;
    const returnButton = approval.querySelector<HTMLButtonElement>("[data-report-return]");
    if (returnButton) { returnButton.disabled = !canReturn; returnButton.title = !canSign ? "仅管理员或超管可打回" : report?.signingBlockedReason ?? "填写原因，交回任务主责修订"; }
    const revise = approval.querySelector<HTMLAnchorElement>("[data-report-revise]");
    if (revise) { revise.textContent = canGenerate ? "返回总览修订" : "查看任务总览"; revise.setAttribute("aria-disabled", String(busy)); }
    const returnStale = returnRevision !== (report?.reviewRevision ?? 0);
    returnReason.disabled = !canReturn || returnStale;
    returnForm.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = !canReturn || returnStale || !returnReason.value.trim();
    if (returnDialog.open && returnStale) returnError.textContent = "报告评审已变化，请关闭后重新确认。当前输入已保留。";
    else if (returnDialog.open && !canReturn && !busy) returnError.textContent = report?.signingBlockedReason || "报告暂时不可操作，请关闭后重新读取";
    reloadButton.hidden = readable; reloadButton.disabled = busy || reading;
    const editable = readable && canSign && !busy && !report?.reviewBlockedReason;
    const stale = dialogRevision !== (report?.reviewRevision ?? 0);
    decision.disabled = !editable || stale;
    reason.disabled = !editable || stale || decision.value === "unreviewed";
    reason.required = decision.value === "not-fixing";
    invalidate.disabled = !editable || stale;
    invalidate.required = report?.approvalState === "signed";
    root.querySelector<HTMLElement>(".rd-review-confirm")!.hidden = report?.approvalState !== "signed";
    signing.update(!readable ? "报告暂时无法读取，请稍后重试" : !canSign ? "仅管理员或超管可签发" : signRevision !== (report?.reviewRevision ?? 0) ? "评估已变化，请关闭后重新确认签发" : report?.signingBlockedReason || (report?.approvalState === "signed" ? "报告已签发" : ""));
    reviewForm.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = !editable || stale;
    root.querySelectorAll<HTMLButtonElement>("[data-review-close], [data-sign-close], [data-return-close]").forEach(button => { button.disabled = busy; });
    if (reviewDialog.open && stale) reviewError.textContent = "报告评估已由其他操作更新，请关闭后重新打开确认。当前输入已保留。";
    else if (reviewDialog.open && !editable && !busy) reviewError.textContent = report?.reviewBlockedReason || (!canSign ? "仅管理员或超管可评估" : "暂时无法读取报告，请关闭后重新读取");
  };
  const apply = (value: TestReport) => {
    if (value.id !== id) throw new Error("返回的报告与当前链接不一致");
    report = value; readable = true;
    const verdict = root.querySelector<HTMLElement>("[data-report-verdict]");
    if (verdict) verdict.textContent = value.approvalState === "signed" ? "已签发 · 测试通过" : value.approvalState === "returned" ? "已打回修订" : "待评审";
    const conclusionState = root.querySelector<HTMLElement>("#report-conclusion .rd-chapter-heading > p");
    if (conclusionState) conclusionState.textContent = reportApprovalLabel(value.approvalState);
    const html = renderReportApproval(value);
    if (approvalMarkup !== html) { approval.innerHTML = html; approvalMarkup = html; }
    root.querySelectorAll<HTMLElement>("[data-assessment]").forEach(cell => {
      const bug = Number(cell.dataset.assessment), markup = renderReportBugAssessment(value, bug);
      if (assessmentMarkup.get(bug) !== markup) { cell.innerHTML = markup; assessmentMarkup.set(bug, markup); }
    });
    updateControls();
  };
  const read = async () => {
    if (busy || reading) return;
    reading = true;
    const request = ++generation;
    updateControls();
    try {
      const value = await requestJson<TestReport>(endpoint);
      if (request === generation) { apply(value); say(""); }
    } catch (error) {
      if (request === generation) { readable = false; say(error instanceof Error ? error.message : "读取报告失败"); }
    } finally { reading = false; updateControls(); }
  };
  const mutate = async (path: string, method: string, body: unknown, committed: (value: TestReport) => boolean): Promise<boolean> => {
    if (busy || !readable) return false;
    busy = true; generation++; say(""); reviewError.textContent = ""; returnError.textContent = ""; updateControls();
    try {
      apply(await requestJson<TestReport>(path, { method, body: JSON.stringify(body) }, 60000));
      return true;
    } catch (error) {
      // A lost response is not permission to send a second write.
      try {
        const saved = await requestJson<TestReport>(endpoint);
        apply(saved);
        if (committed(saved)) return true;
      } catch { readable = false; }
      const message = error instanceof Error ? error.message : "操作失败，请重新读取后确认";
      say(message); reviewError.textContent = message; returnError.textContent = message;
      return false;
    } finally { busy = false; updateControls(); }
  };
  const openReview = (value: number) => {
    if (!report || busy) return;
    const bug = report.model.bugs.find(item => item.id === value);
    if (!bug) return;
    bugId = value; dialogRevision = report.reviewRevision ?? 0;
    const review = report.bugReviews?.find(item => item.bugId === value);
    initialDecision = "not-fixing"; initialReason = review?.reason ?? "";
    decision.value = initialDecision; reason.value = initialReason; invalidate.checked = false;
    root.querySelector<HTMLElement>("[data-review-bug-number]")!.textContent = `BUG #${value}`;
    root.querySelector<HTMLElement>("[data-review-title]")!.textContent = bug.title;
    root.querySelector<HTMLElement>("[data-review-credit]")!.textContent = review ? `${review.displayName} · ${new Date(review.reviewedAt).toLocaleString("zh-CN")}` : "";
    root.querySelector<HTMLElement>(".rd-review-confirm")!.hidden = report.approvalState !== "signed";
    reviewError.textContent = "";
    reviewDialog.showModal(); updateControls();
    if (!reason.disabled) reason.focus();
  };
  const closeReview = () => { if (!busy && (!dirtyReview() || window.confirm("放弃未保存的评估修改？"))) reviewDialog.close(); };
  const closeReturn = () => { if (!busy && (!returnReason.value.trim() || window.confirm("放弃未提交的打回原因？"))) returnDialog.close(); };
  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const review = event.target.closest<HTMLElement>("[data-review-bug]");
    if (review) openReview(Number(review.dataset.reviewBug));
    if (event.target.closest("[data-review-close]")) closeReview();
    if (event.target.closest("[data-sign-close]") && !busy) signDialog.close();
    if (event.target.closest("[data-return-close]")) closeReturn();
    if (event.target.closest("[data-versions-close]")) versionsDialog.close();
    if (event.target.closest("[data-report-revise]") && busy) event.preventDefault();
    if (event.target.closest("[data-report-return]") && report && readable && !busy && canSign && report.approvalState !== "signed" && !report.signingBlockedReason) {
      returnRevision = report.reviewRevision ?? 0; returnReason.value = ""; returnError.textContent = "";
      returnDialog.showModal(); updateControls(); returnReason.focus();
    }
    if (event.target.closest("[data-report-versions]")) {
      versionRecords.textContent = "正在读取版本记录…";
      versionsDialog.showModal();
      void requestJson<ReportVersionEntry[]>(`${endpoint}/versions`).then(entries => {
        versionRecords.innerHTML = renderReportVersions(entries, id);
      }).catch(() => { versionRecords.textContent = "版本记录暂时无法读取，请关闭后重新打开"; });
    }
    if (event.target.closest("[data-report-reload]")) void read();
    if (event.target.closest("[data-report-sign]") && report && readable && !busy && canSign && !report.signingBlockedReason) {
      signRevision = report.reviewRevision ?? 0;
      signing.reset();
      root.querySelector<HTMLElement>("[data-sign-summary]")!.textContent = `评估版本 ${signRevision} · ${report.bugReviews?.length ?? 0} 项评估不解`;
      signDialog.showModal(); updateControls();
    }

  });
  returnReason.addEventListener("input", updateControls);
  returnDialog.addEventListener("cancel", event => { event.preventDefault(); closeReturn(); });
  returnDialog.addEventListener("click", event => {
    if (event.target !== returnDialog) return;
    const rect = returnDialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeReturn();
  });
  returnForm.addEventListener("submit", event => {
    event.preventDefault();
    if (busy || !readable || !report || !canSign || report.signingBlockedReason || report.approvalState === "signed" || !returnForm.reportValidity()) return;
    const expectedReviewRevision = returnRevision, reason = returnReason.value.trim();
    if (!reason) return;
    void mutate(`${endpoint}/return`, "POST", { reason, expectedReviewRevision }, saved => saved.approvalState === "returned"
      && saved.returnReview?.revision === expectedReviewRevision + 1 && saved.returnReview.reason === reason).then(saved => {
      if (saved) { returnDialog.close(); say("已打回修订，原因与本版报告已保留"); }
    });
  });
  decision.addEventListener("change", updateControls);
  reviewDialog.addEventListener("cancel", event => { event.preventDefault(); closeReview(); });
  signDialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  reviewForm.addEventListener("submit", event => {
    event.preventDefault();
    if (busy || !readable || !report || !canSign || report.reviewBlockedReason || !reviewForm.reportValidity()) return;
    const value: ReportBugReviewInput = { decision: decision.value as ReportBugReviewInput["decision"], reason: decision.value === "not-fixing" ? reason.value.trim() : "", expectedRevision: dialogRevision, invalidateSignature: invalidate.checked };
    const reviewedBug = bugId;
    void mutate(`${endpoint}/bugs/${bugId}/review`, "PUT", value, saved => {
      const review = saved.bugReviews?.find(item => item.bugId === reviewedBug);
      return (saved.reviewRevision ?? 0) === value.expectedRevision + 1 && (value.decision === "unreviewed" ? !review : review?.reason === value.reason);
    }).then(saved => { if (saved) { reviewDialog.close(); say("评估已保存"); } });
  });
  window.addEventListener("beforeunload", event => { if (dirty() || busy) { event.preventDefault(); event.returnValue = ""; } });
  window.addEventListener("focus", () => void read());
  window.setInterval(() => { if (document.visibilityState === "visible") void read(); }, 15000);
  void read();
}
