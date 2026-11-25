import type { ReportBugReviewInput, TestReport } from "../../../src/test-reports/types.js";
import { renderReportApproval, renderReportBugAssessment } from "../../../src/test-reports/document.js";
import { requestJson } from "../../shared/api.js";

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
  const signForm = root.querySelector<HTMLFormElement>("[data-sign-form]")!;
  const decision = reviewForm.elements.namedItem("decision") as HTMLSelectElement;
  const reason = reviewForm.elements.namedItem("reason") as HTMLTextAreaElement;
  const invalidate = reviewForm.elements.namedItem("invalidateSignature") as HTMLInputElement;
  const reviewError = root.querySelector<HTMLElement>("[data-review-error]")!;
  let report: TestReport | undefined, busy = false, readable = false, reading = false, generation = 0;
  let approvalMarkup = "";
  const assessmentMarkup = new Map<number, string>();
  let bugId = 0, dialogRevision = 0, signRevision = 0, initialDecision = "", initialReason = "";
  const dirty = () => reviewDialog.open && (decision.value !== initialDecision || reason.value !== initialReason);
  const say = (message: string) => { feedback.textContent = message; };
  const updateControls = () => {
    const sign = approval.querySelector<HTMLButtonElement>("[data-report-sign]");
    if (sign) { sign.disabled = !readable || busy || !canSign || Boolean(report?.signingBlockedReason); sign.title = !canSign ? "仅管理员或超管可签发" : report?.signingBlockedReason ?? ""; }
    const generate = approval.querySelector<HTMLButtonElement>("[data-report-regenerate]");
    if (generate) { generate.hidden = !canGenerate || Boolean(report?.latestReportId); generate.disabled = !readable || busy; }
    reloadButton.hidden = readable; reloadButton.disabled = busy || reading;
    const editable = readable && canSign && !busy && !report?.reviewBlockedReason;
    const stale = dialogRevision !== (report?.reviewRevision ?? 0);
    decision.disabled = !editable || stale;
    reason.disabled = !editable || stale || decision.value === "unreviewed";
    reason.required = decision.value === "not-fixing";
    invalidate.disabled = !editable || stale;
    invalidate.required = report?.approvalState === "signed";
    root.querySelector<HTMLElement>(".rd-review-confirm")!.hidden = report?.approvalState !== "signed";
    root.querySelector<HTMLElement>("[data-sign-error]")!.textContent = signDialog.open ? !readable ? "报告暂时无法读取，请稍后重试" : signRevision !== (report?.reviewRevision ?? 0) ? "评估已变化，请关闭后重新确认签发" : report?.signingBlockedReason || (report?.approvalState === "signed" ? "报告已签发" : "") : "";
    reviewForm.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = !editable || stale;
    signForm.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled = !readable || busy || !canSign || report?.approvalState === "signed" || Boolean(report?.signingBlockedReason) || signRevision !== (report?.reviewRevision ?? 0);
    root.querySelectorAll<HTMLButtonElement>("[data-review-close], [data-sign-close]").forEach(button => { button.disabled = busy; });
    if (reviewDialog.open && stale) reviewError.textContent = "报告评估已由其他操作更新，请关闭后重新打开确认。当前输入已保留。";
    else if (reviewDialog.open && !editable && !busy) reviewError.textContent = report?.reviewBlockedReason || (!canSign ? "仅管理员或超管可评估" : "暂时无法读取报告，请关闭后重新读取");
  };
  const apply = (value: TestReport, animate = false) => {
    if (value.id !== id) throw new Error("返回的报告与当前链接不一致");
    report = value; readable = true;
    const verdict = root.querySelector<HTMLElement>("[data-report-verdict]");
    if (verdict) verdict.textContent = value.approvalState === "signed" ? "已签发 · 测试通过" : "待评审";
    const conclusionState = root.querySelector<HTMLElement>("#report-conclusion .rd-chapter-heading > p");
    if (conclusionState) conclusionState.textContent = value.approvalState === "signed" ? "已签发" : "待签发";
    const html = renderReportApproval(value);
    if (approvalMarkup !== html) { approval.innerHTML = html; approvalMarkup = html; }
    root.querySelectorAll<HTMLElement>("[data-assessment]").forEach(cell => {
      const bug = Number(cell.dataset.assessment), markup = renderReportBugAssessment(value, bug);
      if (assessmentMarkup.get(bug) !== markup) { cell.innerHTML = markup; assessmentMarkup.set(bug, markup); }
    });
    if (animate) approval.querySelector(".rd-seal")?.classList.add("is-sealing");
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
  const mutate = async (path: string, method: string, body: unknown, committed: (value: TestReport) => boolean, signed = false): Promise<boolean> => {
    if (busy || !readable) return false;
    busy = true; generation++; say(""); reviewError.textContent = ""; updateControls();
    try {
      apply(await requestJson<TestReport>(path, { method, body: JSON.stringify(body) }, 60000), signed);
      return true;
    } catch (error) {
      // A lost response is not permission to send a second write.
      try {
        const saved = await requestJson<TestReport>(endpoint);
        apply(saved);
        if (committed(saved)) { if (signed) approval.querySelector(".rd-seal")?.classList.add("is-sealing"); return true; }
      } catch { readable = false; }
      const message = error instanceof Error ? error.message : "操作失败，请重新读取后确认";
      say(message); reviewError.textContent = message;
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
  const closeReview = () => { if (!busy && (!dirty() || window.confirm("放弃未保存的评估修改？"))) reviewDialog.close(); };
  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const review = event.target.closest<HTMLElement>("[data-review-bug]");
    if (review) openReview(Number(review.dataset.reviewBug));
    if (event.target.closest("[data-review-close]")) closeReview();
    if (event.target.closest("[data-sign-close]") && !busy) signDialog.close();
    if (event.target.closest("[data-report-reload]")) void read();
    if (event.target.closest("[data-report-sign]") && report && readable && !busy && canSign && !report.signingBlockedReason) {
      signRevision = report.reviewRevision ?? 0;
      root.querySelector<HTMLElement>("[data-sign-summary]")!.textContent = `评估版本 ${signRevision} · ${report.bugReviews?.length ?? 0} 项评估不解`;
      signDialog.showModal(); updateControls();
    }
    if (event.target.closest("[data-report-regenerate]") && report && canGenerate && !busy && readable) {
      const candidateId = report.candidateId;
      busy = true; generation++; updateControls();
      void (async () => {
        try {
          const next = await requestJson<TestReport>("/api/v1/test-reports", { method: "POST", body: JSON.stringify({ candidateId }) }, 60000);
          location.assign(`/api/v1/test-reports/${encodeURIComponent(next.id)}/page`);
        } catch (error) {
          // Generation may have committed even when its response was lost.
          try {
            const latest = await requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(candidateId)}`);
            if (latest && !latest.signingBlockedReason) { location.assign(`/api/v1/test-reports/${encodeURIComponent(latest.id)}/page`); return; }
          } catch { readable = false; }
          say(error instanceof Error ? error.message : "生成失败");
        } finally { busy = false; updateControls(); }
      })();
    }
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
  signForm.addEventListener("submit", event => {
    event.preventDefault();
    if (busy || !readable || !report || !canSign || report.signingBlockedReason) return;
    const revision = signRevision;
    void mutate(`${endpoint}/sign`, "POST", { expectedReviewRevision: revision }, saved => saved.approvalState === "signed" && saved.signatures?.at(-1)?.reviewRevision === revision, true).then(saved => {
      signDialog.close(); if (saved) { say("签发成功，任务已进入待发布"); approval.scrollIntoView({ block: "center", behavior: "instant" }); }
    });
  });
  window.addEventListener("beforeunload", event => { if (dirty() || busy) { event.preventDefault(); event.returnValue = ""; } });
  window.addEventListener("focus", () => void read());
  window.setInterval(() => { if (document.visibilityState === "visible") void read(); }, 15000);
  void read();
}
