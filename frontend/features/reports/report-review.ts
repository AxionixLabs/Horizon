import type { TestReport, ReportVersionEntry } from "../../../src/test-reports/types.js";
import { renderReportApproval, renderReportVersions } from "../../../src/test-reports/view/review.js";
import { requestJson } from "../../shared/api.js";
import { editableReportContent } from "../../../src/test-reports/content.js";
import { reportApprovalLabel } from "../../../src/test-reports/presentation.js";
import { mountReportEditor } from "./report-editor.js";
import { mountReportSigning } from "./report-signing.js";

/** Enhances the server-rendered report; the report URL never changes implicitly. */
export function mountReportReview(root: HTMLElement, signal: AbortSignal, refreshContent: (report: TestReport) => void): void {
  const id = root.dataset.reportId;
  if (!id || root.dataset.preview === "true") return;
  const endpoint = `/api/v1/test-reports/${encodeURIComponent(id)}`;
  const canSign = root.dataset.canSign === "true", canGenerate = root.dataset.canGenerate === "true";
  let approval = root.querySelector<HTMLElement>("[data-report-approval]")!;
  let feedback = root.querySelector<HTMLElement>("[data-report-feedback]")!;
  let reloadButton = root.querySelector<HTMLButtonElement>("[data-report-reload]")!;
  const signDialog = root.querySelector<HTMLDialogElement>(".rd-sign-dialog")!;
  const returnDialog = root.querySelector<HTMLDialogElement>(".rd-return-dialog")!;
  const returnForm = root.querySelector<HTMLFormElement>("[data-return-form]")!;
  const returnReason = returnForm.elements.namedItem("returnReason") as HTMLTextAreaElement;
  const returnError = root.querySelector<HTMLElement>("[data-return-error]")!;
  const versionsDialog = root.querySelector<HTMLDialogElement>(".rd-versions-dialog")!;
  const versionRecords = root.querySelector<HTMLElement>("[data-version-records]")!;
  let report: TestReport | undefined, busy = false, readable = false, reading = false, generation = 0;
  let approvalMarkup = "";
  let signRevision = 0, returnRevision = 0;
  let fingerprint = root.querySelector<HTMLElement>("[data-report-fingerprint]")?.textContent;
  const editor = mountReportEditor(root, signal, async input => {
    const { expectedRevision, ...fields } = input;
    const saved = await mutate(`${endpoint}/content`, "PATCH", input, value =>
      value.approvalState === "pending-signature" && [expectedRevision, expectedRevision + 1].includes(value.reviewRevision ?? 0)
      && JSON.stringify(editableReportContent(value)) === JSON.stringify(fields));
    if (signal.aborted) return false;
    if (saved) say("正文修正已保存，报告仍待签发");
    else editor.error(feedback.textContent || "保存未完成，当前输入已保留");
    return saved;
  }, () => { if (report) apply(report); else updateControls(); });
  const dirty = () => editor.dirty() || (returnDialog.open && Boolean(returnReason.value.trim()));
  const say = (message: string) => { feedback.textContent = message; };
  const signing = mountReportSigning(signDialog, signal, async () => {
    if (busy || editor.active() || !readable || !report || !canSign || report.signingBlockedReason || report.approvalState === "signed" || signRevision !== (report.reviewRevision ?? 0)) {
      return { error: "报告状态已变化，请关闭后重新确认签发" };
    }
    const revision = signRevision;
    const saved = await mutate(`${endpoint}/sign`, "POST", { expectedReviewRevision: revision }, value => value.approvalState === "signed" && value.signatures?.at(-1)?.reviewRevision === revision);
    const signature = saved ? report.signatures?.at(-1) : undefined;
    if (signature) { say("签发成功，本报告覆盖的平台已进入待发布"); return { signature }; }
    return { error: feedback.textContent || "签发未完成，请重新确认后长按重试" };
  });
  const updateControls = () => {
    if (signal.aborted) return;
    const canReview = readable && !busy && !editor.active() && canSign && report?.approvalState !== "signed" && !report?.signingBlockedReason;
    const sign = approval.querySelector<HTMLButtonElement>("[data-report-sign]");
    if (sign) { sign.disabled = !canReview; sign.title = !canSign ? "仅管理员或超管可签发" : report?.signingBlockedReason ?? ""; }
    const returnButton = approval.querySelector<HTMLButtonElement>("[data-report-return]");
    if (returnButton) { returnButton.disabled = !canReview; returnButton.title = !canSign ? "仅管理员或超管可打回" : report?.signingBlockedReason ?? "填写原因，交回任务主责修订"; }
    const revise = approval.querySelector<HTMLAnchorElement>("[data-report-revise]");
    revise?.setAttribute("aria-disabled", String(busy));
    const returnStale = returnRevision !== (report?.reviewRevision ?? 0);
    returnReason.disabled = !canReview || returnStale;
    returnForm.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = !canReview || returnStale || !returnReason.value.trim();
    if (returnDialog.open && returnStale) returnError.textContent = "报告内容或状态已变化，请关闭后重新确认。当前输入已保留。";
    else if (returnDialog.open && !canReview && !busy) returnError.textContent = report?.signingBlockedReason || "报告暂时不可操作，请关闭后重新读取";
    reloadButton.hidden = readable; reloadButton.disabled = busy || reading;
    const editable = readable && canGenerate && report?.approvalState !== "signed" && !report?.signingBlockedReason;
    approval.querySelectorAll<HTMLButtonElement>("[data-report-edit]").forEach(button => {
      button.disabled = !editable || busy || editor.active();
      button.title = !canGenerate ? "仅任务主责或管理员可修改" : report?.approvalState === "signed" ? "已签发报告只读" : report?.signingBlockedReason ?? "修正正文或删除不相关的遗留缺陷";
    });
    root.querySelectorAll<HTMLButtonElement>("[data-report-edit-bugs]").forEach(button => { button.disabled = !editable || busy || editor.active(); });
    root.querySelectorAll<HTMLButtonElement>('[data-report-download-toggle],[data-report-action="print"]').forEach(button => { button.disabled = editor.active() || busy; });
    editor.update(report, Boolean(editable), busy);
    signing.update(!readable ? "报告暂时无法读取，请稍后重试" : !canSign ? "仅管理员或超管可签发" : signRevision !== (report?.reviewRevision ?? 0) ? "正文或状态已变化，请关闭后重新确认签发" : report?.signingBlockedReason || (report?.approvalState === "signed" ? "报告已签发" : ""));
    root.querySelectorAll<HTMLButtonElement>("[data-sign-close], [data-return-close]").forEach(button => { button.disabled = busy; });
  };
  const apply = (value: TestReport) => {
    if (signal.aborted) return;
    if (value.id !== id) throw new Error("返回的报告与当前链接不一致");
    report = value; readable = true;
    if (fingerprint !== value.fingerprint && !editor.active()) {
      refreshContent(value); fingerprint = value.fingerprint; approvalMarkup = "";
      approval = root.querySelector<HTMLElement>("[data-report-approval]")!;
      feedback = root.querySelector<HTMLElement>("[data-report-feedback]")!;
      reloadButton = root.querySelector<HTMLButtonElement>("[data-report-reload]")!;
    }
    const hash = root.querySelector<HTMLElement>("[data-sign-fingerprint]");
    if (hash) { hash.title = value.fingerprint; hash.textContent = value.fingerprint.slice(0, 12).match(/.{1,4}/g)?.join(" · ") || value.fingerprint; }
    const verdict = root.querySelector<HTMLElement>("[data-report-verdict]");
    if (verdict) verdict.textContent = value.approvalState === "signed" ? "已签发 · 测试通过" : reportApprovalLabel(value.approvalState);
    const html = renderReportApproval(value);
    if (approvalMarkup !== html) { approval.innerHTML = html; approvalMarkup = html; }
    updateControls();
  };
  const read = async () => {
    if (busy || reading || signal.aborted) return;
    reading = true;
    const request = ++generation;
    updateControls();
    try {
      const value = await requestJson<TestReport>(endpoint, { signal });
      if (request === generation) { apply(value); say(""); }
    } catch (error) {
      if (!signal.aborted && request === generation) { readable = false; say(error instanceof Error ? error.message : "读取报告失败"); }
    } finally { reading = false; updateControls(); }
  };
  const mutate = async (path: string, method: string, body: unknown, committed: (value: TestReport) => boolean): Promise<boolean> => {
    if (busy || !readable || signal.aborted) return false;
    busy = true; generation++; say(""); returnError.textContent = ""; updateControls();
    try {
      apply(await requestJson<TestReport>(path, { method, body: JSON.stringify(body), signal }, 60000));
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      // A lost response is not permission to send a second write.
      try {
        const saved = await requestJson<TestReport>(endpoint, { signal });
        apply(saved);
        if (committed(saved)) return true;
      } catch { readable = false; }
      if (signal.aborted) return false;
      const message = error instanceof Error ? error.message : "操作失败，请重新读取后确认";
      say(message); returnError.textContent = message;
      return false;
    } finally {
      busy = false; updateControls();
      if (!signal.aborted) root.dispatchEvent(new Event("report-updated"));
    }
  };
  const closeReturn = () => { if (!busy && (!returnReason.value.trim() || window.confirm("放弃未提交的打回原因？"))) returnDialog.close(); };
  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-report-edit], [data-report-edit-bugs]") && report && readable && !busy && canGenerate && report.approvalState !== "signed" && !report.signingBlockedReason) {
      editor.open(report, Boolean(event.target.closest("[data-report-edit-bugs]"))); updateControls();
    }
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
      void requestJson<ReportVersionEntry[]>(`${endpoint}/versions`, { signal }).then(entries => {
        if (!signal.aborted) versionRecords.innerHTML = renderReportVersions(entries, id);
      }).catch(() => { if (!signal.aborted) versionRecords.textContent = "版本记录暂时无法读取，请关闭后重新打开"; });
    }
    if (event.target.closest("[data-report-reload]")) void read();
    if (event.target.closest("[data-report-sign]") && report && readable && !busy && !editor.active() && canSign && !report.signingBlockedReason) {
      signRevision = report.reviewRevision ?? 0;
      signing.reset();
      root.querySelector<HTMLElement>("[data-sign-summary]")!.textContent = `第 ${report.version ?? 1} 版 · 正文修正 ${report.contentHistory?.length ?? 0} 次`;
      signDialog.showModal(); updateControls();
    }

  }, { signal });
  returnReason.addEventListener("input", updateControls, { signal });
  returnDialog.addEventListener("cancel", event => { event.preventDefault(); closeReturn(); }, { signal });
  returnDialog.addEventListener("click", event => {
    if (event.target !== returnDialog) return;
    const rect = returnDialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeReturn();
  }, { signal });
  returnForm.addEventListener("submit", event => {
    event.preventDefault();
    if (busy || !readable || !report || !canSign || report.signingBlockedReason || report.approvalState === "signed" || !returnForm.reportValidity()) return;
    const expectedReviewRevision = returnRevision, reason = returnReason.value.trim();
    if (!reason) return;
    void mutate(`${endpoint}/return`, "POST", { reason, expectedReviewRevision }, saved => saved.approvalState === "returned"
      && saved.returnReview?.revision === expectedReviewRevision + 1 && saved.returnReview.reason === reason).then(saved => {
      if (saved && !signal.aborted) { returnDialog.close(); say("已打回修订，原因与本版报告已保留"); }
    });
  }, { signal });
  signDialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); }, { signal });
  window.addEventListener("beforeunload", event => { if (dirty() || busy) { event.preventDefault(); event.returnValue = ""; } }, { signal });
  root.addEventListener("report-refresh", () => void read(), { signal });
  void read();
}
