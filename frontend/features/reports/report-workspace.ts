import type { ReportTaskWorkspace, TestReport } from "../../../src/test-reports/types.js";
import { renderWorkspaceHistory, reportWorkspaceUrl } from "../../../src/test-reports/workspace-view.js";
import { requestJson } from "../../shared/api.js";

/** Generation has one writer; a lost response is reconciled by reading history, never replaying POST. */
export function mountReportWorkspace(root: HTMLElement) {
  const candidateId = root.dataset.workspaceTask;
  if (!candidateId) return;
  const endpoint = `/api/v1/test-reports/workspace/data?candidateId=${encodeURIComponent(candidateId)}`;
  const unsaved = root.dataset.workspaceUnsaved === "true";
  const form = root.querySelector<HTMLFormElement>("[data-workspace-generate]")!;
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const feedback = root.querySelector<HTMLElement>("[data-workspace-feedback]")!;
  const initialMessage = feedback.textContent ?? "";
  let historyFrame = 0;
  const fitHistory = () => {
    if (historyFrame) return;
    historyFrame = requestAnimationFrame(() => {
      historyFrame = 0;
      const history = root.querySelector<HTMLElement>(".rw-history .rd-sidebar-inner");
      if (history) history.style.setProperty("--rw-history-height", `${Math.max(160, innerHeight - history.getBoundingClientRect().top - 24)}px`);
    });
  };
  const sizing = new ResizeObserver(fitHistory);
  sizing.observe(root.querySelector("[data-workspace-controls]")!);
  window.addEventListener("resize", fitHistory, { passive: true });
  window.addEventListener("scroll", fitHistory, { passive: true });
  window.addEventListener("pagehide", () => { sizing.disconnect(); cancelAnimationFrame(historyFrame); }, { once: true });
  const inputs = [...form.querySelectorAll<HTMLInputElement>('input[name="target"]')];
  let workspace: ReportTaskWorkspace | undefined, busy = false, reading = false, leaving = false;
  const selection = () => inputs.filter(input => input.checked && !input.disabled).map(input => input.value);
  const controls = () => {
    root.querySelector("main")!.inert = busy;
    form.querySelector("fieldset")!.disabled = busy || unsaved || !workspace?.canGenerate;
    button.disabled = busy || !workspace?.canGenerate || unsaved || !selection().length;
    button.setAttribute("aria-busy", String(busy));
    button.textContent = busy ? "正在生成报告" : "生成测试报告";
  };
  const apply = (value: ReportTaskWorkspace) => {
    workspace = value;
    for (const input of inputs) {
      const ready = value.targets.some(target => target.id === input.value && target.ready);
      input.disabled = !ready;
      if (!ready) input.checked = false;
      const label = input.closest("label")!;
      label.title = ready ? "待签发，可生成报告" : "完成内测并进入待签发后可生成报告";
      label.querySelector("small")!.textContent = ready ? "待签发" : "暂不可选";
    }
    const history = root.querySelector<HTMLElement>("[data-workspace-history]");
    const html = renderWorkspaceHistory(value, root.dataset.reportId, unsaved);
    if (history && history.innerHTML !== html) history.innerHTML = html;
    const count = root.querySelector("[data-workspace-history-count]");
    if (count) count.textContent = `${value.reports.filter(report => !report.deletedAt).length} 份`;
    fitHistory();
    controls();
  };
  const reload = async () => {
    const value = await requestJson<ReportTaskWorkspace>(endpoint);
    apply(value); return value;
  };
  const refresh = async () => {
    if (busy || reading) return;
    reading = true;
    try { await reload(); }
    catch { workspace = undefined; feedback.textContent = "任务状态暂时无法读取，请刷新页面后重试。"; controls(); }
    finally { reading = false; }
  };
  const showReport = (id: string) => { leaving = true; location.assign(reportWorkspaceUrl(candidateId, id)); };
  form.addEventListener("change", controls);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy || !workspace?.canGenerate || unsaved || !selection().length) return;
    const targetIds = selection(), previousIds = new Set(workspace.reports.map(report => report.id));
    busy = true; controls(); feedback.dataset.error = "false"; feedback.textContent = "正在读取任务与缺陷快照，生成完成后会打开新报告。";
    void (async () => {
      try {
        const report = await requestJson<TestReport>("/api/v1/test-reports", { method: "POST", body: JSON.stringify({ candidateId, targetIds }) }, 60000);
        showReport(report.id);
      } catch (cause) {
        try {
          const saved = await reload();
          const recovered = saved.reports.find(report => !previousIds.has(report.id) && !report.deletedAt && report.isCurrent
            && report.targetIds.length === targetIds.length && targetIds.every(id => report.targetIds.includes(id)));
          if (recovered) { showReport(recovered.id); return; }
        } catch { workspace = undefined; }
        feedback.dataset.error = "true";
        feedback.textContent = cause instanceof Error ? cause.message : "生成未完成，请检查任务状态后重试。";
      } finally { if (!leaving) { busy = false; controls(); } }
    })();
  });
  // While a generation is pending, history navigation cannot silently abandon its result.
  root.addEventListener("click", event => { if (busy && event.target instanceof Element && event.target.closest("a")) event.preventDefault(); });
  window.addEventListener("beforeunload", event => { if (busy && !leaving) event.preventDefault(); });
  window.addEventListener("focus", () => void refresh());
  root.addEventListener("report-updated", () => { controls(); void refresh(); });
  window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 15000);
  controls();
  void refresh().then(() => { if (workspace) feedback.textContent = initialMessage; });
}
