import type { ReportTaskWorkspace, TestReport } from "../../../src/test-reports/types.js";
import { renderWorkspaceHistory, reportWorkspaceUrl, workspaceFeedback } from "../../../src/test-reports/workspace-view.js";
import { requestJson } from "../../shared/api.js";
import { showGenerationReceipt, startReportGeneration } from "./report-generation.js";

/** Generation has one writer; a lost response is reconciled by reading history, never replaying POST. */
export function mountReportWorkspace(root: HTMLElement, signal: AbortSignal) {
  const candidateId = root.dataset.workspaceTask;
  if (!candidateId) return;
  showGenerationReceipt(root);
  const endpoint = `/api/v1/test-reports/workspace/data?candidateId=${encodeURIComponent(candidateId)}`;
  const unsaved = root.dataset.workspaceUnsaved === "true";
  const form = root.querySelector<HTMLFormElement>("[data-workspace-generate]")!;
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const buttonLabel = button.querySelector<HTMLElement>("[data-workspace-generate-label]")!;
  const selectionLabel = form.querySelector<HTMLElement>("[data-workspace-selection]")!;
  const feedback = root.querySelector<HTMLElement>("[data-workspace-feedback]")!;
  const historyDialog = root.querySelector<HTMLDialogElement>(".rw-history-dialog")!;
  const historyTrigger = root.querySelector<HTMLButtonElement>("[data-workspace-history-open]")!;
  historyTrigger.addEventListener("click", () => { if (!busy) historyDialog.showModal(); }, { signal });
  historyDialog.querySelector("[data-workspace-history-close]")!.addEventListener("click", () => historyDialog.close(), { signal });
  historyDialog.addEventListener("click", event => {
    if (event.target !== historyDialog) return;
    const rect = historyDialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) historyDialog.close();
  }, { signal });
  const inputs = [...form.querySelectorAll<HTMLInputElement>('input[name="target"]')];
  let workspace: ReportTaskWorkspace | undefined, busy = false, reading = false, leaving = false, readFailed = false;
  const selection = () => inputs.filter(input => input.checked && !input.disabled).map(input => input.value);
  const controls = () => {
    if (signal.aborted) return;
    const editing = root.dataset.reportEditing === "true" || root.dataset.reportMutating === "true";
    historyTrigger.disabled = busy || editing;
    form.querySelector("fieldset")!.disabled = busy || editing || unsaved || !workspace?.canGenerate;
    button.disabled = busy || editing || !workspace?.canGenerate || unsaved || !selection().length;
    button.setAttribute("aria-busy", String(busy));
    buttonLabel.textContent = busy ? "正在生成报告" : "生成测试报告";
    const selected = selection().length;
    selectionLabel.innerHTML = selected ? `<strong>${selected}</strong> 个平台<span aria-hidden="true">→</span><strong>1</strong> 份报告` : "尚未选择平台";
    button.title = editing ? "请先保存或取消报告修改" : unsaved ? "请先保存任务修改" : !workspace?.canGenerate ? "仅当前任务主责可生成" : !selected ? "请选择报告准备中的平台" : "生成所选平台的测试报告";
  };
  const apply = (value: ReportTaskWorkspace) => {
    if (signal.aborted) return;
    workspace = value;
    form.querySelector("legend")!.textContent = value.canGenerate ? "报告覆盖平台" : "任务平台";
    root.querySelector<HTMLElement>("[data-workspace-controls]")!.dataset.workspaceOwner = String(value.canGenerate);
    for (const input of inputs) {
      const ready = value.targets.some(target => target.id === input.value && target.ready);
      const wasDisabled = input.disabled;
      input.disabled = !ready;
      if (ready && wasDisabled) input.checked = true;
      if (!ready) input.checked = false;
      const label = input.closest("label")!;
      label.title = ready ? "报告准备，可生成报告" : "完成内测且未提交签发申请时可生成报告";
      label.querySelector("small")!.textContent = value.targets.find(target => target.id === input.value)?.phase ?? (ready ? "报告准备" : "内测未完成");
    }
    const history = root.querySelector<HTMLElement>("[data-workspace-history]");
    const html = renderWorkspaceHistory(value, root.dataset.reportId, unsaved);
    if (history && history.innerHTML !== html) history.innerHTML = html;
    const count = root.querySelector("[data-workspace-history-count]");
    if (count) count.textContent = String(value.reports.filter(report => !report.deletedAt).length);
    if (!busy && (readFailed || feedback.dataset.error !== "true")) {
      feedback.dataset.error = "false";
      feedback.textContent = workspaceFeedback(value, unsaved);
    }
    readFailed = false;
    controls();
  };
  const reload = async () => {
    const value = await requestJson<ReportTaskWorkspace>(endpoint, { signal });
    apply(value); return value;
  };
  const refresh = async () => {
    if (busy || reading || signal.aborted) return;
    reading = true;
    try { await reload(); }
    catch { if (!signal.aborted) { readFailed = true; workspace = undefined; feedback.dataset.error = "true"; feedback.textContent = "任务状态暂时无法读取，请刷新页面后重试。"; controls(); } }
    finally { reading = false; }
  };
  const showReport = (id: string) => { if (!signal.aborted) { leaving = true; location.assign(reportWorkspaceUrl(candidateId, id)); } };
  form.addEventListener("change", () => {
    if (!busy && workspace && !readFailed) {
      feedback.dataset.error = "false";
      feedback.textContent = workspaceFeedback(workspace, unsaved);
    }
    controls();
  }, { signal });
  const generate = (confirmed = false) => {
    if (busy || root.dataset.reportEditing === "true" || root.dataset.reportMutating === "true" || !workspace?.canGenerate || unsaved || !selection().length) return;
    const targetIds = selection(), previousIds = new Set(workspace.reports.map(report => report.id));
    const correctedTargets: string[] = JSON.parse(root.dataset.reportCorrectedTargets || "[]");
    const hasCorrections = correctedTargets.some(id => targetIds.includes(id)) || workspace.reports.some(report => report.isCurrent && (report.corrections ?? 0) > 0 && report.targetIds.some(id => targetIds.includes(id)));
    if (!confirmed && hasCorrections) { regenerationDialog.showModal(); return; }
    busy = true; controls(); feedback.dataset.error = "false"; feedback.textContent = "正在读取任务与缺陷快照。";
    const animation = startReportGeneration(root, signal, workspace.projectName);
    const complete = async (report: { id: string; version?: number }) => {
      if (await animation.finish(report, !previousIds.has(report.id))) showReport(report.id);
    };
    void (async () => {
      try {
        const report = await requestJson<TestReport>("/api/v1/test-reports", { method: "POST", body: JSON.stringify({ candidateId, targetIds }), signal }, 60000);
        await complete(report);
      } catch (cause) {
        if (signal.aborted) return;
        try {
          const saved = await reload();
          const recovered = saved.reports.find(report => !previousIds.has(report.id) && !report.deletedAt && report.isCurrent
            && report.targetIds.length === targetIds.length && targetIds.every(id => report.targetIds.includes(id)));
          if (recovered) { await complete(recovered); return; }
        } catch { workspace = undefined; }
        if (signal.aborted) return;
        feedback.dataset.error = "true";
        feedback.textContent = cause instanceof Error ? cause.message : "生成未完成，请检查任务状态后重试。";
      } finally { if (!leaving) { animation.dispose(); busy = false; controls(); } }
    })();
  };
  const regenerationDialog = root.querySelector<HTMLDialogElement>(".rw-regenerate-dialog")!;
  regenerationDialog.querySelector("[data-regenerate-cancel]")!.addEventListener("click", () => regenerationDialog.close(), { signal });
  regenerationDialog.querySelector("[data-regenerate-confirm]")!.addEventListener("click", () => { regenerationDialog.close(); generate(true); }, { signal });
  form.addEventListener("submit", event => { event.preventDefault(); generate(); }, { signal });
  // While a generation is pending, history navigation cannot silently abandon its result.
  root.addEventListener("click", event => { if (busy && event.target instanceof Element && event.target.closest("a")) event.preventDefault(); }, { signal });
  window.addEventListener("beforeunload", event => { if (busy && !leaving) event.preventDefault(); }, { signal });
  root.addEventListener("report-refresh", () => void refresh(), { signal });
  root.addEventListener("report-updated", () => { controls(); void refresh(); }, { signal });
  root.addEventListener("report-editing", controls, { signal });
  root.addEventListener("report-mutating", controls, { signal });
  controls();
  void refresh();
}
